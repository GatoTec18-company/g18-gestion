import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { hoy } from '@/lib/fechas';
import { fecha } from '@/lib/formato';
import { ATRASADA, atiendeGarantias, ESTADOS, numeroGarantia, RESULTADOS } from '@/lib/garantias';
import { contexto } from '@/lib/sesion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';

const VISTAS = [['', 'En curso'], ['recibida', 'Por revisar'], ['proveedor', 'En el proveedor'], ['lista', 'Listas'], ['atrasada', 'Atrasadas'], ['entregada', 'Entregadas']];

export default async function Garantias({ searchParams }) {
  const ctx = await contexto(searchParams), ids = atiendeGarantias(ctx), h = hoy();
  if (!ids.length) redirect('/sin-permiso');
  const todas = await sql(`select g.*, t.nombre cliente, t.telefono, split_part(e.nombre, ' ', 1) empresa, ${ATRASADA('$2')} atrasada, $2::date - g.fecha dias
    from garantias g join empresas e on e.id = g.empresa_id left join terceros t on t.id = g.cliente_id where g.empresa_id = any($1) order by g.estado = 'entregada', case when g.estado = 'entregada' then g.movido_en end desc, g.prometida nulls last, g.fecha limit 500`, [ids, h]);
  const sirve = { '': g => g.estado !== 'entregada', atrasada: g => g.atrasada }, filtro = k => sirve[k] ?? (g => g.estado === k);
  const ver = VISTAS.some(([k]) => k === ctx.sp.ver) ? ctx.sp.ver : '', lista = todas.filter(filtro(ver));
  return <>
    <Encabezado titulo="Garantías" sub={`${ids.length > 1 ? 'Las dos empresas' : ctx.empresa.nombre} · lo que los clientes trajeron a revisar`}><Link className="btn btn-link" href="/garantias/nueva">Recibir garantía</Link></Encabezado>
    <section className="caja"><div className="filtros">{VISTAS.map(([k, t]) => <Link key={k} href={`/garantias${k && `?ver=${k}`}`} className={ver === k ? 'activo' : ''}>{t} ({todas.filter(filtro(k)).length})</Link>)}</div>
      {lista.length === 0 ? <Vacio>No hay garantías {ver ? 'así' : 'en curso'}.</Vacio> : <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>N°</th><th>Producto</th><th>Cliente</th><th>Recibida</th><th>Prometida</th><th>En qué va</th></tr></thead>
        <tbody>{lista.map(g => <tr key={g.id}><td className="nw" data-label="N°"><Link href={`/garantias/${g.id}`}>{numeroGarantia(g.numero)}</Link>{ids.length > 1 && <div className="muted">{g.empresa}</div>}</td>
          <td className="t-tit"><Link href={`/garantias/${g.id}`}>{g.producto}</Link><div className="muted">{g.falla.length > 80 ? `${g.falla.slice(0, 80)}…` : g.falla}</div></td><td data-label="Cliente">{g.cliente ?? '—'}{g.telefono && <div className="muted">{g.telefono}</div>}</td>
          <td className="nw" data-label="Recibida">{fecha(g.fecha)}{g.estado !== 'entregada' && <div className="muted">{g.dias === 0 ? 'hoy' : `hace ${g.dias} ${g.dias === 1 ? 'día' : 'días'}`}</div>}</td><td className="nw" data-label="Prometida">{fecha(g.prometida)}</td>
          <td className="t-mon"><span className={`chip ${ESTADOS[g.estado][1]}`}>{ESTADOS[g.estado][0]}</span>{g.atrasada && <> <span className="chip rojo">Atrasada</span></>}{g.estado === 'proveedor' && g.proveedor && <div className="muted">{g.proveedor}</div>}{g.resultado && <div className="muted">{RESULTADOS[g.resultado]}</div>}</td></tr>)}</tbody></table></div>}
      <p className="muted">Atrasada: se pasó la fecha prometida o lleva 15 días sin ningún cambio.</p></section>
  </>;
}
