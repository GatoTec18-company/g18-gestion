'use server';
import { redirect } from 'next/navigation';
import { transaccion } from '@/lib/db';
import { clienteId, fechaValida, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { atiendeGarantias, ESTADOS, numeroGarantia, RESULTADOS } from '@/lib/garantias';
import { accion, exigir } from './comun';
import { corto, uuid } from './renglones';

const fechaOpcional = (v, que) => { const f = texto(v); exigir(!f || fechaValida(f), `${que} no es válida.`); return f; };

// Un cliente trae un producto por garantía. No mueve la bodega ni la plata: solo se le hace seguimiento.
export const recibirGarantia = accion(null, async (ctx, fd) => {
  const envio = texto(fd.get('envio')), venta = texto(fd.get('venta_id')), falla = corto(fd.get('falla'), 500), prometida = fechaOpcional(fd.get('prometida'), 'La fecha prometida');
  exigir(uuid(envio), 'Vuelve a abrir la pantalla e intenta de nuevo.');
  exigir(falla, 'Escribe qué le pasa al producto.');
  exigir(!prometida || prometida >= hoy(), 'La fecha prometida no puede ser pasada.');
  let id;
  await transaccion(async q => {
    await q('select pg_advisory_xact_lock(hashtext($1))', [envio]);
    const [ya] = await q('select id from garantias where envio = $1', [envio]);
    if (ya) { id = ya.id; return; }
    let empresa = ctx.empresaId, producto = corto(fd.get('producto'), 200), comprado = fechaOpcional(fd.get('comprado_en'), 'La fecha de compra'), cliente = null;
    if (venta) {
      exigir(uuid(venta), 'Venta no válida.');
      const [v] = await q('select empresa_id, fecha, cliente_id, registrado_por, revision from ventas where id = $1', [venta]);
      const en = k => v && ctx.empresasCon(k).includes(v.empresa_id);
      exigir(en('ventas_ver_todas') || en('revision') || en('cartera') || (en('ventas_registrar') && v.registrado_por === ctx.usuario.id), 'Venta no encontrada.');
      exigir(v.revision !== 'rechazada', 'Esa venta está anulada.');
      empresa = v.empresa_id; comprado = v.fecha; cliente = v.cliente_id;
    }
    exigir(atiendeGarantias(ctx).includes(empresa), 'No tienes permiso para recibir garantías en esta empresa.');
    exigir(producto, 'Escribe qué producto trae.');
    exigir(!comprado || comprado <= hoy(), 'La fecha de compra no puede ser futura.');
    if (!cliente) {
      exigir(texto(fd.get('cliente_nombre')), 'Escribe el nombre del cliente.');
      exigir(texto(fd.get('cliente_telefono')), 'Escribe el teléfono del cliente, para avisarle.');
      cliente = await clienteId(q, empresa, { nombre: fd.get('cliente_nombre'), documento: fd.get('cliente_documento'), telefono: fd.get('cliente_telefono') });
    }
    const [{ n }] = await q('select siguiente_numero($1, $2) n', [empresa, 'garantia']);
    const [g] = await q(`insert into garantias (empresa_id, numero, fecha, venta_id, producto, serial, comprado_en, cliente_id, falla, entrega_con, prometida, creado_por, envio)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`, [empresa, n, hoy(), venta, producto, corto(fd.get('serial'), 80), comprado, cliente, falla, corto(fd.get('entrega_con'), 200), prometida, ctx.usuario.id, envio]);
    id = g.id;
    await q(`insert into garantia_pasos (garantia_id, estado, usuario_id) values ($1,'recibida',$2)`, [id, ctx.usuario.id]);
  }, ctx.usuario.id);
  redirect(`/garantias/${id}?nueva=1`);
});

// Siguiente paso: la mandamos al proveedor, ya está lista, el cliente la recogió… o solo una nota
export const moverGarantia = accion(null, async (ctx, fd) => {
  const id = texto(fd.get('id')), estado = String(fd.get('estado') ?? ''), resultado = texto(fd.get('resultado')), nota = corto(fd.get('nota'), 500), prometida = fechaOpcional(fd.get('prometida'), 'La fecha prometida');
  exigir(uuid(id), 'Garantía no válida.');
  exigir(estado in ESTADOS, 'Elige en qué va la garantía.');
  let n;
  await transaccion(async q => {
    const [g] = await q('select * from garantias where id = $1 for update', [id]);
    exigir(g && atiendeGarantias(ctx).includes(g.empresa_id), 'Garantía no encontrada.');
    const cierra = ['lista', 'entregada'].includes(estado), res = cierra ? resultado ?? g.resultado : null;
    exigir(!cierra || res in RESULTADOS, 'Elige cómo se resolvió.');
    exigir(estado !== 'proveedor' || corto(fd.get('proveedor'), 120) || g.proveedor, 'Escribe a quién se le mandó.');
    exigir(estado !== g.estado || nota || prometida !== g.prometida || res !== g.resultado, 'No cambiaste nada: elige el paso siguiente o escribe una nota.');
    await q('update garantias set estado = $2, resultado = $3, proveedor = coalesce($4, proveedor), prometida = $5, movido_en = now() where id = $1', [id, estado, res, corto(fd.get('proveedor'), 120), prometida]);
    await q('insert into garantia_pasos (garantia_id, estado, nota, usuario_id) values ($1,$2,$3,$4)', [id, estado, nota, ctx.usuario.id]);
    n = numeroGarantia(g.numero);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${n}: ${ESTADOS[estado][0].toLowerCase()}.` };
});
