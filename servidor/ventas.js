'use server';
import { redirect } from 'next/navigation';
import { transaccion, uno } from '@/lib/db';
import { clienteId, fechaValida, monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { anularDocumento } from '@/lib/inventarioMov';
import { numeroVenta } from '@/lib/ventasProductos';
import { accion, deLaEmpresa, empresaPermitida, exigir } from './comun';
import { corto, guardarVendidos, leerRenglones, uuid } from './renglones';

// Empleado ligado al usuario (se crea la primera vez que registra una venta)
async function empleadoDelUsuario(q, ctx, empresa) {
  const r = await q('select id from empleados where empresa_id = $1 and user_id = $2', [empresa, ctx.usuario.id]);
  if (r.length) return r[0].id;
  return (await q(`insert into empleados (empresa_id, nombre, user_id) values ($1, upper($2), $3)
                   on conflict (empresa_id, nombre) do update set user_id = coalesce(empleados.user_id, excluded.user_id)
                   returning id`, [empresa, ctx.usuario.nombre, ctx.usuario.id]))[0].id;
}

const CONTADO = ['efectivo', 'transferencia', 'tarjeta_debito'];

// Una venta con sus productos y cómo pagó el cliente. Lo de contado NO mueve la caja: esa plata va en el total del día del
// Libro diario. Lo que paga una entidad después (Addi, Sumas Pay, cooperativa, tarjeta) queda por cobrar.
export const vender = accion('ventas_registrar', async (ctx, fd) => {
  const empresa = ctx.empresaId, fecha = texto(fd.get('fecha')), envio = texto(fd.get('envio'));
  exigir(fechaValida(fecha), 'Falta la fecha de la venta.');
  exigir(fecha <= hoy(), 'La fecha no puede ser futura.');
  exigir(uuid(envio), 'Vuelve a abrir la pantalla de vender e intenta de nuevo.');
  let pagos;
  try { pagos = JSON.parse(String(fd.get('pagos'))); } catch { pagos = null; }
  exigir(Array.isArray(pagos) && pagos.length && pagos.length <= 6, 'Indica cómo pagó el cliente.');
  let id;
  await transaccion(async q => {
    await q('select pg_advisory_xact_lock(hashtext($1))', [envio]);
    const [ya] = await q('select id from ventas where envio = $1', [envio]);   // doble toque o reintento: es la misma venta
    if (ya) { id = ya.id; return; }
    const lineas = await leerRenglones(q, fd, { entra: false, conCosto: false, empresa, venta: true, libre: true });
    const total = lineas.reduce((s, l) => s + l.precio * l.cantidad, 0);
    const listos = [];
    for (const p of pagos) {
      const valor = pagos.length === 1 ? total : monto(p?.monto);
      exigir(valor > 0, 'Cada forma de pago debe tener un valor mayor que cero.');
      if (CONTADO.includes(p?.forma)) {
        exigir(p.forma === 'efectivo' || uuid(p.cuenta_id), 'Elige a qué cuenta entró la plata.');
        const [c] = p.forma === 'efectivo' ? await q(`select id from cuentas where empresa_id = $1 and tipo = 'efectivo' and activa order by nombre limit 1`, [empresa])
          : await q(`select id from cuentas where id = $1 and empresa_id = $2 and tipo in ('banco', 'billetera') and activa`, [p.cuenta_id, empresa]);
        exigir(c, p.forma === 'efectivo' ? 'Esta empresa no tiene una cuenta de efectivo activa (Configuración).' : 'Esa cuenta no está activa en esta empresa.');
        listos.push({ forma: p.forma, valor, cuenta: c.id });
      } else {
        exigir(p?.forma === 'financiada' && uuid(p.entidad_id), 'Elige cómo pagó el cliente.');
        exigir(!listos.some(x => x.entidad), 'Solo se puede usar una entidad por venta. Registra la otra parte en una venta aparte.');
        const [e] = await q('select id from entidades_financiacion where id = $1 and empresa_id = $2 and activa', [p.entidad_id, empresa]);
        exigir(e, 'Esa entidad no está activa en esta empresa (Configuración → Entidades).');
        listos.push({ forma: 'financiada', valor, entidad: e.id });
      }
    }
    const pagado = listos.reduce((s, p) => s + p.valor, 0);
    exigir(Math.abs(pagado - total) < 0.5, `Los pagos suman ${cop(pagado)} y la venta es de ${cop(total)}.`);
    const alContado = !listos.some(p => p.entidad);
    exigir(alContado || (texto(fd.get('cliente_nombre')) && texto(fd.get('cliente_documento'))), 'Escribe el nombre y la cédula del cliente: la entidad los necesita.');
    exigir(texto(fd.get('cliente_nombre')) || !(texto(fd.get('cliente_documento')) || texto(fd.get('cliente_telefono'))), 'Escribe el nombre del cliente.');
    const cliente = await clienteId(q, empresa, { nombre: fd.get('cliente_nombre'), documento: fd.get('cliente_documento'), telefono: fd.get('cliente_telefono') });
    // Quien no ve las ventas de todos queda como vendedor de su propia venta
    let vendedor = ctx.puede('ventas_ver_todas') ? texto(fd.get('vendedor')) : await empleadoDelUsuario(q, ctx, empresa);
    if (vendedor && ctx.puede('ventas_ver_todas')) {
      const nombre = vendedor === 'nuevo' ? texto(fd.get('vendedor_nuevo')) : vendedor;
      exigir(nombre, 'Escribe el nombre del vendedor nuevo.');
      vendedor = (await q(`insert into empleados (empresa_id, nombre) values ($1, upper($2))
                           on conflict (empresa_id, nombre) do update set activo = true returning id`, [empresa, nombre]))[0].id;
    }
    const aprobada = alContado || ctx.puede('revision');
    const producto = lineas.map(l => `${l.cantidad > 1 ? `${l.cantidad} × ` : ''}${l.p.descripcion}${l.seriales ? ` (${l.seriales.join(', ')})` : ''}`).join(' + ').slice(0, 300);
    const [{ n }] = await q('select siguiente_numero($1, $2) n', [empresa, 'venta']);
    const [v] = await q(`insert into ventas (empresa_id, fecha, numero_factura, vendedor_id, cliente_id, total, observaciones, producto, registrado_por, revision, revisado_por, revisado_en, numero, al_contado, envio)
                         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
      [empresa, fecha, texto(fd.get('numero_factura')), vendedor, cliente, total, corto(fd.get('observaciones'), 300), producto, ctx.usuario.id,
       aprobada ? 'aprobada' : 'pendiente', aprobada ? ctx.usuario.id : null, aprobada ? new Date() : null, n, alContado, envio]);
    id = v.id;
    for (const p of listos) await q('insert into venta_pagos (venta_id, forma, monto, cuenta_id, entidad_id, detalle, referencia) values ($1,$2,$3,$4,$5,$6,$7)',
      [id, p.forma, p.valor, p.cuenta ?? null, p.entidad ?? null, p.entidad ? texto(fd.get('detalle')) : null, p.entidad ? texto(fd.get('referencia')) : null]);
    await guardarVendidos(q, ctx, { fecha, venta: id, lineas });
  }, ctx.usuario.id);
  redirect(`/ventas/${id}?nueva=1`);
});

// Devuelve los productos a la bodega y, si la empresa lleva la caja venta por venta, quita lo que esa venta había sumado
async function deshacer(q, venta, motivo, usuario) {
  const [d] = await q('select * from inv_documentos where venta_id = $1 and anulado_en is null for update', [venta]);
  await q(`delete from movimientos where venta_pago_id in (select id from venta_pagos where venta_id = $1 and forma not in ('financiada', 'credito_directo'))`, [venta]);
  return d ? anularDocumento(q, d, motivo, usuario) : null;
}

// Venta registrada por error. Queda en la lista como anulada; no se borra.
export const anularVenta = accion(null, async (ctx, fd) => {
  const id = texto(fd.get('id')), motivo = corto(fd.get('motivo'), 300);
  exigir(uuid(id), 'Venta no válida.');
  exigir(motivo, 'Escribe por qué se anula.');
  let r, n;
  await transaccion(async q => {
    const [v] = await q(`select *, (creado_en at time zone 'America/Bogota')::date dia_creada from ventas where id = $1 for update`, [id]);
    const confirma = v && ctx.empresasCon('revision').includes(v.empresa_id);
    exigir(v?.numero && (confirma || v.registrado_por === ctx.usuario.id), 'Venta no encontrada.');
    exigir(confirma || (ctx.empresasCon('ventas_registrar').includes(v.empresa_id) && v.dia_creada === hoy() && (v.al_contado || v.revision === 'pendiente')), 'Solo puedes anular tus ventas del mismo día. Pídeselo a quien confirma las ventas.');
    exigir(v.revision !== 'rechazada', 'Esa venta ya está anulada o rechazada.');
    const [cobrada] = await q('select 1 from cobros c join venta_pagos vp on vp.id = c.venta_pago_id where vp.venta_id = $1 limit 1', [id]);
    exigir(!cobrada, 'La entidad ya pagó esta venta. Primero quita ese pago en Seguimiento de ventas.');
    n = numeroVenta(v.numero);
    // El número de factura queda libre para registrarla bien
    await q(`update ventas set revision = 'rechazada', anulada_en = now(), anulada_por = $2, nota_revision = $3, numero_factura = null where id = $1`,
      [id, ctx.usuario.id, `${motivo}${v.numero_factura ? ` (tenía la factura ${v.numero_factura})` : ''}`]);
    r = await deshacer(q, id, `Venta ${n} anulada: ${motivo}`, ctx.usuario.id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${n} anulada${r?.und ? ': los productos volvieron a la bodega' : ''}.${r?.aviso ?? ''}` };
});

// Llega la plata de una entidad (o abono de crédito de la tienda).
export const registrarCobro = accion('cartera', async (ctx, fd) => {
  const id = texto(fd.get('venta_pago_id'));
  const valor = monto(fd.get('monto'));
  const c = await uno(`select * from v_cuentas_por_cobrar where venta_pago_id = $1 and empresa_id = any($2)`, [id, ctx.empresasCon('cartera')]);
  exigir(c, 'No se encontró la venta.');
  exigir(fechaValida(fd.get('fecha')), 'Indica la fecha del pago.');
  exigir(valor > 0, 'El monto debe ser mayor que cero.');
  exigir(valor <= c.pendiente + 0.5, `El pendiente es ${c.pendiente.toLocaleString('es-CO')}.`);
  const cuenta = texto(fd.get('cuenta_id'));
  await transaccion(async q => {
    if (cuenta) await deLaEmpresa(q, 'cuentas', cuenta, c.empresa_id);
    const [cob] = await q(`insert into cobros (venta_pago_id, fecha, monto, cuenta_id, registrado_por) values ($1,$2,$3,$4,$5) returning id`,
      [id, fd.get('fecha'), valor, cuenta, ctx.usuario.id]);
    const [e] = await q('select ventas_mueven_caja from empresas where id = $1', [c.empresa_id]);
    if (e.ventas_mueven_caja && cuenta) {
      const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, venta_pago_id)
                           values ($1,$2,'ingreso',$3,$4,$5,$6) returning id`,
        [c.empresa_id, fd.get('fecha'), cuenta, valor,
         `Pago ${c.entidad ?? 'crédito'}${c.numero_factura ? ' ' + c.numero_factura : ''}${c.cliente ? ' · ' + c.cliente : ''}`, id]);
      await q('update cobros set movimiento_id = $2 where id = $1', [cob.id, m.id]);
    }
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pago registrado.' };
});

// Etapa final: la plata ya llegó y se aplica a la factura en el sistema contable (cierra la venta).
export const marcarAplicado = accion('cartera', async (ctx, fd) => {
  const id = texto(fd.get('venta_pago_id'));
  const aplicar = fd.get('valor') === 'si';
  await transaccion(async q => {
    const r = await q(`select v.id venta_id, v.empresa_id, v.numero_factura from venta_pagos vp join ventas v on v.id = vp.venta_id where vp.id = $1`, [id]);
    exigir(r.length && ctx.empresasCon('cartera').includes(r[0].empresa_id), 'Venta no encontrada.');
    const factura = texto(fd.get('numero_factura'));
    if (aplicar) exigir(factura || r[0].numero_factura, 'Escribe el número de la factura a la que se aplicó el pago.');
    if (factura) await q('update ventas set numero_factura = $2 where id = $1', [r[0].venta_id, factura]);
    await q(`update venta_pagos set aplicado_en_factura = $2, aplicado_en = case when $2 then now() end,
               aplicado_por = case when $2 then $3::uuid end where id = $1`, [id, aplicar, ctx.usuario.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: aplicar ? 'Aplicada en la factura: venta cerrada.' : 'Se reabrió: vuelve a "por aplicar en factura".' };
});

// El administrador aprueba o rechaza una venta financiada registrada por el personal.
export const revisarVenta = accion('revision', async (ctx, fd) => {
  const id = texto(fd.get('venta_id'));
  const decision = fd.get('decision') === 'aprobada' ? 'aprobada' : 'rechazada';
  const nota = texto(fd.get('nota'));
  exigir(decision === 'aprobada' || nota, 'Escribe el motivo del rechazo para que el vendedor lo vea.');
  let vuelve = '';
  await transaccion(async q => {
    await empresaPermitida(q, 'ventas', id, ctx, 'revision');
    const [v] = await q('select revision, numero, anulada_en from ventas where id = $1 for update', [id]);
    exigir(!v.anulada_en, 'Esa venta está anulada.');
    // Al rechazarla, sus productos volvieron a la bodega: para revivirla hay que registrarla de nuevo
    exigir(!(v.numero && v.revision === 'rechazada'), 'Esa venta fue rechazada y sus productos volvieron a la bodega. Regístrala de nuevo en Vender.');
    await q(`update ventas set revision = $2, revisado_por = $3, revisado_en = now(), nota_revision = $4 where id = $1`,
      [id, decision, ctx.usuario.id, nota]);
    // Rechazada: lo que se había descontado de la bodega vuelve
    const r = decision === 'rechazada' ? await deshacer(q, id, `Venta rechazada: ${nota}`, ctx.usuario.id) : null;
    if (r?.und) vuelve = ` Sus productos volvieron a la bodega (${r.doc} anulado).${r.aviso}`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: decision === 'aprobada' ? 'Confirmada en la plataforma: ahora espera el pago.' : `Venta rechazada.${vuelve}` };
});

// Corregir datos de una venta financiada. Quien la confirma puede siempre;
// quien la registró, solo mientras está por confirmar.
export const editarVenta = accion('ventas_registrar', async (ctx, fd) => {
  const id = texto(fd.get('venta_id'));
  const total = monto(fd.get('total'));
  exigir(total > 0, 'El valor debe ser mayor que cero.');
  exigir(fechaValida(fd.get('fecha')), 'Falta la fecha.');
  exigir(texto(fd.get('producto')), 'Escribe el producto.');
  await transaccion(async q => {
    const [v] = await q(`select v.empresa_id, v.registrado_por, v.revision, v.numero, v.fecha, v.producto, vp.monto, vp.id vp_id, vp.forma,
                           vp.recibido_previo + coalesce((select sum(monto) from cobros where venta_pago_id = vp.id), 0) recibido
                         from ventas v join venta_pagos vp on vp.venta_id = v.id where v.id = $1 and vp.forma in ('financiada', 'credito_directo') limit 1`, [id]);
    exigir(v && [...ctx.empresasCon('ventas_registrar'), ...ctx.empresasCon('revision')].includes(v.empresa_id), 'Venta no encontrada.');
    exigir(ctx.empresasCon('revision').includes(v.empresa_id) || (v.registrado_por === ctx.usuario.id && v.revision === 'pendiente'),
      'Solo puedes corregir tus ventas mientras están por confirmar.');
    exigir(total + 0.5 >= Number(v.recibido), `Ya se recibieron ${Number(v.recibido).toLocaleString('es-CO')}: el valor no puede ser menor.`);
    if (v.numero) {   // venta con productos: solo se corrigen la factura y los datos de la entidad
      exigir(Math.abs(total - Number(v.monto)) < 0.5 && fd.get('fecha') === v.fecha && texto(fd.get('producto')) === v.producto,
        'Esta venta tiene sus productos registrados. Para cambiar el valor, la fecha o los productos, anúlala y regístrala de nuevo.');
      await q('update ventas set numero_factura = $2 where id = $1', [id, texto(fd.get('numero_factura'))]);
      await q('update venta_pagos set referencia = $2, detalle = $3 where id = $1', [v.vp_id, texto(fd.get('referencia')), texto(fd.get('detalle'))]);
      return;
    }
    await q(`update ventas set fecha = $2, numero_factura = $3, producto = $4, total = $5 where id = $1`,
      [id, fd.get('fecha'), texto(fd.get('numero_factura')), texto(fd.get('producto')), total]);
    await q(`update inv_documentos set fecha = $2 where venta_id = $1 and anulado_en is null and fecha <> $2`, [id, fd.get('fecha')]);
    await q(`update venta_pagos set monto = $2, referencia = $3, detalle = $4, fecha_estimada_pago = null where id = $1`,
      [v.vp_id, total, texto(fd.get('referencia')), texto(fd.get('detalle'))]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Venta corregida.' };
});

// Anular un pago registrado por error (vuelve a quedar pendiente)
export const anularCobro = accion('cartera', async (ctx, fd) => {
  const id = texto(fd.get('cobro_id'));
  await transaccion(async q => {
    const [c] = await q(`select v.empresa_id, c.movimiento_id from cobros c join venta_pagos vp on vp.id = c.venta_pago_id
                         join ventas v on v.id = vp.venta_id where c.id = $1`, [id]);
    exigir(c && ctx.empresasCon('cartera').includes(c.empresa_id), 'Pago no encontrado.');
    await q('delete from cobros where id = $1', [id]);
    if (c.movimiento_id) await q('delete from movimientos where id = $1', [c.movimiento_id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pago anulado: la venta vuelve a quedar pendiente por ese valor.' };
});
