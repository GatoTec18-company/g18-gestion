import 'server-only';
import { sql } from './db';

// Quien confirma ventas, o quien vende (de otros solo si ve las ventas de todos)
export const puedeDevolver = (ctx, v) => { const en = k => ctx.empresasCon(k).includes(v.empresa_id); return en('revision') || (en('ventas_registrar') && (en('ventas_ver_todas') || v.registrado_por === ctx.usuario.id)); };

// Lo que todavía se puede devolver de una venta
export const lineasDevolubles = async venta => (await sql(`select l.id linea, coalesce(l.descripcion, p.descripcion) descripcion, l.cantidad, l.precio::float8 precio, l.seriales,
    l.cantidad - coalesce(x.n, 0)::int queda, x.seriales ya
  from inv_venta_lineas l join inv_documentos d on d.id = l.documento_id left join productos p on p.id = l.producto_id
  left join lateral (select sum(r.cantidad) n, array_agg(s) filter (where s is not null) seriales from (
      select r.id, r.cantidad, null::text s from venta_devolucion_lineas r join venta_devoluciones v on v.id = r.devolucion_id where r.linea_id = l.id and v.anulada_en is null
      union all select r.id, 0, upper(s) from venta_devolucion_lineas r join venta_devoluciones v on v.id = r.devolucion_id, unnest(r.seriales) s where r.linea_id = l.id and v.anulada_en is null) r) x on true
  where d.venta_id = $1 and d.anulado_en is null order by l.orden`, [venta])).filter(l => l.queda > 0).map(({ ya, ...l }) => ({ ...l, seriales: l.seriales?.filter(s => !ya?.includes(s.toUpperCase())) ?? null }));

const BASE = `select r.*, r.total::float8 total, r.con_cambio::float8 con_cambio, r.reembolso::float8 reembolso, r.descontado::float8 descontado, d.numero numero_doc, 'DV-' || lpad(d.numero::text, 4, '0') doc,
    v.numero venta_numero, v.numero_factura, v.registrado_por vendio, v.fecha venta_fecha, n.numero cambio_numero, n.total::float8 cambio_total, t.nombre cliente, t.documento, t.telefono, em.nombre vendedor, split_part(e.nombre, ' ', 1) empresa_corta,
    (select string_agg(l.cantidad || ' × ' || coalesce(il.descripcion, p.descripcion), ' + ' order by l.id) from venta_devolucion_lineas l join inv_venta_lineas il on il.id = l.linea_id left join productos p on p.id = il.producto_id where l.devolucion_id = r.id) productos
  from venta_devoluciones r join inv_documentos d on d.id = r.documento_id join ventas v on v.id = r.venta_id join empresas e on e.id = r.empresa_id
  left join ventas n on n.id = r.cambio_id left join terceros t on t.id = v.cliente_id left join empleados em on em.id = v.vendedor_id`;
export const devolucion = async id => (await sql(`${BASE} where r.id = $1`, [id]))[0];
export const devolucionesDeVenta = venta => sql(`${BASE} where (r.venta_id = $1 or r.cambio_id = $1) and r.anulada_en is null order by r.creado_en`, [venta]);
// De un mes: todas, o solo las de las ventas que registró esa persona
export const devolucionesDelMes = (empresas, mes, soloDe = null) => sql(`${BASE} where r.empresa_id = any($1) and date_trunc('month', r.fecha) = $2::date and ($3::uuid is null or v.registrado_por = $3) order by r.fecha desc, r.creado_en desc`, [empresas, mes, soloDe]);
export const lineasDevueltas = id => sql(`select r.id, r.cantidad, r.valor::float8 valor, r.costo_total::float8 costo_total, r.seriales, r.bueno, r.volvio, coalesce(l.descripcion, p.descripcion) descripcion
  from venta_devolucion_lineas r join inv_venta_lineas l on l.id = r.linea_id left join productos p on p.id = l.producto_id where r.devolucion_id = $1 order by l.orden`, [id]);
