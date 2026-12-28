import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { cop, nombreMes } from '@/lib/formato';
import { requerir } from '@/lib/sesion';
import { CONTADO } from '@/lib/ventasProductos';
import { Encabezado, SelectorMes, Vacio } from '@/components/ui/Comunes';

// Cuánto vendió cada persona en el mes. Lo devuelto se le resta a quien hizo la venta, el mes en que lo devuelven.
export default async function Vendedores({ searchParams }) {
  const ctx = await requerir(searchParams, 'ventas_ver_todas'), ids = ctx.empresasCon('ventas_ver_todas');
  if (!ids.length) redirect('/sin-permiso');
  const costos = ids.every(e => ctx.empresasCon('inventario_costos').includes(e)), varias = ids.length > 1;
  const filas = (await sql(`with v as (
      select upper(coalesce(em.nombre, '')) quien, 1 ventas, v.total::float8 vendido, ${CONTADO} contado, 0::float8 devuelto, x.con::float8 con, x.costo::float8 costo
        from ventas v left join empleados em on em.id = v.vendedor_id
        left join lateral (select sum(l.cantidad * l.precio) filter (where l.costo_total > 0) con, sum(l.costo_total) filter (where l.costo_total > 0) costo from inv_documentos d join inv_venta_lineas l on l.documento_id = d.id where d.venta_id = v.id and d.anulado_en is null) x on true
        where v.empresa_id = any($1) and v.revision <> 'rechazada' and date_trunc('month', v.fecha) = $2::date
      union all
      select upper(coalesce(em.nombre, '')), 0, 0, 0, r.total::float8, -x.con::float8, -x.costo::float8
        from venta_devoluciones r join ventas v on v.id = r.venta_id left join empleados em on em.id = v.vendedor_id
        left join lateral (select sum(l.valor) filter (where l.costo_total > 0) con, coalesce(sum(l.costo_total) filter (where l.bueno), 0) costo from venta_devolucion_lineas l where l.devolucion_id = r.id) x on true
        where r.empresa_id = any($1) and r.anulada_en is null and date_trunc('month', r.fecha) = $2::date)
    select quien, sum(ventas)::int ventas, sum(vendido) vendido, sum(contado) contado, sum(devuelto) devuelto, sum(vendido) - sum(devuelto) neto, coalesce(sum(con), 0) con, coalesce(sum(costo), 0) costo from v group by 1 order by neto desc`, [ids, ctx.mesInicio]));
  const total = filas.reduce((s, f) => s + Number(f.neto), 0), mayor = Math.max(1, ...filas.map(f => Number(f.neto))), sin = filas.find(f => !f.quien);
  return <>
    <Encabezado titulo="Ventas por vendedor" sub={`${varias ? 'Las dos empresas' : ctx.empresa.nombre} · ${nombreMes(ctx.mes)}`}><SelectorMes mes={ctx.mes} ruta="/ventas/vendedores" /></Encabezado>
    <section className="caja">
      {filas.length === 0 ? <Vacio>No hay ventas registradas en este mes.</Vacio> : <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Vendedor</th><th className="n">Ventas</th><th className="n">Vendido</th><th className="n">Devuelto</th><th className="n">Neto</th><th className="n">Por venta</th>{costos && <th className="n">Ganancia conocida</th>}</tr></thead>
        <tbody>{filas.map(f => <tr key={f.quien}><td className="t-tit"><b>{f.quien || 'Sin vendedor'}</b><div className="barra-vend"><div style={{ width: `${Math.max(0, f.neto) / mayor * 100}%` }} /></div></td><td className="n" data-label="Ventas">{f.ventas}</td><td className="n" data-label="Vendido">{cop(f.vendido)}</td><td className="n" data-label="Devuelto">{f.devuelto > 0 ? <span className="neg">{cop(f.devuelto)}</span> : '—'}</td>
          <td className="n t-mon"><b>{cop(f.neto)}</b></td><td className="n" data-label="Por venta">{f.ventas ? cop(f.vendido / f.ventas) : '—'}</td>{costos && <td className="n" data-label="Ganancia conocida">{f.con > 0 ? <>{cop(f.con - f.costo)}{f.con < f.neto - 1 && <div className="muted">de {cop(f.con)} con costo</div>}</> : <span className="muted">Falta el costo</span>}</td>}</tr>)}</tbody>
        <tfoot><tr><td>Total</td><td className="n">{filas.reduce((s, f) => s + f.ventas, 0)}</td><td className="n">{cop(filas.reduce((s, f) => s + Number(f.vendido), 0))}</td><td className="n">{cop(filas.reduce((s, f) => s + Number(f.devuelto), 0))}</td><td className="n"><b>{cop(total)}</b></td><td />{costos && <td />}</tr></tfoot></table></div>}
      <p className="muted">Cuenta las ventas registradas una por una; no incluye pedidos bajo encargo ni lo que solo está en el total del día del Libro diario.{sin?.ventas > 0 && ' En «Sin vendedor» quedan las ventas en las que nadie eligió quién vendió.'}</p>
    </section>
  </>;
}
