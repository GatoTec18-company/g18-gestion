import { sql } from '@/lib/db';
import { contextoAccion, SinPermiso } from '@/lib/sesion';
import { cop, fecha } from '@/lib/formato';

export const dynamic = 'force-dynamic';

// Buscador general: cada persona encuentra solo lo que ya puede ver en su menú.
const NORM = c => `translate(lower(coalesce(${c}, '')), 'áéíóúüñ', 'aeiouun')`;
export async function GET(req) {
  let ctx;
  try { ctx = await contextoAccion(null); } catch (e) { if (e instanceof SinPermiso) return Response.json({ error: e.message }, { status: 401 }); throw e; }
  if (ctx.usuario.debeCambiarClave) return Response.json({ grupos: [] }, { status: 403 });
  const q = String(new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 60);
  if (q.length < 2) return Response.json({ grupos: [] });
  const patron = `%${q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\\%_]/g, '\\$&')}%`;
  // Un valor escrito como 120.000 también busca por monto
  const monto = /^\$?[\d.]{3,}$/.test(q) ? Number(q.replace(/[^\d]/g, '')) : null;
  const con = cols => `(${cols.map(c => `${NORM(c)} like $2`).join(' or ')})`;
  const grupos = [], tareas = [];
  const buscar = (orden, titulo, puede, consulta, params, fila) => { if (puede) tareas.push(sql(consulta, params).then(r => { if (r.length) grupos.push({ orden, titulo, filas: r.map(fila) }); })); };

  const cl = ctx.empresasCon('clientes'), pe = ctx.empresasCon('pedidos'), pr = ctx.empresasCon('proveedores');
  const ca = [...new Set([...ctx.empresasCon('cartera'), ...ctx.empresasCon('revision')])];
  buscar(1, 'Clientes', ctx.puede('clientes'), `select t.id, t.nombre, t.documento, t.telefono from terceros t where t.es_cliente and t.empresa_id = any($1)
    and ${con(['t.nombre', 't.documento', 't.telefono'])} order by t.nombre limit 5`, [cl, patron],
    x => ({ href: `/clientes/${x.id}`, icono: 'personas', texto: x.nombre, detalle: [x.documento && `CC ${x.documento}`, x.telefono].filter(Boolean).join(' · ') }));
  buscar(2, 'Pedidos', ctx.puede('pedidos'), `select p.id, p.numero, p.producto, p.cliente, p.fecha_pedido from v_pedidos p where p.empresa_id = any($1)
    and ${con(['p.numero', 'p.producto', 'p.cliente', 'p.telefono'])} order by p.fecha_pedido desc limit 5`, [pe, patron],
    x => ({ href: `/pedidos/${x.id}`, icono: 'caja', texto: `${x.numero} · ${x.producto ?? ''}`, detalle: [x.cliente, fecha(x.fecha_pedido)].filter(Boolean).join(' · ') }));
  buscar(3, 'Ventas', ctx.puede('cartera') || ctx.puede('revision'), `select v.id, v.producto, t.nombre cliente, v.total monto, v.fecha fecha_venta, v.numero from ventas v left join terceros t on t.id = v.cliente_id
    where v.empresa_id = any($1) and (${con(['v.producto', 't.nombre', 't.documento', 'v.numero_factura', "'VT-' || lpad(v.numero::text, 4, '0')", "(select string_agg(concat_ws(' ', p.referencia, ef.nombre), ' ') from venta_pagos p left join entidades_financiacion ef on ef.id = p.entidad_id where p.venta_id = v.id)"])} or v.total = $3) order by v.fecha desc, v.creado_en desc limit 5`, [ca, patron, monto],
    x => ({ href: `/ventas/${x.id}`, icono: 'tarjeta', texto: x.producto ?? 'Venta', detalle: [x.numero && `VT-${String(x.numero).padStart(4, '0')}`, x.cliente, cop(x.monto), fecha(x.fecha_venta)].filter(Boolean).join(' · ') }));
  buscar(4, 'Proveedores', ctx.puede('proveedores'), `select t.nombre from terceros t where t.es_proveedor and not t.proveedor_archivado and t.empresa_id = any($1)
    and ${con(['t.nombre', 't.documento'])} order by t.nombre limit 4`, [pr, patron],
    x => ({ href: '/proveedores', icono: 'camion', texto: x.nombre, detalle: 'Estado de cuenta' }));
  buscar(5, 'Libro diario', ctx.puede('libro'), `select m.id, m.fecha, m.tipo, m.monto, m.concepto, t.nombre tercero from movimientos m left join terceros t on t.id = m.tercero_id
    where m.empresa_id = any($1) and (${con(['m.concepto', 't.nombre'])} or m.monto = $3) order by m.fecha desc, m.creado_en desc limit 6`, [[ctx.empresaId], patron, monto],
    x => ({ href: `/libro/movimiento/${x.id}`, icono: 'libro', texto: x.concepto, detalle: `${x.tipo === 'ingreso' ? '+' : '−'}${cop(x.monto)} · ${fecha(x.fecha)}` }));
  buscar(6, 'Inventario', ctx.puede('inventario') || ctx.puede('inventario_ver'), `select p.id, p.codigo, p.descripcion, i.existencias, i.contado_en from productos p left join inventario i on i.producto_id = p.id and i.empresa_id = $1
    where p.activo and (${con(['p.codigo', 'p.descripcion', 'p.referencia'])} or exists (select 1 from inv_seriales s where s.producto_id = p.id and s.empresa_id = $1 and s.disponible and lower(s.serial) like $2)) order by p.descripcion limit 5`, [ctx.empresaId, patron],
    x => ({ href: `/inventario/${x.id}`, icono: 'caja', texto: x.descripcion, detalle: `${x.codigo} · ${x.contado_en ? `${x.existencias} en la bodega` : 'sin contar'}` }));
  await Promise.all(tareas);
  return Response.json({ grupos: grupos.sort((a, b) => a.orden - b.orden) }, { headers: { 'Cache-Control': 'no-store' } });
}
