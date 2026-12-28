import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { hoy } from '@/lib/fechas';
import { fecha } from '@/lib/formato';
import { atiendeGarantias } from '@/lib/garantias';
import { contexto } from '@/lib/sesion';
import { LINEAS, numeroVenta } from '@/lib/ventasProductos';
import { Encabezado } from '@/components/ui/Comunes';
import FormGarantia from '@/components/formularios/FormGarantia';

export default async function NuevaGarantia({ searchParams }) {
  const ctx = await contexto(searchParams), ids = atiendeGarantias(ctx), vid = ctx.sp.venta;
  if (!ids.length) redirect('/sin-permiso');
  let v = null;
  if (vid) {
    v = /^[0-9a-f-]{36}$/i.test(vid) ? await uno(`select v.*, t.nombre cliente, e.nombre empresa, (select ${LINEAS} from inv_documentos d where d.venta_id = v.id and d.anulado_en is null) lineas from ventas v join empresas e on e.id = v.empresa_id left join terceros t on t.id = v.cliente_id where v.id = $1`, [vid]) : null;
    const en = k => v && ctx.empresasCon(k).includes(v.empresa_id);
    if (!v || v.revision === 'rechazada' || !ids.includes(v.empresa_id) || !(en('ventas_ver_todas') || en('revision') || en('cartera') || v.registrado_por === ctx.usuario.id)) notFound();
  } else if (!ids.includes(ctx.empresa.id)) redirect('/sin-permiso');
  const clientes = v?.cliente_id ? [] : await sql('select id, nombre, documento, telefono from terceros where empresa_id = $1 and es_cliente order by nombre', [v?.empresa_id ?? ctx.empresa.id]);
  const lineas = v ? (v.lineas ?? [{ descripcion: v.producto ?? 'Producto' }]).map(l => ({ descripcion: l.descripcion, seriales: l.seriales ?? null })) : null;
  return <>
    <Encabezado titulo="Recibir garantía" sub={v ? `Venta ${v.numero ? numeroVenta(v.numero) : v.numero_factura ?? ''} del ${fecha(v.fecha)}${v.cliente ? ` · ${v.cliente}` : ''} · ${v.empresa}` : `${ctx.empresa.nombre} · un producto que ya se le había vendido`}><Link className="btn-sec btn-link" href={v ? `/ventas/${v.id}` : '/garantias'}>← {v ? 'La venta' : 'Garantías'}</Link></Encabezado>
    {!v && <p className="muted">Si la venta está en la app, ábrela y toca «Recibir garantía»: así queda enlazada.</p>}
    <FormGarantia key={v?.id ?? ctx.empresa.id} venta={v?.id} lineas={lineas} conCliente={!!v?.cliente_id} clientes={clientes} hoy={hoy()} />
  </>;
}
