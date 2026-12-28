'use server';
import { redirect } from 'next/navigation';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { guardarComprobante } from '@/lib/comprobantes';
import { anularDocumento } from '@/lib/inventarioMov';
import { numeroCompra } from '@/lib/proveedores';
import { accion, deLaEmpresa, empresaPermitida, exigir } from './comun';
import { corto, entrarABodega, leerRenglones, plata, uuid } from './renglones';

const DESTINOS = ['mercancia', 'pedido_cliente', 'activos', 'otro'];

// Egreso al proveedor desde la empresa en pantalla. Se descuenta solo de lo que se debe, empezando por lo más antiguo.
async function pagar(q, ctx, fd, { proveedor, nombre, valor, concepto }) {
  exigir(ctx.puede('libro'), 'Para registrar el pago necesitas permiso del Libro diario. Guarda la compra como deuda.');
  const fecha = texto(fd.get('fecha_pago')), cuenta = texto(fd.get('cuenta_id')), bolsillo = texto(fd.get('bolsillo_id'));
  exigir(fechaValida(fecha), 'Falta la fecha del pago.');
  exigir(fecha <= hoy(), 'La fecha del pago no puede ser futura.');
  exigir(uuid(cuenta), 'Elige de qué cuenta sale la plata.');
  exigir(uuid(bolsillo), 'Elige de qué bolsillo sale la plata.');
  await deLaEmpresa(q, 'cuentas', cuenta, ctx.empresaId);
  await deLaEmpresa(q, 'bolsillos', bolsillo, ctx.empresaId);
  const [cat] = await q(`select id from categorias_gasto where empresa_id = $1 and tipo = 'proveedores' and activa order by (nombre ilike 'proveedores%') desc, nombre limit 1`, [ctx.empresaId]);
  exigir(cat, 'Falta una categoría de gasto para proveedores (Configuración → Categorías).');
  const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, categoria_id, bolsillo_id, tercero_id) values ($1,$2,'egreso',$3,$4,$5,$6,$7,$8) returning id`,
    [ctx.empresaId, fecha, cuenta, valor, (concepto ?? `Pago a ${nombre}`).slice(0, 200), cat.id, bolsillo, proveedor]);
  return m.id;
}

// Una compra a un proveedor: los productos entran a la bodega, queda la deuda y, si se quiere, el pago. Todo junto o nada.
export const registrarCompra = accion('proveedores', async (ctx, fd) => {
  const envio = texto(fd.get('envio')), fecha = texto(fd.get('fecha')), destino = String(fd.get('destino') ?? ''), numero = corto(fd.get('numero'), 60), pago = String(fd.get('pago') ?? 'debe');
  exigir(uuid(envio), 'Vuelve a abrir la pantalla e intenta de nuevo.');
  exigir(fechaValida(fecha), 'Falta la fecha de la factura.');
  exigir(fecha <= hoy(), 'La fecha de la factura no puede ser futura.');
  exigir(DESTINOS.includes(destino), 'Elige para qué fue la compra.');
  exigir(['debe', 'todo', 'parte'].includes(pago), 'Elige cómo se paga.');
  const vence = texto(fd.get('fecha_vencimiento'));
  exigir(!vence || (fechaValida(vence) && vence >= fecha), 'El vencimiento no puede ser antes de la fecha de la factura.');
  let id;
  await transaccion(async q => {
    await q('select pg_advisory_xact_lock(hashtext($1))', [envio]);
    const [ya] = await q('select id from facturas_proveedor where envio = $1', [envio]);   // doble toque o reintento: es la misma compra
    if (ya) { id = ya.id; return; }
    // El proveedor es de la empresa que compra; uno nuevo se crea con solo el nombre
    let prov = texto(fd.get('proveedor_id')), nombre;
    if (prov === 'nuevo') {
      nombre = corto(fd.get('proveedor_nuevo'), 120);
      exigir(nombre, 'Escribe el nombre del proveedor nuevo.');
      await q('select pg_advisory_xact_lock(hashtext($1))', [`proveedor ${ctx.empresaId} ${nombre.toLowerCase()}`]);
      const [t] = await q('select id from terceros where empresa_id = $1 and es_proveedor and lower(nombre) = lower($2) order by proveedor_archivado limit 1', [ctx.empresaId, nombre]);
      if (t) await q('update terceros set proveedor_archivado = false where id = $1 and proveedor_archivado', [t.id]);
      prov = t?.id ?? (await q('insert into terceros (empresa_id, nombre, es_proveedor) values ($1,$2,true) returning id', [ctx.empresaId, nombre]))[0].id;
    }
    exigir(uuid(prov), 'Elige el proveedor.');
    const [t] = await q('select nombre, empresa_id, es_proveedor, proveedor_archivado from terceros where id = $1 for update', [prov]);
    exigir(t?.es_proveedor && !t.proveedor_archivado && t.empresa_id === ctx.empresaId, 'Ese proveedor no es de esta empresa.');
    nombre = t.nombre;
    if (numero) exigir(!(await q('select 1 from facturas_proveedor where proveedor_id = $1 and lower(numero) = lower($2)', [prov, numero])).length, `La factura ${numero} de ${nombre} ya está registrada.`);
    let total, doc = null;
    if (destino === 'mercancia') {
      exigir(ctx.puede('inventario') && ctx.puede('inventario_costos'), 'Para sumar mercancía a la bodega necesitas permiso de inventario y de ver costos.');
      const lineas = await leerRenglones(q, fd, { entra: true, conCosto: true, empresa: ctx.empresaId });
      for (const l of lineas) exigir(l.costo !== null, `${l.p.descripcion}: escribe cuánto costó cada unidad (0 si fue regalo).`);
      total = lineas.reduce((s, l) => s + l.costo * l.cantidad, 0) + (plata(fd.get('otros'), 'El flete') ?? 0);
      doc = await entrarABodega(q, ctx, lineas, { proveedor: nombre, factura: numero, nota: corto(fd.get('observaciones'), 300) });
    } else {
      total = monto(fd.get('monto'));
      exigir(total > 0, 'Escribe el valor de la factura.');
    }
    total = Math.round(total * 100) / 100;
    exigir(total > 0, 'El total de la compra debe ser mayor que cero.');
    const abono = pago === 'todo' ? total : pago === 'parte' ? monto(fd.get('abono')) : 0;
    exigir(pago === 'debe' || (abono > 0 && abono <= total + 0.5), `El pago debe ser mayor que cero y no pasar de ${cop(total)}.`);
    const [{ n }] = await q('select siguiente_numero($1, $2) n', [ctx.empresaId, 'compra']);
    const mov = abono ? await pagar(q, ctx, fd, { proveedor: prov, nombre, valor: abono, concepto: `${pago === 'todo' ? 'Pago' : 'Abono'} a ${nombre} · compra ${numeroCompra(n)}${numero ? ` · factura ${numero}` : ''}` }) : null;
    const [f] = await q(`insert into facturas_proveedor (empresa_id, proveedor_id, numero, fecha, fecha_vencimiento, monto, destino, observaciones, numero_compra, documento_id, pago_id, creado_por, envio)
                         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
      [ctx.empresaId, prov, numero, fecha, vence, total, destino, corto(fd.get('observaciones'), 300), n, doc?.id ?? null, mov, ctx.usuario.id, envio]);
    id = f.id;
    await guardarComprobante(q, { empresaId: ctx.empresaId, destino: 'factura', registroId: id, archivo: fd.get('comprobante') });
  }, ctx.usuario.id);
  redirect(`/proveedores/compra/${id}?nueva=1`);
});

export const pagarProveedor = accion('proveedores', async (ctx, fd) => {
  const id = texto(fd.get('proveedor_id')), valor = monto(fd.get('monto'));
  exigir(uuid(id), 'Elige el proveedor.');
  exigir(valor > 0, 'Escribe cuánto se pagó.');
  let nombre;
  await transaccion(async q => {
    await empresaPermitida(q, 'terceros', id, ctx, 'proveedores');
    const [t] = await q('select nombre, es_proveedor from terceros where id = $1', [id]);
    exigir(t.es_proveedor, 'Elige el proveedor.');
    nombre = t.nombre;
    const nota = corto(fd.get('nota'), 120);
    const m = await pagar(q, ctx, fd, { proveedor: id, nombre, valor, concepto: `Pago a ${nombre}${nota ? ` · ${nota}` : ''}` });
    await guardarComprobante(q, { empresaId: ctx.empresaId, destino: 'movimiento', registroId: m, archivo: fd.get('comprobante') });
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Pago de ${cop(valor)} a ${nombre} registrado: salió de la caja y bajó la deuda.` };
});

// Registrada por error: sale la mercancía de la bodega y se quita la deuda. El pago se quita solo si la persona dice que la plata no salió.
export const anularFactura = accion('proveedores', async (ctx, fd) => {
  const id = texto(fd.get('factura_id')), motivo = corto(fd.get('motivo'), 300);
  exigir(uuid(id), 'Factura no válida.');
  let r = null, quitado = false, prov;
  await transaccion(async q => {
    await empresaPermitida(q, 'facturas_proveedor', id, ctx, 'proveedores');
    const [f] = await q('select * from facturas_proveedor where id = $1 for update', [id]);
    exigir(f, 'Esa factura ya no existe.');
    prov = f.proveedor_id;
    if (f.documento_id) {
      exigir(motivo, 'Escribe por qué se anula.');
      exigir(ctx.empresasCon('inventario').includes(f.empresa_id), 'Para sacar la mercancía de la bodega necesitas permiso de inventario.');
      const [d] = await q('select * from inv_documentos where id = $1 for update', [f.documento_id]);
      r = await anularDocumento(q, d, `Compra ${numeroCompra(f.numero_compra)} anulada: ${motivo}`, ctx.usuario.id);
    }
    await q('delete from facturas_proveedor where id = $1', [id]);
    if (f.pago_id && fd.get('quitar_pago') === 'on') {
      exigir(ctx.empresasCon('libro').includes(f.empresa_id), 'Para quitar el pago necesitas permiso del Libro diario.');
      await q('delete from movimientos where id = $1', [f.pago_id]);
      quitado = true;
    }
  }, ctx.usuario.id);
  redirect(`/proveedores/${prov}?anulada=${quitado ? 'pago' : r ? 'bodega' : '1'}`);
});

// ───────── Poner al día ─────────

// Decir de quién es cada pago ya anotado. No cambia el valor, la cuenta ni la fecha: la caja queda igual.
export const asignarProveedores = accion('proveedores', async (ctx, fd) => {
  const elegidos = [...fd.entries()].filter(([k, v]) => k.startsWith('p_') && uuid(k.slice(2)) && texto(v)).map(([k, v]) => [k.slice(2), String(v)]).sort();
  exigir(elegidos.length, 'Elige el proveedor de al menos un pago.');
  let con = 0, sin = 0;
  await transaccion(async q => {
    for (const [mov, prov] of elegidos) {
      const [m] = await q(`select * from movimientos where id = $1 for update`, [mov]);
      exigir(m && ctx.empresasCon('proveedores').includes(m.empresa_id) && ctx.empresasCon('libro').includes(m.empresa_id) && m.tipo === 'egreso' && m.clase === 'operacion', 'Uno de los pagos ya no existe o no es de tus empresas.');
      if (m.tercero_id) continue;                               // otra persona ya lo asignó
      if (prov === 'ninguno') { await q('update movimientos set sin_proveedor = true where id = $1', [mov]); sin++; continue; }
      exigir(uuid(prov), 'Proveedor no válido.');
      const [t] = await q('select empresa_id, es_proveedor from terceros where id = $1', [prov]);
      exigir(t?.es_proveedor && ctx.empresasCon('proveedores').includes(t.empresa_id), 'Proveedor no encontrado.');
      await q('update movimientos set tercero_id = $2 where id = $1', [mov, prov]);
      // Si ya se había dicho cuánto se le debe, ese saldo ya tenía en cuenta los pagos de antes: no debe bajar otra vez
      await q('update facturas_proveedor set monto = monto + $2, fecha = least(fecha, $4::date) where proveedor_id = $1 and corte is not null and corte > $3', [prov, m.monto, m.creado_en, m.fecha]);
      con++;
    }
  }, ctx.usuario.id);
  return { ok: true, mensaje: [con && `${con} ${con === 1 ? 'pago quedó' : 'pagos quedaron'} con proveedor`, sin && `${sin} ${sin === 1 ? 'marcado' : 'marcados'} como que no ${sin === 1 ? 'lleva' : 'llevan'}`].filter(Boolean).join(' y ') + '.', t: Date.now() };
});

// "Hoy le debo X": la app calcula con cuánto se empezó (X + lo pagado − lo facturado) para que el saldo dé exacto
export const guardarSaldos = accion('proveedores', async (ctx, fd) => {
  const filas = [...fd.entries()].filter(([k, v]) => k.startsWith('s_') && uuid(k.slice(2)) && texto(v)).map(([k, v]) => [k.slice(2), v]).sort();
  exigir(filas.length, 'Escribe cuánto le debes a al menos un proveedor.');
  let n = 0;
  await transaccion(async q => {
    for (const [prov, v] of filas) {
      const debe = plata(v, 'El valor');
      const [t] = await q('select nombre, empresa_id, es_proveedor from terceros where id = $1 for update', [prov]);
      exigir(t?.es_proveedor && ctx.empresasCon('proveedores').includes(t.empresa_id), 'Proveedor no encontrado.');
      const [s] = await q('select facturado, pagado, saldo from v_estado_proveedores where proveedor_id = $1', [prov]);
      const [ini] = await q('select id, monto from facturas_proveedor where proveedor_id = $1 and corte is not null', [prov]);
      const empieza = debe - Number(s.saldo) + Number(ini?.monto ?? 0);
      exigir(empieza >= 0, `${t.nombre}: solo con las compras registradas ya se le deben ${cop(Number(s.saldo) - Number(ini?.monto ?? 0))}. Si es menos, falta registrar un pago.`);
      if (ini && empieza === 0) await q('delete from facturas_proveedor where id = $1', [ini.id]);
      else if (ini) await q('update facturas_proveedor set monto = $2, corte = now() where id = $1', [ini.id, empieza]);
      else if (empieza > 0) await q(`insert into facturas_proveedor (empresa_id, proveedor_id, fecha, monto, destino, observaciones, creado_por, corte)
        select $1, $2, least($3::date, (select min(fecha) from movimientos where tercero_id = $2 and tipo = 'egreso'), (select min(fecha) from facturas_proveedor where proveedor_id = $2)), $4, 'saldo_inicial', 'Lo que se debía al empezar', $5, now()`,
        [t.empresa_id, prov, hoy(), empieza, ctx.usuario.id]);
      n++;
    }
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${n === 1 ? 'Saldo guardado' : `${n} saldos guardados`}.`, t: Date.now() };
});
