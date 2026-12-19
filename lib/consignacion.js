import 'server-only';
import { sql } from './db';

// Todo lo de una tienda en consignación: unidades (con su historial), pagos y totales.
export async function datosConsignacion(consignatarioId) {
  const [items, pagos, eventos] = await Promise.all([
    sql(`select * from consignacion_items where consignatario_id = $1
         order by case estado when 'vendido' then 0 when 'pago_reportado' then 1 when 'en_tienda' then 2 when 'pagado' then 3 else 4 end, enviado_en desc, producto, referencia`, [consignatarioId]),
    sql(`select p.*, (select count(*)::int from consignacion_items i where i.pago_id = p.id) unidades,
           (select id from comprobantes where consignacion_pago_id = p.id limit 1) comprobante_id,
           (select nombre from miembros where user_id = p.reportado_por limit 1) reportado_nombre,
           (select nombre from miembros where user_id = p.verificado_por limit 1) verificado_nombre,
           (select string_agg(i.producto || coalesce(' · ' || i.referencia, ''), ', ' order by i.producto) from consignacion_items i where i.pago_id = p.id) detalle
         from consignacion_pagos p where p.consignatario_id = $1 order by p.reportado_en desc`, [consignatarioId]),
    sql(`select e.*, (select nombre from miembros where user_id = e.usuario_id limit 1) quien
         from consignacion_eventos e join consignacion_items i on i.id = e.item_id where i.consignatario_id = $1 order by e.fecha`, [consignatarioId]),
  ]);
  const suma = est => items.filter(i => est.includes(i.estado)).reduce((s, i) => s + Number(i.costo), 0);
  const cuenta = est => items.filter(i => est.includes(i.estado)).length;
  const historial = {};
  for (const e of eventos) (historial[e.item_id] ??= []).push(e);
  return {
    items, pagos, historial,
    totales: {
      enTienda: suma(['en_tienda']), nEnTienda: cuenta(['en_tienda']),
      porPagar: suma(['vendido']), nPorPagar: cuenta(['vendido']),
      porVerificar: suma(['pago_reportado']), nPorVerificar: cuenta(['pago_reportado']),
      pagado: suma(['pagado']), nPagado: cuenta(['pagado']), nDevuelto: cuenta(['devuelto']),
      valorVentaEnTienda: items.filter(i => i.estado === 'en_tienda').reduce((s, i) => s + Number(i.precio_venta ?? 0), 0),
    },
  };
}

// La tienda ligada a un usuario (para su panel)
export async function tiendaDelUsuario(usuarioId) {
  return (await sql('select * from consignatarios where usuario_id = $1 and activo', [usuarioId]))[0] ?? null;
}
