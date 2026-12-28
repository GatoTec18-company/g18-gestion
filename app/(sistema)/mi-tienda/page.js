import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, num } from '@/lib/formato';
import { ESTADOS_DOC, lineasLibres, numeroDoc, tiendaDelEmpleado } from '@/lib/consignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';

// Lo que ve el empleado de una tienda en consignación: la mercancía con costo y precio, y sus propios reportes de venta y devoluciones.
// Nunca ve lo que la tienda debe, sus pagos ni liquidaciones (eso es de /mi-consignacion, solo para el dueño), ni nuestro costo.
export default async function MiTienda({ searchParams }) {
  const ctx = await contexto(searchParams);
  const t = await tiendaDelEmpleado(ctx.usuario.id);
  if (!t) return (<>
    <Encabezado titulo="Mi tienda" />
    <section className="caja"><p>Tu usuario no está ligado a ninguna tienda. Pídele al administrador que te lo habilite.</p></section>
  </>);
  const [lineas, reportes, devoluciones] = await Promise.all([
    lineasLibres(t.id),
    sql(`select v.id, v.numero, v.fecha, v.estado, v.motivo_rechazo, sum(l.cantidad)::int unidades, sum(l.cantidad * l.precio_venta - l.descuento + l.impuesto) total
         from consig_ventas v join consig_venta_lineas l on l.venta_id = v.id
         where v.consignatario_id = $1 and v.reportado_por = $2 group by v.id order by v.fecha desc, v.numero desc limit 100`, [t.id, ctx.usuario.id]),
    sql(`select d.id, d.numero, d.fecha, d.estado, d.motivo, d.motivo_anulacion, sum(l.cantidad)::int unidades
         from consig_devoluciones d join consig_devolucion_lineas l on l.devolucion_id = d.id
         where d.consignatario_id = $1 and d.registrado_por = $2 group by d.id order by d.fecha desc, d.numero desc limit 100`, [t.id, ctx.usuario.id]),
  ]);
  const libres = lineas.reduce((s, l) => s + l.libre, 0);
  const pendientes = reportes.filter(r => r.estado === 'reportado').length;
  const costo = t.modelo === 'comision' ? 'Precio base' : 'Costo para la tienda';
  return (
    <>
      <Encabezado titulo="Mi tienda" sub={`${t.nombre} · productos para vender`} />
      <section className="kpis">
        <div className="kpi"><div className="et">Para vender</div><div className="va">{num(libres)} und.</div></div>
        <div className="kpi"><div className="et">Tus reportes por aprobar</div><div className="va">{pendientes}</div></div>
      </section>

      <section className="caja">
        <h2>Productos</h2>
        {libres > 0 && <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link prefetch={false} className="btn btn-link" href="/mi-tienda/vender"><Icono n="recibo" /> Reportar una venta</Link>
          <Link prefetch={false} className="btn-sec btn-link" href="/mi-tienda/devolver"><Icono n="volver" /> Devolver mercancía</Link></p>}
        {lineas.length === 0 ? <Vacio>La tienda no tiene mercancía disponible.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Producto</th><th className="n">Disponibles</th><th className="n">{costo}</th><th className="n">Precio de venta sugerido</th><th>Seriales</th></tr></thead>
            <tbody>{lineas.map(l => (
              <tr key={l.linea_id}><td className="t-tit">{l.descripcion}<div className="muted">{[l.codigo, l.referencia].filter(Boolean).join(' · ')}</div></td>
                <td className="n" data-label="Disponibles"><b>{l.libre}</b>{l.libre < l.disponible && <span className="muted"> de {l.disponible}</span>}</td>
                <td className="n" data-label={costo}>{cop(l.precio_pactado)}</td>
                <td className="n" data-label="Venta sugerida">{l.precio_sugerido ? cop(l.precio_sugerido) : '—'}</td>
                <td className="muted">{l.seriales_libres?.join(', ') ?? ''}</td></tr>))}</tbody>
          </table></div>)}
        {libres < lineas.reduce((s, l) => s + l.disponible, 0) && <p className="muted">Las que ya se reportaron vendidas o en devolución no se pueden volver a vender mientras se revisan.</p>}
      </section>

      <section className="caja">
        <h2>Tus ventas reportadas</h2>
        {reportes.length === 0 ? <Vacio>Todavía no has reportado ventas.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>N°</th><th>Fecha</th><th className="n">Unidades</th><th className="n">Vendido</th><th>Estado</th></tr></thead>
            <tbody>{reportes.map(r => (
              <tr key={r.id}><td className="t-tit"><Link prefetch={false} href={`/consignacion/doc/rv/${r.id}`}>{numeroDoc('RV', r.numero)}</Link></td><td data-label="Fecha">{fecha(r.fecha)}</td>
                <td className="n" data-label="Unidades">{r.unidades}</td><td className="n t-mon">{cop(r.total)}</td>
                <td><span className={`chip ${ESTADOS_DOC.rv[r.estado][1]}`}>{ESTADOS_DOC.rv[r.estado][0]}</span>{r.estado === 'rechazado' && <div className="muted">{r.motivo_rechazo}</div>}</td></tr>))}</tbody>
          </table></div>)}
      </section>

      {devoluciones.length > 0 && <section className="caja">
        <h2>Tus devoluciones</h2>
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>N°</th><th>Fecha</th><th className="n">Unidades</th><th>Motivo</th><th>Estado</th></tr></thead>
          <tbody>{devoluciones.map(d => (
            <tr key={d.id}><td className="t-tit"><Link prefetch={false} href={`/consignacion/doc/dev/${d.id}`}>{numeroDoc('DEV', d.numero)}</Link></td><td data-label="Fecha">{fecha(d.fecha)}</td>
              <td className="n" data-label="Unidades">{d.unidades}</td><td className="muted">{d.motivo}</td>
              <td><span className={`chip ${ESTADOS_DOC.dev[d.estado][1]}`}>{ESTADOS_DOC.dev[d.estado][0]}</span>{d.estado === 'anulada' && <div className="muted">{d.motivo_anulacion}</div>}</td></tr>))}</tbody>
        </table></div>
      </section>}
    </>
  );
}
