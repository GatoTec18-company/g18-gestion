'use server';
import { redirect } from 'next/navigation';
import { transaccion, uno } from '@/lib/db';
import { clienteId, fechaValida, monto, texto } from '@/lib/entrada';
import { accion, deLaEmpresa, empresaElegida, empresaPermitida, exigir } from './comun';
import { compraDesdePedido, enlazarPedido, reflejarEnCompras } from '@/lib/enlaceCompras';
import { MOTIVOS_CANCELACION } from '@/lib/cancelacion';

const orden = fd => texto(fd.get('orden_proveedor'))?.slice(0, 60) ?? null;

const ESTADOS = ['por_pedir', 'pedido', 'en_camino', 'recibido_en_tienda', 'entregado', 'cancelado'];

// Medio del abono: "c:<cuenta>" (entra a la caja) o "e:<entidad>" (lo gira Addi, Sumas Pay, tarjeta o cooperativa después).
// Se acepta también el campo viejo cuenta_id.
function medioAbono(fd) {
  const m = String(fd.get('medio') ?? '');
  if (m.startsWith('e:')) return { entidad: m.slice(2) || null, cuenta: null };
  if (m.startsWith('c:')) return { cuenta: m.slice(2) || null, entidad: null };
  return { cuenta: texto(fd.get('cuenta_id')), entidad: null };
}

// Abono del cliente: registro de control; solo mueve la caja si la empresa lo tiene activado.
// Con entidad: la comisión se le cobra al cliente encima (al pedido se le abona el valor completo) y no mueve la caja.
async function registrarAbono(q, ctx, pedido, { fecha, valor, cuenta, entidad, cliente }) {
  if (cuenta) await deLaEmpresa(q, 'cuentas', cuenta, ctx.empresaId);
  if (entidad) {
    const [en] = await q('select id, comision from entidades_financiacion where id = $1 and empresa_id = $2 and activa', [entidad, ctx.empresaId]);
    exigir(en, 'Esa entidad no está activa en esta empresa.');
    await q(`insert into pedido_abonos (pedido_id, fecha, monto, entidad_id, comision, fecha_estimada_pago, registrado_por)
             values ($1,$2,$3,$4,$5,fecha_estimada_pago($4,$2::date),$6)`,
      [pedido.id, fecha, valor, en.id, Math.round(valor * Number(en.comision) / 100), ctx.usuario.id]);
    return;
  }
  const [a] = await q(`insert into pedido_abonos (pedido_id, fecha, monto, cuenta_id, registrado_por) values ($1,$2,$3,$4,$5) returning id`,
    [pedido.id, fecha, valor, cuenta, ctx.usuario.id]);
  const [e] = await q('select ventas_mueven_caja from empresas where id = $1', [ctx.empresaId]);
  if (e.ventas_mueven_caja && cuenta) {
    const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, pedido_id, tercero_id)
                         values ($1,$2,'ingreso',$3,$4,$5,$6,$7) returning id`,
      [ctx.empresaId, fecha, cuenta, valor, `Abono ${pedido.numero}`, pedido.id, cliente]);
    await q('update pedido_abonos set movimiento_id = $2 where id = $1', [a.id, m.id]);
  }
}

export async function crearPedido(prev, fd) {
  const r = await crearPedidoInterno(prev, fd);
  if (r?.id) redirect(`/pedidos/${r.id}`);
  return r;
}

const crearPedidoInterno = accion('pedidos', async (ctx, fd) => {
  const fecha = texto(fd.get('fecha_pedido'));
  const valor = monto(fd.get('valor'));
  const abono = monto(fd.get('abono')) ?? 0;
  exigir(fechaValida(fecha), 'Falta la fecha del pedido.');
  exigir(texto(fd.get('producto')), 'Escribe el producto.');
  exigir(abono >= 0, 'El abono no puede ser negativo.');
  exigir(valor === null || abono <= valor, 'El abono es mayor que el valor del pedido.');
  const empresa = empresaElegida(fd, ctx, 'pedidos');
  const id = await transaccion(async q => {
    const cliente = await clienteId(q, empresa, {
      nombre: fd.get('cliente_nombre'), documento: fd.get('cliente_documento'), telefono: fd.get('cliente_telefono') });
    // El proveedor se elige de la lista de la empresa activa; si el pedido es de la otra, se usa el de igual nombre allá
    let prov = texto(fd.get('proveedor_id'));
    if (prov) {
      const [x] = await q(`select t2.id from terceros t1 join terceros t2 on lower(t2.nombre) = lower(t1.nombre) and t2.es_proveedor
                           where t1.id = $1 and t1.empresa_id = any($3) and t2.empresa_id = $2`, [prov, empresa, ctx.empresasCon('pedidos')]);
      prov = x?.id ?? null;
    }
    // Los pedidos son compartidos: un solo consecutivo PED-### para las dos empresas
    await q(`select pg_advisory_xact_lock(hashtext('g18_pedidos_numero'))`);
    const [{ n }] = await q(`select coalesce(max(substring(numero from 5)::int), 0) + 1 n from pedidos where numero ~ '^PED-[0-9]+$'`);
    const [p] = await q(`insert into pedidos (empresa_id, numero, fecha_pedido, fecha_estimada, cliente_id, proveedor_id, estado, observaciones, orden_proveedor)
                         values ($1,$2,$3,$4,$5,$6,'por_pedir',$7,$8) returning id, numero`,
      [empresa, `PED-${String(n).padStart(3, '0')}`, fecha, fechaValida(fd.get('fecha_estimada')) ? fd.get('fecha_estimada') : null,
       cliente, prov, texto(fd.get('observaciones')), orden(fd)]);
    await q('insert into pedido_items (pedido_id, descripcion, precio_venta) values ($1,$2,$3)', [p.id, texto(fd.get('producto')), valor]);
    // Con el número de orden de la tienda queda como comprado y aparece en Compras (o se enlaza con la que llegó del correo)
    await enlazarPedido(q, p.id);
    // El abono queda con el medio (cuenta) de la empresa activa
    if (abono > 0) await registrarAbono(q, ctx, p, { fecha, valor: abono, ...medioAbono(fd), cliente });
    return p.id;
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pedido creado.', id };
});

export const actualizarPedido = accion('pedidos', async (ctx, fd) => {
  const id = texto(fd.get('pedido_id'));
  const estado = texto(fd.get('estado'));
  exigir(ESTADOS.includes(estado), 'Estado no válido.');
  exigir(estado !== 'cancelado', 'Para cancelar el pedido usa el botón “Cancelar pedido” (pide el motivo y qué pasa con lo abonado).');
  let compras = 0, nueva = false;
  await transaccion(async q => {
    const empresa = await empresaPermitida(q, 'pedidos', id, ctx, 'pedidos');
    const prov = texto(fd.get('proveedor_id'));
    if (prov) await deLaEmpresa(q, 'terceros', prov, empresa);
    const [antes] = await q('select orden_proveedor, estado from pedidos where id = $1', [id]);
    exigir(antes.estado !== 'cancelado', 'El pedido está cancelado. Para seguir con él, primero toca “Reactivar pedido”.');
    await q(`update pedidos set estado = $2::estado_pedido, fecha_estimada = $3, proveedor_id = $4, observaciones = $5,
               fecha_entrega_real = case when $2::estado_pedido = 'entregado'
                 then coalesce($6::date, fecha_entrega_real, current_date) else null end, orden_proveedor = $7
             where id = $1`,
      [id, estado, fechaValida(fd.get('fecha_estimada')) ? fd.get('fecha_estimada') : null, prov,
       texto(fd.get('observaciones')), fechaValida(fd.get('fecha_entrega_real')) ? fd.get('fecha_entrega_real') : null, orden(fd)]);
    if (orden(fd) && orden(fd) !== antes.orden_proveedor) await enlazarPedido(q, id);
    if (estado !== antes.estado) compras = await reflejarEnCompras(q, id, estado);
    // Ya se pidió: si no tiene compra, aparece en Compras para seguirla y registrar el pago
    if (antes.estado === 'por_pedir' && estado !== 'por_pedir') nueva = await compraDesdePedido(q, id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pedido actualizado.' + (nueva ? ' Ya está en Compras para registrar de dónde se pagó.'
    : compras ? ` Su compra enlazada también se actualizó (${compras === 1 ? '1 compra' : `${compras} compras`}).` : '') };
});

export const guardarItem = accion('pedidos', async (ctx, fd) => {
  const pedido = texto(fd.get('pedido_id'));
  const item = texto(fd.get('item_id'));
  const descripcion = texto(fd.get('descripcion'));
  exigir(descripcion, 'Escribe la descripción.');
  const precio = monto(fd.get('precio_venta'));
  const cantidad = monto(fd.get('cantidad')) || 1;
  await transaccion(async q => {
    await empresaPermitida(q, 'pedidos', pedido, ctx, 'pedidos');
    if (item) await q('update pedido_items set descripcion = $2, precio_venta = $3, cantidad = $4 where id = $1 and pedido_id = $5', [item, descripcion, precio, cantidad, pedido]);
    else await q('insert into pedido_items (pedido_id, descripcion, precio_venta, cantidad) values ($1,$2,$3,$4)', [pedido, descripcion, precio, cantidad]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: item ? 'Producto actualizado.' : 'Producto agregado.' };
});

export const abonarPedido = accion('pedidos', async (ctx, fd) => {
  const p = await uno('select * from v_pedidos where id = $1 and empresa_id = any($2)', [texto(fd.get('pedido_id')), ctx.empresasCon('pedidos')]);
  exigir(p, 'No se encontró el pedido.');
  const valor = monto(fd.get('monto'));
  exigir(fechaValida(fd.get('fecha')), 'Falta la fecha.');
  exigir(valor > 0, 'El monto debe ser mayor que cero.');
  exigir(p.saldo === null || valor <= p.saldo + 0.5, `El saldo del pedido es ${Number(p.saldo).toLocaleString('es-CO')}.`);
  await transaccion(async q => {
    const [{ cliente_id }] = await q('select cliente_id from pedidos where id = $1', [p.id]);
    await registrarAbono(q, ctx, p, { fecha: fd.get('fecha'), valor, ...medioAbono(fd), cliente: cliente_id });
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Abono registrado.' };
});

// Pago al proveedor por un pedido: sale plata de la caja (egreso real en el libro).
// La plata sale de la caja de la empresa que está activa (los egresos sí van por empresa).
export const pagarProveedorPedido = accion('pedidos_costos', async (ctx, fd) => {
  const p = await uno('select * from v_pedidos where id = $1 and empresa_id = any($2)', [texto(fd.get('pedido_id')), ctx.empresasCon('pedidos')]);
  exigir(p, 'No se encontró el pedido.');
  const valor = monto(fd.get('monto'));
  exigir(fechaValida(fd.get('fecha')), 'Falta la fecha.');
  exigir(valor > 0, 'El monto debe ser mayor que cero.');
  exigir(texto(fd.get('cuenta_id')), 'Elige de qué cuenta sale.');
  exigir(texto(fd.get('bolsillo_id')), 'Elige de qué bolsillo sale.');
  await transaccion(async q => {
    await deLaEmpresa(q, 'cuentas', fd.get('cuenta_id'), ctx.empresaId);
    await deLaEmpresa(q, 'bolsillos', fd.get('bolsillo_id'), ctx.empresaId);
    const prov = texto(fd.get('proveedor_id'));
    if (prov) await deLaEmpresa(q, 'terceros', prov, ctx.empresaId);
    const [cat] = await q(`select id from categorias_gasto where empresa_id = $1 and tipo = 'proveedores' order by (nombre = 'Pedidos de clientes') desc limit 1`, [ctx.empresaId]);
    await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, categoria_id, bolsillo_id, tercero_id, pedido_id)
             values ($1,$2,'egreso',$3,$4,$5,$6,$7,$8,$9)`,
      [ctx.empresaId, fd.get('fecha'), fd.get('cuenta_id'), valor, `Pago proveedor ${p.numero}`, cat?.id, fd.get('bolsillo_id'), prov, p.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pago al proveedor registrado en el libro diario.' };
});

// Anular un abono registrado por error
export const anularAbono = accion('pedidos', async (ctx, fd) => {
  const id = texto(fd.get('abono_id'));
  await transaccion(async q => {
    const [a] = await q(`select p.empresa_id, a.movimiento_id from pedido_abonos a join pedidos p on p.id = a.pedido_id where a.id = $1`, [id]);
    exigir(a && ctx.empresasCon('pedidos').includes(a.empresa_id), 'Abono no encontrado.');
    await q('delete from pedido_abonos where id = $1', [id]);
    if (a.movimiento_id) await q('delete from movimientos where id = $1', [a.movimiento_id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Abono anulado.' };
});

// La entidad (Addi, Sumas Pay, tarjeta, cooperativa) giró la plata de un abono de pedido
export const registrarCobroAbono = accion('cartera', async (ctx, fd) => {
  const id = texto(fd.get('abono_id'));
  const valor = monto(fd.get('monto'));
  exigir(fechaValida(fd.get('fecha')), 'Indica la fecha en que llegó.');
  exigir(valor > 0, 'El monto debe ser mayor que cero.');
  const cuenta = texto(fd.get('cuenta_id'));
  await transaccion(async q => {
    const [a] = await q(`select a.*, p.empresa_id, p.numero, p.cliente_id, ef.nombre entidad from pedido_abonos a join pedidos p on p.id = a.pedido_id
                         join entidades_financiacion ef on ef.id = a.entidad_id where a.id = $1`, [id]);
    exigir(a && ctx.empresasCon('cartera').includes(a.empresa_id), 'No se encontró el abono.');
    exigir(!a.recibido_en, 'Ese abono ya está marcado como recibido.');
    if (cuenta) await deLaEmpresa(q, 'cuentas', cuenta, a.empresa_id);
    let mov = null;
    const [e] = await q('select ventas_mueven_caja from empresas where id = $1', [a.empresa_id]);
    if (e.ventas_mueven_caja && cuenta) {
      [mov] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, pedido_id, tercero_id)
                       values ($1,$2,'ingreso',$3,$4,$5,$6,$7) returning id`,
        [a.empresa_id, fd.get('fecha'), cuenta, valor, `Pago ${a.entidad} · abono ${a.numero}`, a.pedido_id, a.cliente_id]);
    }
    await q(`update pedido_abonos set recibido_en = $2, recibido_monto = $3, recibido_cuenta_id = $4, cobro_movimiento_id = $5 where id = $1`,
      [id, fd.get('fecha'), valor, cuenta, mov?.id ?? null]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Listo: quedó registrado que la entidad giró la plata.' };
});

export const anularCobroAbono = accion('cartera', async (ctx, fd) => {
  const id = texto(fd.get('abono_id'));
  await transaccion(async q => {
    const [a] = await q(`select a.cobro_movimiento_id, p.empresa_id from pedido_abonos a join pedidos p on p.id = a.pedido_id where a.id = $1`, [id]);
    exigir(a && ctx.empresasCon('cartera').includes(a.empresa_id), 'No se encontró el abono.');
    await q(`update pedido_abonos set recibido_en = null, recibido_monto = null, recibido_cuenta_id = null, cobro_movimiento_id = null where id = $1`, [id]);
    if (a.cobro_movimiento_id) await q('delete from movimientos where id = $1', [a.cobro_movimiento_id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Se quitó: el abono vuelve a quedar pendiente de que la entidad gire la plata.' };
});

// ---------------- Cancelar pedido ----------------

// Cancela el pedido con su motivo. Con lo abonado: se le devuelve (sale de la caja como egreso),
// queda como saldo a favor del cliente, o la tienda se lo queda.
export const cancelarPedido = accion('pedidos', async (ctx, fd) => {
  const id = texto(fd.get('pedido_id'));
  const motivo = texto(fd.get('motivo'));
  exigir(MOTIVOS_CANCELACION[motivo], 'Elige el motivo de la cancelación.');
  const nota = texto(fd.get('nota'))?.slice(0, 300) ?? null;
  exigir(motivo !== 'otro' || nota, 'Escribe cuál fue el motivo.');
  let mensaje = 'Pedido cancelado.';
  await transaccion(async q => {
    await empresaPermitida(q, 'pedidos', id, ctx, 'pedidos');
    const [p] = await q('select v.numero, v.estado, v.abonado, p.cliente_id from v_pedidos v join pedidos p on p.id = v.id where v.id = $1', [id]);
    exigir(p.estado !== 'cancelado', 'Ese pedido ya está cancelado.');
    exigir(p.estado !== 'entregado', 'Ese pedido ya se entregó: no se puede cancelar.');
    const abonado = Number(p.abonado) || 0;
    let destino = 'sin_abonos', devuelto = null, mov = null;
    if (abonado > 0) {
      destino = texto(fd.get('destino'));
      exigir(['devuelto', 'saldo_favor', 'retenido'].includes(destino), `El cliente abonó $${abonado.toLocaleString('es-CO')}: elige qué pasa con esa plata.`);
      if (destino === 'devuelto') {
        exigir(ctx.puede('libro'), 'Registrar una devolución saca plata de la caja: la debe hacer alguien con permiso del Libro diario.');
        devuelto = monto(fd.get('monto'));
        exigir(devuelto > 0 && devuelto <= abonado + 0.5, `Lo devuelto debe ser mayor que cero y máximo $${abonado.toLocaleString('es-CO')}.`);
        exigir(fechaValida(fd.get('fecha')), 'Falta la fecha de la devolución.');
        const cuenta = texto(fd.get('cuenta_id'));
        exigir(cuenta, 'Elige de qué cuenta sale la devolución.');
        await deLaEmpresa(q, 'cuentas', cuenta, ctx.empresaId);
        const bolsillo = texto(fd.get('bolsillo_id'));
        exigir(bolsillo, 'Elige de qué bolsillo sale la devolución.');
        await deLaEmpresa(q, 'bolsillos', bolsillo, ctx.empresaId);
        await q(`insert into categorias_gasto (empresa_id, nombre, tipo, guia) values ($1, 'Devoluciones a clientes', 'otros', 'Plata que se le devuelve a un cliente por un pedido cancelado')
                 on conflict (empresa_id, nombre) do nothing`, [ctx.empresaId]);
        const [cat] = await q(`select id from categorias_gasto where empresa_id = $1 and nombre = 'Devoluciones a clientes'`, [ctx.empresaId]);
        // sin pedido_id: si no, contaría como costo del pedido. Queda ligado por devolucion_movimiento_id.
        [mov] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, categoria_id, bolsillo_id, tercero_id)
                         values ($1,$2,'egreso',$3,$4,$5,$6,$7,$8) returning id`,
          [ctx.empresaId, fd.get('fecha'), cuenta, devuelto, `Devolución al cliente · ${p.numero} cancelado`, cat.id, bolsillo, p.cliente_id]);
        mensaje = `Pedido cancelado. La devolución de $${devuelto.toLocaleString('es-CO')} quedó en el Libro diario.`;
      } else if (destino === 'saldo_favor') mensaje = `Pedido cancelado. Los $${abonado.toLocaleString('es-CO')} quedan como saldo a favor del cliente.`;
      else mensaje = `Pedido cancelado. La tienda se queda con los $${abonado.toLocaleString('es-CO')} abonados.`;
    }
    await q(`update pedidos set estado = 'cancelado', motivo_cancelacion = $2, nota_cancelacion = $3, cancelado_en = current_date, cancelado_por = $4,
               abonos_cancelacion = $5, devuelto = $6, devolucion_movimiento_id = $7, fecha_entrega_real = null where id = $1`,
      [id, motivo, nota, ctx.usuario.id, destino, devuelto, mov?.id ?? null]);
  }, ctx.usuario.id);
  return { ok: true, mensaje };
});

// Deshacer la cancelación (se canceló por error o el cliente volvió). Si hubo devolución, se borra del libro.
export const reactivarPedido = accion('pedidos', async (ctx, fd) => {
  const id = texto(fd.get('pedido_id'));
  await transaccion(async q => {
    await empresaPermitida(q, 'pedidos', id, ctx, 'pedidos');
    const [p] = await q('select estado, devolucion_movimiento_id from pedidos where id = $1', [id]);
    exigir(p.estado === 'cancelado', 'Ese pedido no está cancelado.');
    if (p.devolucion_movimiento_id) {
      exigir(ctx.puede('libro'), 'Este pedido tiene una devolución en el Libro diario: lo debe reactivar alguien con permiso del Libro diario.');
      await q('update pedidos set devolucion_movimiento_id = null where id = $1', [id]);
      await q('delete from movimientos where id = $1', [p.devolucion_movimiento_id]);
    }
    await q(`update pedidos set estado = 'por_pedir', motivo_cancelacion = null, nota_cancelacion = null, cancelado_en = null, cancelado_por = null,
               abonos_cancelacion = null, devuelto = null where id = $1`, [id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'El pedido volvió a quedar activo (Por pedir). Cámbiale el estado si ya iba más adelante.' };
});
