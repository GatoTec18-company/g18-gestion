import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { cartera, empresasConsignacion, estadoCuenta } from '@/lib/consignacion';
import Acciones from '@/components/ui/Acciones';

// Estado de cuenta de un consignatario: liquidaciones (cargos) y pagos verificados (abonos) con saldo corrido.
export default async function EstadoCuenta({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const c = await uno(`select c.*, tr.documento nit_c, em.nombre empresa, em.nit from consignatarios c left join terceros tr on tr.id = c.tercero_id
    join empresas em on em.id = c.empresa_id where c.id = $1`, [id]);
  const deLaEmpresa = c && empresasConsignacion(ctx).includes(c.empresa_id);
  if (!c || !(deLaEmpresa || c.usuario_id === ctx.usuario.id)) notFound();
  const [movs, [k], pendientes] = await Promise.all([
    estadoCuenta(c.id), cartera([c.empresa_id], c.id),
    sql(`select id, numero, fecha, monto from consig_recaudos where consignatario_id = $1 and estado = 'reportado' order by fecha`, [c.id]),
  ]);
  const h = hoy();
  return (
    <>
      <div className="no-imprimir" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <Link href={deLaEmpresa ? '/consignacion?tab=cartera' : '/mi-consignacion'} className="btn-sec btn-link">← Volver</Link>
        <Acciones />
      </div>
      <article className="recibo documento">
        <header>
          <div><b className="recibo-emp">{c.empresa}</b>{c.nit && <div className="muted">NIT {c.nit}</div>}</div>
          <div className="recibo-num"><span className="muted">Estado de cuenta · consignación</span><b>{c.nombre}</b><span>{c.codigo}{c.nit_c ? ` · NIT ${c.nit_c}` : ''}</span><span>Corte: {fecha(h)}</span></div>
        </header>
        <table className="totales"><tbody>
          <tr><td>Saldo de liquidaciones</td><td className="n"><b>{cop(k.saldo)}</b></td></tr>
          {k.vencido > 0 && <tr><td>De eso, vencido</td><td className="n neg">{cop(k.vencido)}</td></tr>}
          {k.a_favor > 0 && <tr><td>Saldo a favor de la tienda</td><td className="n">{cop(k.a_favor)}</td></tr>}
          {k.por_verificar > 0 && <tr><td>Pagos reportados por verificar</td><td className="n">{cop(k.por_verificar)}</td></tr>}
          {k.und_por_liquidar > 0 && <tr><td>Ventas aprobadas aún sin liquidar ({k.und_por_liquidar} und., a precio pactado)</td><td className="n">{cop(k.por_liquidar)}</td></tr>}
        </tbody></table>
        {movs.length === 0 ? <p className="muted">Todavía no hay liquidaciones ni pagos.</p> : (
          <table>
            <thead><tr><th>Fecha</th><th>Documento</th><th>Detalle</th><th>Vence</th><th className="n">Cargo</th><th className="n">Abono</th><th className="n">Saldo</th></tr></thead>
            <tbody>{movs.map(m => (
              <tr key={m.tipo + m.id}><td>{fecha(m.fecha)}</td><td><Link href={`/consignacion/doc/${m.tipo}/${m.id}`}>{m.doc}</Link></td><td>{m.detalle}</td>
                <td>{m.vence ? fecha(m.vence) : ''}</td><td className="n">{Number(m.cargo) ? cop(m.cargo) : ''}</td><td className="n">{Number(m.abono) ? cop(m.abono) : ''}</td>
                <td className="n">{cop(m.saldo)}</td></tr>))}</tbody>
          </table>)}
        {pendientes.length > 0 && <p className="muted">Por verificar: {pendientes.map(p => `${fecha(p.fecha)} ${cop(p.monto)}`).join(' · ')}</p>}
      </article>
    </>
  );
}
