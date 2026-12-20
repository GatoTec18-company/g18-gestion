import { uno } from '@/lib/db';
import { contextoAccion, SinPermiso } from '@/lib/sesion';
import { destinoDeFila, puedeEnEmpresa } from '@/lib/comprobantes';

export const dynamic = 'force-dynamic';

export async function GET(_req, { params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('No encontrado', { status: 404 });
  let ctx;
  try { ctx = await contextoAccion(null); } catch (e) {
    if (e instanceof SinPermiso) return new Response(e.message, { status: 401 });
    throw e;
  }
  const c = await uno('select * from comprobantes where id = $1', [id]);
  // El comprobante de un pago de consignación también lo ve la tienda que lo subió
  const deSuTienda = c?.consignacion_pago_id && await uno(`select 1 from consignacion_pagos p join consignatarios t on t.id = p.consignatario_id
                                                          where p.id = $1 and t.usuario_id = $2`, [c.consignacion_pago_id, ctx.usuario.id]);
  // Los soportes de una entrega: también los ve quien solo tiene permiso de ver consignación
  const deEntrega = c?.consig_entrega_id && (ctx.empresasCon('consignacion_ver').includes(c.empresa_id)
    || await uno(`select 1 from consig_entregas e join consignatarios t on t.id = e.consignatario_id where e.id = $1 and t.usuario_id = $2 and e.estado <> 'borrador'`, [c.consig_entrega_id, ctx.usuario.id]));
  const deDevolucion = c?.consig_devolucion_id && (ctx.empresasCon('consignacion_ver').includes(c.empresa_id)
    || await uno(`select 1 from consig_devoluciones d join consignatarios t on t.id = d.consignatario_id where d.id = $1 and t.usuario_id = $2`, [c.consig_devolucion_id, ctx.usuario.id]));
  const deRecaudo = c?.consig_recaudo_id && (ctx.empresasCon('consignacion_ver').includes(c.empresa_id)
    || await uno(`select 1 from consig_recaudos r join consignatarios t on t.id = r.consignatario_id where r.id = $1 and t.usuario_id = $2`, [c.consig_recaudo_id, ctx.usuario.id]));
  if (!c || !(deSuTienda || deEntrega || deDevolucion || deRecaudo || puedeEnEmpresa(ctx, destinoDeFila(c), c.empresa_id))) return new Response('No encontrado', { status: 404 });
  return new Response(c.datos, {
    headers: {
      'Content-Type': c.tipo,
      'Content-Disposition': `inline; filename="${encodeURIComponent(c.nombre)}"`,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      ...(c.tipo.startsWith('image/') ? { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } : {}),
    },
  });
}
