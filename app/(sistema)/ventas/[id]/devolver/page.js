import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { hoy } from '@/lib/fechas';
import { fecha } from '@/lib/formato';
import { bodega } from '@/lib/inventario';
import { medios } from '@/lib/proveedores';
import { contexto } from '@/lib/sesion';
import { numeroVenta } from '@/lib/ventasProductos';
import { lineasDevolubles, puedeDevolver } from '@/lib/devoluciones';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormDevolucion from '@/components/formularios/FormDevolucion';

export default async function Devolver({ params, searchParams }) {
  const ctx = await contexto(searchParams), { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const v = await uno('select v.*, e.nombre empresa, t.nombre cliente from ventas v join empresas e on e.id = v.empresa_id left join terceros t on t.id = v.cliente_id where v.id = $1', [id]);
  if (!v || !puedeDevolver(ctx, v) || v.revision !== 'aprobada') notFound();
  const e = v.empresa_id, en = k => ctx.empresasCon(k).includes(e), paga = en('libro');
  const [lineas, catalogo, m, cuentasPago, cobrar] = await Promise.all([lineasDevolubles(id), bodega(e), paga ? medios(e) : { cuentas: [], bolsillos: [] },
    sql(`select id, nombre from cuentas where empresa_id = $1 and activa and tipo in ('banco', 'billetera') order by tipo, nombre`, [e]),
    en('cartera') || en('revision') ? uno('select coalesce(max(pendiente), 0)::float8 p from v_cuentas_por_cobrar where venta_id = $1', [id]) : { p: 0 }]);
  const productos = catalogo.filter(p => p.activo).map(p => ({ id: p.id, codigo: p.codigo, descripcion: p.descripcion, serial: p.maneja_serial, hay: p.existencias, contado: !!p.contado_en, seriales: p.seriales ?? [], precio: p.precio_ref }));
  const numero = v.numero ? numeroVenta(v.numero) : v.numero_factura ?? '';
  return <>
    <Encabezado titulo="Cambio o devolución" sub={`Venta ${numero} del ${fecha(v.fecha)}${v.cliente ? ` · ${v.cliente}` : ''} · ${v.empresa}`}><Link className="btn-sec btn-link" href={`/ventas/${id}`}>← La venta</Link></Encabezado>
    {lineas.length === 0 ? <section className="caja"><Vacio>De esta venta ya no queda nada por devolver.</Vacio></section>
      : <FormDevolucion venta={id} lineas={lineas} productos={productos} hoy={hoy()} desde={v.fecha} {...m} cuentasPago={cuentasPago} puedePlata={paga} porCobrar={Math.max(0, cobrar.p)} />}
  </>;
}
