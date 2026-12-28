import 'server-only';
import { sql } from './db';
import { numeroInv } from './inventarioMov';

// Quién anota qué se vendió: quien registra ventas o maneja el inventario. Sin "ver ventas de todos" solo ve lo suyo.
export const anotaVendidos = ctx => ctx.puede('ventas_registrar') || ctx.puede('inventario');
export const veVendidos = ctx => anotaVendidos(ctx) || ctx.puede('ventas_ver_todas');
export const veTodosVendidos = ctx => ctx.puede('ventas_ver_todas') || ctx.puede('inventario');

export const numeroVenta = n => `VT-${String(n).padStart(4, '0')}`;
// Lo que el cliente pagó de contado en una venta (alias v): esa plata ya está en el total del día del Libro diario
export const CONTADO = `coalesce((select sum(vp.monto) from venta_pagos vp where vp.venta_id = v.id and vp.forma not in ('financiada', 'credito_directo', 'cambio')), 0)::float8`;
// Lo que se cubrió con un producto devuelto (alias v): es venta, pero no es plata
export const CON_CAMBIO = `coalesce((select sum(vp.monto) from venta_pagos vp where vp.venta_id = v.id and vp.forma = 'cambio'), 0)::float8`;
export const FORMA_PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta_debito: 'Tarjeta débito', financiada: 'Financiada', credito_directo: 'Crédito tienda', cambio: 'Producto devuelto' };
export const LINEAS = `(select json_agg(json_build_object('linea', l.id, 'producto_id', l.producto_id, 'codigo', p.codigo, 'descripcion', coalesce(l.descripcion, p.descripcion), 'cantidad', l.cantidad, 'precio', l.precio::float8,
    'costo_total', l.costo_total::float8, 'seriales', l.seriales, 'descontado', l.descontado) order by l.orden) from inv_venta_lineas l left join productos p on p.id = l.producto_id where l.documento_id = d.id)`;

export async function vendidosDelDia(empresa, dia, soloDe = null) {
  const r = await sql(`select d.*, (select nombre from miembros where user_id = d.creado_por limit 1) creo, v.producto venta_producto, v.numero venta_numero, v.total::float8 venta_total, ${CONTADO} venta_contado, ${LINEAS} lineas
    from inv_documentos d left join ventas v on v.id = d.venta_id
    where d.tipo = 'venta' and d.empresa_id = $1 and d.fecha = $2 and ($3::uuid is null or d.creado_por = $3) order by d.creado_en desc`, [empresa, dia, soloDe]);
  return r.map(d => ({ ...d, doc: numeroInv(d) }));
}
export const lineasVenta = async id => (await sql(`select ${LINEAS} lineas from inv_documentos d where d.id = $1`, [id]))[0]?.lineas ?? [];
