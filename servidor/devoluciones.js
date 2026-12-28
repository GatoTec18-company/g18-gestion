'use server';
import { redirect } from 'next/navigation';
import { transaccion } from '@/lib/db';
import { fechaValida, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { anularDocumento, apartar, meter, numeroInv, porCosto } from '@/lib/inventarioMov';
import { numeroVenta } from '@/lib/ventasProductos';
import { accion, deLaEmpresa, exigir } from './comun';
import { corto, deshacer, guardarVendidos, leerRenglones, nombreProductos, nuevoDocumento, plata, sinDevoluciones, unidades, uuid } from './renglones';

const redondo = n => Math.round(n * 100) / 100;

// Qué devuelve el cliente: [{ linea, cantidad | seriales, valor, bueno }]
async function leerDevueltos(q, fd, venta) {
  let filas;
  try { filas = JSON.parse(String(fd.get('devueltos'))); } catch { filas = null; }
  exigir(Array.isArray(filas) && filas.length && filas.length <= 200, 'Marca qué producto devuelve el cliente.');
  const out = [];
  for (const f of filas) {
    const [l] = uuid(f?.linea) ? await q(`select l.*, coalesce(l.descripcion, p.descripcion) nombre, coalesce(p.maneja_serial, false) maneja_serial,
        (select coalesce(sum(r.cantidad), 0)::int from venta_devolucion_lineas r join venta_devoluciones x on x.id = r.devolucion_id where r.linea_id = l.id and x.anulada_en is null) ya,
        (select array_agg(upper(s)) from venta_devolucion_lineas r join venta_devoluciones x on x.id = r.devolucion_id, unnest(r.seriales) s where r.linea_id = l.id and x.anulada_en is null) seriales_ya
      from inv_venta_lineas l join inv_documentos d on d.id = l.documento_id left join productos p on p.id = l.producto_id where l.id = $1 and d.venta_id = $2 and d.anulado_en is null`, [f.linea, venta]) : [];
    exigir(l, 'Ese producto no es de esta venta.');
    exigir(!out.some(x => x.l.id === l.id), `${l.nombre} está dos veces.`);
    let seriales = null;
    if (l.seriales) {
      seriales = [...new Set((Array.isArray(f.seriales) ? f.seriales : []).map(String))];
      exigir(seriales.length, `${l.nombre}: marca el serial que devuelve.`);
      for (const s of seriales) exigir(l.seriales.includes(s) && !l.seriales_ya?.includes(s.toUpperCase()), `${l.nombre}: el serial ${s.slice(0, 40)} no se vendió ahí o ya se devolvió.`);
    }
    const cantidad = seriales ? seriales.length : unidades(f.cantidad);
    exigir(cantidad > 0, `${l.nombre}: escribe cuántos devuelve.`);
    exigir(cantidad <= l.cantidad - l.ya, l.ya >= l.cantidad ? `${l.nombre} ya se devolvió.` : `${l.nombre}: solo se pueden devolver ${l.cantidad - l.ya}.`);
    const tope = redondo(l.precio * cantidad), valor = plata(f.valor, `Lo que se le reconoce por ${l.nombre}`) ?? tope;
    exigir(valor <= tope + 0.5, `${l.nombre}: no se puede reconocer más de ${cop(tope)}, que fue lo que pagó.`);
    out.push({ l, cantidad, seriales, valor: Math.min(valor, tope), bueno: f.bueno === true });
  }
  return out;
}

// El cliente devuelve productos de una venta: se lleva otros, se le devuelve la plata o se descuenta de lo que falta por cobrar.
// La venta original no cambia. Todo se guarda junto o no se guarda nada.
export const registrarDevolucion = accion(null, async (ctx, fd) => {
  const venta = texto(fd.get('venta_id')), envio = texto(fd.get('envio')), fecha = texto(fd.get('fecha')), modo = String(fd.get('modo') ?? ''), motivo = corto(fd.get('motivo'), 300);
  exigir(uuid(venta), 'Venta no válida.');
  exigir(uuid(envio), 'Vuelve a abrir la pantalla e intenta de nuevo.');
  exigir(['cambio', 'plata', 'descontar'].includes(modo), 'Elige qué quiere el cliente.');
  exigir(fechaValida(fecha) && fecha <= hoy(), 'La fecha no es válida.');
  exigir(motivo, 'Escribe por qué lo devuelve.');
  let id;
  await transaccion(async q => {
    const [v] = await q('select * from ventas where id = $1 for update', [venta]);        // una devolución a la vez por venta
    const en = k => v && ctx.empresasCon(k).includes(v.empresa_id);
    exigir(en('revision') || (en('ventas_registrar') && (en('ventas_ver_todas') || v.registrado_por === ctx.usuario.id)), 'Venta no encontrada.');
    const [ya] = await q('select id from venta_devoluciones where envio = $1', [envio]);
    if (ya) { id = ya.id; return; }
    exigir(v.revision !== 'rechazada', 'Esa venta está anulada o rechazada.');
    exigir(v.revision === 'aprobada', 'Esa venta todavía está por confirmar. Si no se hizo, anúlala.');
    exigir(fecha >= v.fecha, 'La devolución no puede ser antes de la venta.');
    const c = { ...ctx, empresaId: v.empresa_id };      // todo queda en la empresa que vendió
    const devueltos = await leerDevueltos(q, fd, venta), total = redondo(devueltos.reduce((s, x) => s + x.valor, 0));
    exigir(total > 0, 'Escribe cuánto se le reconoce al cliente.');

    // 1. Lo devuelto en buen estado vuelve a la bodega con el costo con el que salió
    const d = await nuevoDocumento(q, c, 'devolucion', { fecha, motivo, nota: `Venta ${v.numero ? numeroVenta(v.numero) : v.numero_factura ?? ''}`.trim() });
    const deCatalogo = [...new Set(devueltos.filter(x => x.bueno && x.l.producto_id).map(x => x.l.producto_id))].sort();
    if (deCatalogo.length) await apartar(q, [v.empresa_id], deCatalogo);
    for (const x of devueltos) {
      const { l } = x, unidad = l.costo_total === null ? null : Number(l.costo_total) / l.cantidad;
      const grupos = x.seriales && l.descontado ? await porCosto(q, v.empresa_id, l.producto_id, x.seriales) : [[unidad, x.seriales]];
      x.costo = grupos.some(([k]) => k === null) ? null : redondo(grupos.reduce((s, [k, ss]) => s + Number(k) * (ss?.length ?? x.cantidad), 0));
      const [i] = x.bueno && l.producto_id ? await q('select contado_en from inventario where empresa_id = $1 and producto_id = $2', [v.empresa_id, l.producto_id]) : [];
      x.volvio = !!i?.contado_en && (!l.maneja_serial || !!x.seriales);
      if (!x.volvio) continue;
      for (const [k, seriales] of grupos) await meter(q, { empresa: v.empresa_id, producto: l.producto_id, tipo: 'devolucion', cantidad: seriales?.length ?? x.cantidad, costo: k === null ? null : redondo(Number(k)), seriales,
        documento: numeroInv(d), documentoId: d.id, nota: 'Devuelto por un cliente', usuario: ctx.usuario.id });
    }

    // 2. Con qué se arregla
    let conCambio = 0, cambio = null, reembolso = 0, movimiento = null, descontado = 0, pago = null;
    if (modo === 'cambio') {
      const lineas = await leerRenglones(q, fd, { entra: false, conCosto: false, empresa: v.empresa_id, venta: true, libre: true });
      const nuevo = redondo(lineas.reduce((s, l) => s + l.precio * l.cantidad, 0));
      conCambio = Math.min(total, nuevo); reembolso = redondo(total - conCambio);
      const falta = redondo(nuevo - conCambio), forma = String(fd.get('forma') ?? '');
      let cuenta = null;
      if (falta > 0) {
        exigir(['efectivo', 'transferencia', 'tarjeta_debito'].includes(forma), `El cliente paga ${cop(falta)} más: elige cómo.`);
        exigir(forma === 'efectivo' || uuid(fd.get('cuenta_pago')), 'Elige a qué cuenta entró la plata.');
        const [k] = forma === 'efectivo' ? await q(`select id from cuentas where empresa_id = $1 and tipo = 'efectivo' and activa order by nombre limit 1`, [v.empresa_id])
          : await q(`select id from cuentas where id = $1 and empresa_id = $2 and tipo in ('banco', 'billetera') and activa`, [fd.get('cuenta_pago'), v.empresa_id]);
        exigir(k, 'Esa cuenta no está activa en esta empresa.');
        cuenta = k.id;
      }
      const [{ n }] = await q('select siguiente_numero($1, $2) n', [v.empresa_id, 'venta']);
      const [nv] = await q(`insert into ventas (empresa_id, fecha, vendedor_id, cliente_id, total, observaciones, producto, registrado_por, revision, revisado_por, revisado_en, numero, al_contado)
        values ($1,$2,$3,$4,$5,$6,$7,$8,'aprobada',$8,now(),$9,true) returning id`,
        [v.empresa_id, fecha, v.vendedor_id, v.cliente_id, nuevo, `Cambio ${numeroInv(d)}`, nombreProductos(lineas), ctx.usuario.id, n]);
      cambio = nv.id;
      await q(`insert into venta_pagos (venta_id, forma, monto) values ($1,'cambio',$2)`, [cambio, conCambio]);
      if (falta > 0) await q('insert into venta_pagos (venta_id, forma, monto, cuenta_id) values ($1,$2,$3,$4)', [cambio, forma, falta, cuenta]);
      await guardarVendidos(q, c, { fecha, venta: cambio, lineas });
    } else if (modo === 'plata') reembolso = total;
    else {
      exigir(en('cartera') || en('revision'), 'Para descontarlo de lo que falta por cobrar necesitas permiso de pagos de ventas.');
      const [p] = await q('select venta_pago_id, pendiente from v_cuentas_por_cobrar where venta_id = $1 and pendiente > 0', [venta]);
      exigir(p, 'De esta venta ya no falta nada por cobrar.');
      exigir(Number(p.pendiente) + 0.5 >= total, `De esta venta solo faltan ${cop(p.pendiente)} por cobrar.`);
      descontado = Math.min(total, Number(p.pendiente)); pago = p.venta_pago_id;
      exigir(descontado === total, `De esta venta solo faltan ${cop(p.pendiente)} por cobrar.`);
      await q('update venta_pagos set devuelto = devuelto + $2 where id = $1', [pago, descontado]);
    }
    if (reembolso > 0) {
      exigir(en('libro'), `Hay que devolverle ${cop(reembolso)} al cliente: eso lo registra quien maneja el Libro diario.`);
      const cuenta = texto(fd.get('cuenta_id')), bolsillo = texto(fd.get('bolsillo_id'));
      exigir(uuid(cuenta), 'Elige de qué cuenta sale la plata.');
      exigir(uuid(bolsillo), 'Elige de qué bolsillo sale la plata.');
      await deLaEmpresa(q, 'cuentas', cuenta, v.empresa_id);
      await deLaEmpresa(q, 'bolsillos', bolsillo, v.empresa_id);
      await q(`insert into categorias_gasto (empresa_id, nombre, tipo, guia) values ($1, 'Devoluciones a clientes', 'gasto_variable', 'Se usa sola al devolverle la plata a un cliente') on conflict (empresa_id, nombre) do nothing`, [v.empresa_id]);
      const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, categoria_id, bolsillo_id)
        select $1,$2,'egreso',$3,$4,$5,id,$6 from categorias_gasto where empresa_id = $1 and nombre = 'Devoluciones a clientes' returning id`,
        [v.empresa_id, fecha, cuenta, reembolso, `Devolución ${numeroInv(d)} · ${devueltos.map(x => x.l.nombre).join(' + ')}`.slice(0, 200), bolsillo]);
      movimiento = m.id;
    }
    const [r] = await q(`insert into venta_devoluciones (empresa_id, documento_id, venta_id, fecha, total, con_cambio, cambio_id, reembolso, movimiento_id, descontado, venta_pago_id, motivo, creado_por, envio)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`, [v.empresa_id, d.id, venta, fecha, total, conCambio, cambio, reembolso, movimiento, descontado, pago, motivo, ctx.usuario.id, envio]);
    id = r.id;
    for (const x of devueltos) await q('insert into venta_devolucion_lineas (devolucion_id, linea_id, cantidad, valor, costo_total, seriales, bueno, volvio) values ($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, x.l.id, x.cantidad, x.valor, x.costo, x.seriales, x.bueno, x.volvio]);
  }, ctx.usuario.id);
  redirect(`/ventas/devolucion/${id}?nueva=1`);
});

// Registrada por error: los productos salen otra vez de la bodega y se deshace la plata, el descuento y la venta del cambio
export const anularDevolucion = accion(null, async (ctx, fd) => {
  const id = texto(fd.get('id')), motivo = corto(fd.get('motivo'), 300);
  exigir(uuid(id), 'Devolución no válida.');
  exigir(motivo, 'Escribe por qué se anula.');
  let doc, aviso = '';
  await transaccion(async q => {
    const [r] = await q(`select *, (creado_en at time zone 'America/Bogota')::date dia_creada from venta_devoluciones where id = $1`, [id]);
    const en = k => r && ctx.empresasCon(k).includes(r.empresa_id);
    exigir(en('revision') || (en('ventas_registrar') && r.creado_por === ctx.usuario.id), 'Devolución no encontrada.');
    exigir(en('revision') || r.dia_creada === hoy(), 'Solo puedes anular tus devoluciones del mismo día. Pídeselo a quien confirma las ventas.');
    exigir(!r.movimiento_id || en('libro'), 'Se le devolvió plata al cliente: la anula quien maneja el Libro diario.');
    await q('select 1 from ventas where id = $1 for update', [r.venta_id]);
    const [{ anulada_en: ya }] = await q('select anulada_en from venta_devoluciones where id = $1 for update', [id]);
    exigir(!ya, 'Esa devolución ya está anulada.');
    const [d] = await q('select * from inv_documentos where id = $1 for update', [r.documento_id]);
    doc = numeroInv(d);
    await q('update venta_devoluciones set anulada_en = now(), anulada_por = $2, motivo_anulacion = $3 where id = $1', [id, ctx.usuario.id, motivo]);
    if (r.cambio_id) {
      await sinDevoluciones(q, r.cambio_id);
      await q(`update ventas set revision = 'rechazada', anulada_en = now(), anulada_por = $2, nota_revision = $3 where id = $1`, [r.cambio_id, ctx.usuario.id, `Cambio ${doc} anulado: ${motivo}`]);
      aviso += (await deshacer(q, r.cambio_id, `Cambio ${doc} anulado: ${motivo}`, ctx.usuario.id))?.aviso ?? '';
    }
    aviso += (await anularDocumento(q, d, motivo, ctx.usuario.id)).aviso;
    if (r.movimiento_id) await q('delete from movimientos where id = $1', [r.movimiento_id]);
    if (r.venta_pago_id) await q('update venta_pagos set devuelto = devuelto - $2 where id = $1', [r.venta_pago_id, r.descontado]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${doc} anulada: todo quedó como antes.${aviso}` };
});
