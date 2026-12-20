import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, num } from '@/lib/formato';
import { empresasConsignacion } from '@/lib/consignacion';
import { leerFiltros, REPORTES, totales } from '@/lib/consignacionReportes';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import Acciones from '@/components/ui/Acciones';
import FiltrosConsignacion from '@/components/ui/FiltrosConsignacion';

const celda = (tipo, v) => tipo === 'cop' ? cop(v) : tipo === 'num' ? num(v) : tipo === 'fecha' ? fecha(v)
  : tipo === 'pct' ? (v === null || v === undefined ? '—' : `${Math.round(v * 10) / 10} %`) : (v ?? '');
const derecha = t => ['cop', 'num', 'pct'].includes(t);

// Reportes gerenciales de consignación: con filtros, Excel e impresión.
export default async function ReportesConsignacion({ searchParams }) {
  const ctx = await contexto(searchParams);
  const ids = empresasConsignacion(ctx);
  if (!ids.length) redirect('/sin-permiso');
  const clave = REPORTES[ctx.sp.r] ? ctx.sp.r : 'mercancia';
  const rep = REPORTES[clave];
  const f = leerFiltros(ctx.sp, ids);
  const [tiendas, filas] = await Promise.all([
    sql('select id, codigo, nombre from consignatarios where empresa_id = any($1) order by nombre', [f.ids]),
    rep.filas(f),
  ]);
  const t = totales(rep, filas);
  const empresas = ctx.empresas.filter(e => ids.includes(e.id));
  const qs = new URLSearchParams(Object.entries({ desde: f.desde, hasta: f.hasta, e: f.empresa, c: f.c, estado: f.estado, q: f.q }).filter(([, v]) => v)).toString();
  return (
    <>
      <Encabezado titulo="Reportes de consignación" sub="Filtra, descarga a Excel o imprime / guarda como PDF." />
      <p className="no-imprimir"><Link href="/consignacion" className="btn-sec btn-link">← Volver</Link></p>
      <nav className="filtros no-imprimir">
        {Object.entries(REPORTES).map(([k, r], i) => <Link key={k} href={`/consignacion/reportes?r=${k}&${qs}`} className={k === clave ? 'activo' : ''}>{i + 1}. {r.titulo}</Link>)}
      </nav>
      <section className="caja">
        <h2>{rep.titulo}</h2>
        <p className="muted">{rep.descripcion}{rep.fechas ? ` Las fechas filtran por ${rep.fechas}.` : ''}</p>
        <FiltrosConsignacion f={f} ocultos={{ r: clave }} fechas={Boolean(rep.fechas)} empresas={empresas} tiendas={tiendas}
          estados={rep.estados} estadoInicial={rep.estadoInicial} buscar={rep.buscar} />
        <Acciones excel={`/api/exportar?tipo=consig_reporte&r=${clave}&${qs}`} />
        {filas.length === 0 ? <Vacio>No hay datos con estos filtros.</Vacio> : (
          <div className="tabla-cont"><table className="tabla">
            <thead><tr>{rep.columnas.map(([et, , tipo]) => <th key={et} className={derecha(tipo) ? 'n' : ''}>{et}</th>)}</tr></thead>
            <tbody>{filas.map((x, i) => (
              <tr key={i}>{rep.columnas.map(([et, k, tipo]) => (
                <td key={et} className={derecha(tipo) ? 'n' : ''}>
                  {tipo === 'doc' ? <Link href={x[`${k}_href`]}>{x[k]}</Link> : celda(tipo, x[k])}
                </td>))}</tr>))}</tbody>
            {Object.keys(t).length > 0 && (
              <tfoot><tr className="fila-total">{rep.columnas.map(([et, k, tipo], i) => (
                <td key={et} className={derecha(tipo) ? 'n' : ''}><b>{k in t ? celda(tipo, t[k]) : i === 0 ? `Total · ${filas.length} fila${filas.length === 1 ? '' : 's'}` : ''}</b></td>))}
              </tr></tfoot>)}
          </table></div>)}
      </section>
    </>
  );
}
