'use server';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { cop, fecha } from '@/lib/formato';
import { guardarComprobante } from '@/lib/comprobantes';
import { accion, empresaElegida, exigir } from './comun';

const uuid = v => /^[0-9a-f-]{36}$/i.test(String(v ?? ''));
const hoy = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const fechaDe = (fd, k = 'fecha') => (fechaValida(fd.get(k)) ? fd.get(k) : hoy());
const marcados = fd => [...new Set(fd.getAll('item').map(String).filter(uuid))];

async function evento(q, ids, ev, detalle, usuario) {
  for (const id of ids) await q('insert into consignacion_eventos (item_id, evento, detalle, usuario_id) values ($1,$2,$3,$4)', [id, ev, detalle ?? null, usuario]);
}

// Nuestro lado: el consignatario debe ser de una empresa donde la persona maneja consignación
async function consignatarioPermitido(q, ctx, id) {
  exigir(uuid(id), 'Elige la tienda.');
  const [c] = await q('select * from consignatarios where id = $1', [id]);
  exigir(c && ctx.empresasCon('consignacion').includes(c.empresa_id), 'Tienda no encontrada.');
  return c;
}
async function itemPermitido(q, ctx, id) {
  exigir(uuid(id), 'Unidad no válida.');
  const [i] = await q('select i.*, c.empresa_id, c.nombre tienda from consignacion_items i join consignatarios c on c.id = i.consignatario_id where i.id = $1', [id]);
  exigir(i && ctx.empresasCon('consignacion').includes(i.empresa_id), 'Unidad no encontrada.');
  return i;
}
// Lado de la tienda: el usuario debe estar ligado a una tienda activa
async function miTienda(q, ctx) {
  const [c] = await q('select * from consignatarios where usuario_id = $1 and activo', [ctx.usuario.id]);
  exigir(c, 'Tu usuario no está ligado a ninguna tienda en consignación.');
  return c;
}

// Ingreso en el Libro diario de la empresa dueña de la mercancía (opcional al verificar)
async function ingresoLibro(q, ctx, c, destino, fecha, valor, concepto) {
  if (!destino?.startsWith('cuenta:')) return null;
  exigir(ctx.empresasCon('libro').includes(c.empresa_id), 'Necesitas permiso del Libro diario para registrar la entrada de la plata.');
  const cuenta = destino.slice(7);
  const [cu] = await q('select id from cuentas where id = $1 and empresa_id = $2 and activa', [cuenta, c.empresa_id]);
  exigir(cu, 'Esa cuenta no es de la empresa dueña de la mercancía.');
  const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto) values ($1,$2,'ingreso',$3,$4,$5) returning id`,
    [c.empresa_id, fecha, cuenta, valor, concepto]);
  return m.id;
}

// ───────── Nuestro lado ─────────

export const guardarConsignatario = accion('consignacion', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  const nombre = texto(fd.get('nombre'))?.slice(0, 80);
  exigir(nombre, 'Escribe el nombre de la tienda.');
  let creado;
  await transaccion(async q => {
    if (id) {
      await consignatarioPermitido(q, ctx, id);
      await q('update consignatarios set nombre = $2, telefono = $3, nota = $4, activo = $5 where id = $1',
        [id, nombre, texto(fd.get('telefono'))?.slice(0, 40) ?? null, texto(fd.get('nota'))?.slice(0, 300) ?? null, fd.get('activo') === 'on']);
    } else {
      const empresa = empresaElegida(fd, ctx, 'consignacion');
      [creado] = await q('insert into consignatarios (empresa_id, nombre, telefono, nota) values ($1,$2,$3,$4) returning id',
        [empresa, nombre, texto(fd.get('telefono'))?.slice(0, 40) ?? null, texto(fd.get('nota'))?.slice(0, 300) ?? null]);
    }
    // Usuario con el que la tienda entra a su panel (solo quien maneja la configuración lo cambia)
    if (fd.has('usuario_id') && ctx.puede('configuracion')) {
      const usuario = texto(fd.get('usuario_id'));
      const cid = id ?? creado.id;
      if (usuario) {
        exigir((await q('select 1 from miembros where user_id = $1 and activo', [usuario])).length, 'Usuario no encontrado.');
        const [ya] = await q('select nombre from consignatarios where usuario_id = $1 and id <> $2', [usuario, cid]);
        exigir(!ya, `Ese usuario ya está ligado a ${ya?.nombre}.`);
      }
      await q('update consignatarios set usuario_id = $2 where id = $1', [cid, usuario]);
    }
  }, ctx.usuario.id);
  return { ok: true, mensaje: id ? 'Datos guardados.' : `Tienda ${nombre} creada.` };
});

// Dejar mercancía: una fila por unidad (una referencia por renglón, o la cantidad si no tienen serial)
export const enviarMercancia = accion('consignacion', async (ctx, fd) => {
  const producto = texto(fd.get('producto'))?.slice(0, 160);
  const costo = monto(fd.get('costo'));
  const precio = texto(fd.get('precio_venta')) ? monto(fd.get('precio_venta')) : null;
  const refs = String(fd.get('referencias') ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const cantidad = refs.length || Math.floor(Number(fd.get('cantidad')) || 1);
  exigir(producto, 'Escribe el producto.');
  exigir(costo > 0, 'Escribe en cuánto se la dejamos (lo que nos paga la tienda por unidad).');
  exigir(precio === null || precio > 0, 'El precio de venta debe ser mayor que cero.');
  exigir(cantidad >= 1 && cantidad <= 200, 'Máximo 200 unidades por envío.');
  exigir(new Set(refs).size === refs.length, 'Hay referencias repetidas.');
  await transaccion(async q => {
    const c = await consignatarioPermitido(q, ctx, texto(fd.get('consignatario_id')));
    exigir(c.activo, 'Esa tienda está inactiva.');
    const fecha = fechaDe(fd);
    for (let k = 0; k < cantidad; k++) {
      const [i] = await q(`insert into consignacion_items (consignatario_id, producto, referencia, costo, precio_venta, enviado_en, nota)
                           values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [c.id, producto, refs[k] ?? null, costo, precio, fecha, texto(fd.get('nota'))?.slice(0, 200) ?? null]);
      await evento(q, [i.id], 'Enviado a la tienda', `${c.nombre} · se la dejamos en ${cop(costo)}${precio ? ` · nuestro precio ${cop(precio)}` : ''}`, ctx.usuario.id);
    }
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${cantidad} ${cantidad === 1 ? 'unidad enviada' : 'unidades enviadas'} en consignación.` };
});

export const editarItem = accion('consignacion', async (ctx, fd) => {
  const producto = texto(fd.get('producto'))?.slice(0, 160);
  const costo = monto(fd.get('costo'));
  const precio = texto(fd.get('precio_venta')) ? monto(fd.get('precio_venta')) : null;
  exigir(producto && costo > 0, 'Escribe el producto y en cuánto se la dejamos.');
  await transaccion(async q => {
    const i = await itemPermitido(q, ctx, texto(fd.get('id')));
    exigir(['en_tienda', 'vendido', 'devuelto'].includes(i.estado), 'Esa unidad ya tiene un pago reportado: no se puede cambiar.');
    await q('update consignacion_items set producto = $2, referencia = $3, costo = $4, precio_venta = $5, nota = $6 where id = $1',
      [i.id, producto, texto(fd.get('referencia'))?.slice(0, 80) ?? null, costo, precio, texto(fd.get('nota'))?.slice(0, 200) ?? null]);
    const cambios = [i.costo != costo && `costo ${cop(i.costo)} → ${cop(costo)}`, i.producto !== producto && `producto “${producto}”`].filter(Boolean).join(' · ');
    await evento(q, [i.id], 'Datos corregidos', cambios || null, ctx.usuario.id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Unidad actualizada.' };
});

// Cambiar el estado de una unidad desde nuestro lado: devuelta, vendida o de vuelta en la tienda
export const cambiarItem = accion('consignacion', async (ctx, fd) => {
  const a = texto(fd.get('accion'));
  const reglas = { devuelto: ['en_tienda'], vendido: ['en_tienda'], en_tienda: ['vendido', 'devuelto'] };
  exigir(reglas[a], 'Acción no válida.');
  let msg;
  await transaccion(async q => {
    const i = await itemPermitido(q, ctx, texto(fd.get('id')));
    exigir(reglas[a].includes(i.estado), 'Esa unidad no está en un estado que permita este cambio.');
    const f = hoy();
    await q(`update consignacion_items set estado = $2, vendido_en = case when $2 = 'vendido' then $3::date when $2 = 'en_tienda' then null else vendido_en end,
               devuelto_en = case when $2 = 'devuelto' then $3::date else null end where id = $1`, [i.id, a, f]);
    const txt = { devuelto: 'Devuelta a nosotros', vendido: 'Marcada vendida (por nosotros)', en_tienda: i.estado === 'devuelto' ? 'Volvió a la tienda' : 'Venta deshecha: sigue en la tienda' }[a];
    await evento(q, [i.id], txt, null, ctx.usuario.id);
    msg = txt + '.';
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

export const verificarPago = accion('consignacion', async (ctx, fd) => {
  let msg;
  await transaccion(async q => {
    const [p] = await q('select * from consignacion_pagos where id = $1', [texto(fd.get('id'))]);
    exigir(p, 'Pago no encontrado.');
    const c = await consignatarioPermitido(q, ctx, p.consignatario_id);
    exigir(p.estado === 'por_verificar', 'Ese pago ya se revisó.');
    const mov = await ingresoLibro(q, ctx, c, texto(fd.get('destino')), p.fecha, p.monto, `Pago consignación ${c.nombre}`);
    await q(`update consignacion_pagos set estado = 'verificado', verificado_por = $2, verificado_en = now(), movimiento_id = $3 where id = $1`, [p.id, ctx.usuario.id, mov]);
    const ids = (await q(`update consignacion_items set estado = 'pagado' where pago_id = $1 returning id`, [p.id])).map(r => r.id);
    await evento(q, ids, 'Pago verificado', `${cop(p.monto)} del ${fecha(p.fecha)}${mov ? ' · entró al Libro diario' : ''}`, ctx.usuario.id);
    msg = `Pago de ${cop(p.monto)} verificado: ${ids.length} ${ids.length === 1 ? 'unidad quedó pagada' : 'unidades quedaron pagadas'}.${mov ? ' La entrada quedó en el Libro diario.' : ''}`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

export const rechazarPago = accion('consignacion', async (ctx, fd) => {
  const motivo = texto(fd.get('motivo'))?.slice(0, 200);
  exigir(motivo, 'Escribe por qué se rechaza (ej. no llegó la plata a la cuenta).');
  await transaccion(async q => {
    const [p] = await q('select * from consignacion_pagos where id = $1', [texto(fd.get('id'))]);
    exigir(p, 'Pago no encontrado.');
    await consignatarioPermitido(q, ctx, p.consignatario_id);
    exigir(p.estado === 'por_verificar', 'Ese pago ya se revisó.');
    await q(`update consignacion_pagos set estado = 'rechazado', verificado_por = $2, verificado_en = now(), motivo_rechazo = $3 where id = $1`, [p.id, ctx.usuario.id, motivo]);
    const ids = (await q(`update consignacion_items set estado = 'vendido', pago_id = null where pago_id = $1 returning id`, [p.id])).map(r => r.id);
    await evento(q, ids, 'Pago rechazado', `${cop(p.monto)} · ${motivo}`, ctx.usuario.id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pago rechazado: las unidades quedan otra vez por pagar.' };
});

// La tienda nos pagó en persona: lo registramos nosotros y queda verificado de una vez
export const registrarPagoNuestro = accion('consignacion', async (ctx, fd) => {
  const ids = marcados(fd);
  exigir(ids.length, 'Marca las unidades que pagó.');
  let msg;
  await transaccion(async q => {
    const c = await consignatarioPermitido(q, ctx, texto(fd.get('consignatario_id')));
    const items = await q(`select id, costo from consignacion_items where id = any($1) and consignatario_id = $2 and estado in ('en_tienda', 'vendido')`, [ids, c.id]);
    exigir(items.length === ids.length, 'Alguna unidad ya no está pendiente de pago. Recarga la página.');
    const total = items.reduce((s, i) => s + Number(i.costo), 0), fecha = fechaDe(fd);
    const mov = await ingresoLibro(q, ctx, c, texto(fd.get('destino')), fecha, total, `Pago consignación ${c.nombre}`);
    const [p] = await q(`insert into consignacion_pagos (consignatario_id, fecha, monto, medio, nota, estado, reportado_por, verificado_por, verificado_en, movimiento_id)
                         values ($1,$2,$3,$4,$5,'verificado',$6,$6,now(),$7) returning id`,
      [c.id, fecha, total, texto(fd.get('medio'))?.slice(0, 40) ?? null, 'Registrado por nosotros', ctx.usuario.id, mov]);
    await q(`update consignacion_items set estado = 'pagado', pago_id = $2, vendido_en = coalesce(vendido_en, $3) where id = any($1)`, [ids, p.id, fecha]);
    await evento(q, ids, 'Pagada (registrado por nosotros)', `${cop(total)} en total${mov ? ' · entró al Libro diario' : ''}`, ctx.usuario.id);
    msg = `Pago de ${cop(total)} registrado: ${ids.length} ${ids.length === 1 ? 'unidad pagada' : 'unidades pagadas'}.`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

// ───────── Lado de la tienda (entra con su usuario) ─────────

export const tiendaMarcarVendidos = accion(null, async (ctx, fd) => {
  const ids = marcados(fd);
  exigir(ids.length, 'Marca las unidades que vendiste.');
  await transaccion(async q => {
    const c = await miTienda(q, ctx);
    const n = (await q(`update consignacion_items set estado = 'vendido', vendido_en = $3 where id = any($1) and consignatario_id = $2 and estado = 'en_tienda' returning id`,
      [ids, c.id, fechaDe(fd)])).map(r => r.id);
    exigir(n.length === ids.length, 'Alguna unidad ya no está en tu tienda. Recarga la página.');
    await evento(q, n, 'Vendida (reportado por la tienda)', null, ctx.usuario.id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${ids.length} ${ids.length === 1 ? 'unidad marcada' : 'unidades marcadas'} como vendida. Queda por pagar.` };
});

export const tiendaDeshacerVenta = accion(null, async (ctx, fd) => {
  await transaccion(async q => {
    const c = await miTienda(q, ctx);
    const n = (await q(`update consignacion_items set estado = 'en_tienda', vendido_en = null where id = $1 and consignatario_id = $2 and estado = 'vendido' returning id`,
      [texto(fd.get('id')), c.id])).map(r => r.id);
    exigir(n.length, 'Esa unidad no se puede devolver a la tienda.');
    await evento(q, n, 'Venta deshecha por la tienda', null, ctx.usuario.id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Listo: la unidad sigue en tu tienda.' };
});

// La tienda reporta que nos pagó unas unidades; nosotros lo verificamos
export const tiendaReportarPago = accion(null, async (ctx, fd) => {
  const ids = marcados(fd);
  exigir(ids.length, 'Marca las unidades que estás pagando.');
  const medio = texto(fd.get('medio'))?.slice(0, 40);
  exigir(medio, 'Elige cómo pagaste.');
  let msg;
  await transaccion(async q => {
    const c = await miTienda(q, ctx);
    const items = await q(`select id, costo from consignacion_items where id = any($1) and consignatario_id = $2 and estado in ('en_tienda', 'vendido')`, [ids, c.id]);
    exigir(items.length === ids.length, 'Alguna unidad ya tiene un pago reportado. Recarga la página.');
    const total = items.reduce((s, i) => s + Number(i.costo), 0), fecha = fechaDe(fd);
    const [p] = await q(`insert into consignacion_pagos (consignatario_id, fecha, monto, medio, referencia, nota, reportado_por) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [c.id, fecha, total, medio, texto(fd.get('referencia'))?.slice(0, 80) ?? null, texto(fd.get('nota'))?.slice(0, 200) ?? null, ctx.usuario.id]);
    await guardarComprobante(q, { empresaId: c.empresa_id, destino: 'consignacion', registroId: p.id, archivo: fd.get('archivo') });
    await q(`update consignacion_items set estado = 'pago_reportado', pago_id = $2, vendido_en = coalesce(vendido_en, $3) where id = any($1)`, [ids, p.id, fecha]);
    await evento(q, ids, 'Pago reportado por la tienda', `${cop(total)} por ${medio}`, ctx.usuario.id);
    msg = `Pago de ${cop(total)} reportado. Queda por verificar: te avisamos cuando lo confirmemos.`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

// La tienda se equivocó en el reporte: lo quita mientras no se haya verificado
export const tiendaQuitarReporte = accion(null, async (ctx, fd) => {
  await transaccion(async q => {
    const c = await miTienda(q, ctx);
    const [p] = await q(`select id from consignacion_pagos where id = $1 and consignatario_id = $2 and estado = 'por_verificar'`, [texto(fd.get('id')), c.id]);
    exigir(p, 'Ese pago ya se revisó: no se puede quitar.');
    const ids = (await q(`update consignacion_items set estado = 'vendido', pago_id = null where pago_id = $1 returning id`, [p.id])).map(r => r.id);
    await evento(q, ids, 'Reporte de pago quitado por la tienda', null, ctx.usuario.id);
    await q('delete from consignacion_pagos where id = $1', [p.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Reporte quitado: las unidades quedan por pagar.' };
});
