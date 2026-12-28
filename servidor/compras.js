'use server';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { accion, exigir } from './comun';
import { avisoPedido, enlazarCompra } from '@/lib/enlaceCompras';

const ESTADOS = ['pedido', 'enviado', 'entregado', 'cancelado'];
const fechaDe = (fd, k) => { const f = String(fd.get(k) ?? ''); return fechaValida(f) ? f : null; };

async function deEmpresa(q, tabla, id, empresa, nombre) {
  if (!id) return;
  const [r] = await q(`select empresa_id from ${tabla} where id = $1`, [id]);
  exigir(r && r.empresa_id === empresa, `${nombre} debe ser de la empresa que paga.`);
}

const recibida = async (q, id) => (await q('select 1 from inv_documentos where compra_id = $1 and anulado_en is null', [id])).length > 0;

// Registrar desde dónde se pagó: crea el egreso en el libro de la empresa elegida
export const pagarCompra = accion('compras', async (ctx, fd) => {
  const id = texto(fd.get('compra_id'));
  const empresa = texto(fd.get('empresa_id'));
  exigir(ctx.empresasCon('libro').includes(empresa), 'Necesitas permiso de Libro diario en la empresa que paga.');
  const valor = monto(fd.get('monto'));
  exigir(valor > 0, 'Escribe cuánto se pagó.');
  const fecha = fechaDe(fd, 'fecha');
  exigir(fecha, 'Elige la fecha del pago.');
  const cuenta = texto(fd.get('cuenta_id')), bolsillo = texto(fd.get('bolsillo_id')), categoria = texto(fd.get('categoria_id'));
  exigir(cuenta && bolsillo && categoria, 'Elige cuenta, bolsillo y categoría.');
  const pedido = texto(fd.get('pedido_id'));
  await transaccion(async q => {
    const [c] = await q('select * from compras where id = $1 for update', [id]);
    exigir(c, 'Compra no encontrada.');
    exigir(!c.movimiento_id, 'Esta compra ya tiene el pago registrado.');
    exigir(!c.pago_aparte, 'Esta compra ya está registrada en el libro: si registras el pago aquí quedaría dos veces.');
    await deEmpresa(q, 'cuentas', cuenta, empresa, 'La cuenta');
    await deEmpresa(q, 'bolsillos', bolsillo, empresa, 'El bolsillo');
    await deEmpresa(q, 'categorias_gasto', categoria, empresa, 'La categoría');
    if (pedido) exigir((await q('select 1 from pedidos where id = $1 and empresa_id = any($2)', [pedido, ctx.empresasCon('pedidos')])).length, 'Pedido no encontrado.');
    const [prov] = await q(`select id from terceros where empresa_id = $1 and es_proveedor and lower(nombre) = lower($2) order by proveedor_archivado limit 1`, [empresa, c.tienda]);
    const concepto = `${c.tienda}${c.numero_pedido ? ` ${c.numero_pedido}` : ''}${c.producto ? `: ${c.producto}` : ''}`.slice(0, 200);
    const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, categoria_id, bolsillo_id, tercero_id, pedido_id)
                         values ($1,$2,'egreso',$3,$4,$5,$6,$7,$8,$9) returning id`,
      [empresa, fecha, cuenta, valor, concepto, categoria, bolsillo, prov?.id ?? null, pedido]);
    await q('update compras set movimiento_id = $2, empresa_id = $3, pedido_id = $4, total = coalesce(total, $5), actualizado_en = now() where id = $1',
      [id, m.id, empresa, pedido, valor]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pago registrado: el egreso quedó en el libro de la empresa que pagó.' };
});

// La compra ya estaba anotada en el Libro diario: se marca como completada sin crear otro egreso
export const marcarYaRegistrada = accion('compras', async (ctx, fd) => {
  const id = texto(fd.get('compra_id'));
  const valor = fd.get('valor') !== 'no';
  await transaccion(async q => {
    const [c] = await q('select movimiento_id from compras where id = $1', [id]);
    exigir(c, 'Compra no encontrada.');
    exigir(!c.movimiento_id, 'Esta compra tiene un pago registrado desde aquí: quítalo primero.');
    await q('update compras set pago_aparte = $2, actualizado_en = now() where id = $1', [id, valor]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: valor ? 'Marcada como ya registrada en el libro.' : 'Vuelve a quedar por registrar el pago.' };
});

// Varias de una vez: todas las pendientes hasta una fecha (las que ya se anotaron en el libro antes de usar Compras)
export const marcarVariasYaRegistradas = accion('compras', async (ctx, fd) => {
  const hasta = fechaDe(fd, 'hasta');
  exigir(hasta, 'Elige hasta qué fecha.');
  let n = 0;
  await transaccion(async q => {
    n = (await q(`update compras set pago_aparte = true, actualizado_en = now()
                  where movimiento_id is null and not pago_aparte and estado <> 'cancelado' and fecha <= $1 returning id`, [hasta])).length;
  }, ctx.usuario.id);
  return { ok: true, mensaje: n ? `${n} compra${n === 1 ? '' : 's'} marcada${n === 1 ? '' : 's'} como ya registrada${n === 1 ? '' : 's'} en el libro.` : 'No había compras pendientes hasta esa fecha.' };
});

// Decir para qué pedido de cliente fue la compra (los vendedores crean el pedido sin el número de la tienda)
export const enlazarCompraPedido = accion('compras', async (ctx, fd) => {
  const id = texto(fd.get('compra_id')), pedido = texto(fd.get('pedido_id'));
  let aviso = '';
  await transaccion(async q => {
    const [c] = await q('select pedido_id, movimiento_id from compras where id = $1', [id]);
    exigir(c, 'Compra no encontrada.');
    if (pedido) exigir((await q('select 1 from pedidos where id = $1 and empresa_id = any($2)', [pedido, ctx.empresasCon('pedidos')])).length, 'Pedido no encontrado.');
    if (pedido) exigir(!await recibida(q, id), 'Esta compra ya entró a la bodega: anula primero esa entrada en Inventario.');
    if (c.pedido_id && c.pedido_id !== pedido) await q(`update pedidos set orden_proveedor = null where id = $1 and orden_proveedor = (select numero_pedido from compras where id = $2)`, [c.pedido_id, id]);
    await q('update compras set pedido_id = $2, actualizado_en = now() where id = $1', [id, pedido]);
    if (c.movimiento_id) await q('update movimientos set pedido_id = $2 where id = $1', [c.movimiento_id, pedido]);
    if (pedido) aviso = avisoPedido(await enlazarCompra(q, id));
  }, ctx.usuario.id);
  return { ok: true, mensaje: pedido ? `Listo: la compra quedó en el pedido.${aviso}` : 'La compra ya no está ligada a ningún pedido.' };
});

export const quitarPagoCompra = accion('compras', async (ctx, fd) => {
  const id = texto(fd.get('compra_id'));
  await transaccion(async q => {
    const [c] = await q('select * from compras where id = $1', [id]);
    exigir(c?.movimiento_id, 'Esta compra no tiene pago registrado.');
    exigir(ctx.empresasCon('libro').includes(c.empresa_id), 'Necesitas permiso de Libro diario en esa empresa.');
    await q('update compras set movimiento_id = null, empresa_id = null, actualizado_en = now() where id = $1', [id]);
    await q('delete from movimientos where id = $1', [c.movimiento_id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Se quitó el pago (y su egreso del libro).' };
});

export const guardarCompra = accion('compras', async (ctx, fd) => {
  const id = texto(fd.get('compra_id'));
  const estado = ESTADOS.includes(fd.get('estado')) ? fd.get('estado') : 'pedido';
  const datos = [texto(fd.get('producto'))?.slice(0, 200) ?? null, monto(fd.get('total')), estado, fechaDe(fd, 'entrega_estimada'),
    texto(fd.get('numero_pedido')), texto(fd.get('nota'))];
  let aviso = '';
  await transaccion(async q => {
    if (id) {
      exigir((await q('select 1 from compras where id = $1', [id])).length, 'Compra no encontrada.');
      await q(`update compras set producto=$2, total=$3, estado=$4, entrega_estimada=$5, numero_pedido=coalesce($6, numero_pedido), nota=$7, actualizado_en=now() where id=$1`, [id, ...datos]);
      aviso = avisoPedido(await enlazarCompra(q, id));
    } else {
      exigir(datos[0], 'Escribe qué se compró.');
      const [n] = await q(`insert into compras (producto, total, estado, entrega_estimada, numero_pedido, nota, tienda, fecha, origen)
               values ($1,$2,$3,$4,$5,$6,$7,$8,'manual') returning id`, [...datos, texto(fd.get('tienda')) ?? 'Amazon', fechaDe(fd, 'fecha') ?? new Date().toISOString().slice(0, 10)]);
      aviso = avisoPedido(await enlazarCompra(q, n.id));   // si el número está en un pedido de cliente, se enlazan
    }
  }, ctx.usuario.id);
  return { ok: true, mensaje: (id ? 'Compra actualizada.' : 'Compra agregada.') + aviso };
});

export const borrarCompra = accion('compras', async (ctx, fd) => {
  const id = texto(fd.get('compra_id'));
  await transaccion(async q => {
    const [c] = await q('select movimiento_id from compras where id = $1', [id]);
    exigir(c, 'Compra no encontrada.');
    exigir(!c.movimiento_id, 'Primero quita el pago registrado.');
    exigir(!await recibida(q, id), 'Esta compra ya entró a la bodega: anula primero esa entrada en Inventario.');
    await q('delete from compras where id = $1', [id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Compra borrada.' };
});
