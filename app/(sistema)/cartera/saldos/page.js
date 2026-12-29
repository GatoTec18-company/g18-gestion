import Link from 'next/link';
import Acciones from '@/components/ui/Acciones';
import IrA from '@/components/ui/IrA';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import { requerir } from '@/lib/sesion';
import { cop, fecha } from '@/lib/formato';
import { debemos, nosDeben, resumir } from '@/lib/saldos';

const dias = n => `${n} ${n === 1 ? 'día' : 'días'}`;

// Lo que nos deben y lo que debemos, con lo más atrasado primero
export default async function Saldos({ searchParams }) {
  const ctx = await requerir(searchParams, 'cartera');
  const corto = Object.fromEntries(ctx.empresas.map(e => [e.id, e.nombre.split(' ')[0]]));
  const [aFavor, deudas] = await Promise.all([nosDeben(ctx), debemos(ctx)]);
  const veDeudas = ['proveedores', 'creditos', 'gastos_fijos'].some(k => ctx.empresasCon(k).length);
  const a = resumir(aFavor.cartera), d = resumir(deudas.lista), sinCompra = deudas.sinCompra.reduce((s, p) => s + p.monto, 0);

  const Lista = ({ filas, vacio }) => filas.length === 0 ? <Vacio>{vacio}</Vacio> : (
    <div className="tabla-cont"><table className="tarjetas">
      <thead><tr><th>Quién</th><th>Empresa</th><th>Fecha de pago</th><th>Atraso</th><th className="n">Valor</th></tr></thead>
      <tbody>{filas.map((x, i) => (
        <tr key={i}>
          <td className="t-tit"><IrA empresa={x.empresa_id ?? ctx.empresa.id} activa={ctx.empresa.id} href={x.href}>{x.quien}</IrA><div className="muted">{x.detalle}</div></td>
          <td data-label="Empresa">{x.empresa_id ? corto[x.empresa_id] : 'Compartido'}</td>
          <td data-label="Fecha">{x.vence ? fecha(x.vence) : <span className="muted">sin fecha</span>}</td>
          <td data-label="Atraso">{x.dias > 0 ? <span className={`chip ${x.dias > 30 ? 'rojo' : 'ambar'}`}>{dias(x.dias)}</span> : <span className="muted">{x.vence ? 'a tiempo' : '—'}</span>}</td>
          <td className="n t-mon">{cop(x.monto)}</td></tr>))}</tbody>
      <tfoot><tr><td className="t-tit">Total</td><td /><td /><td /><td className="n t-mon">{cop(filas.reduce((s, x) => s + x.monto, 0))}</td></tr></tfoot>
    </table></div>);
  const Partes = ({ r }) => <div className="filtros-resumen muted">{r.partes.filter(([, v]) => v > 0).map(([t, v]) => `${t}: ${cop(v)}`).join(' · ')}</div>;

  return (
    <>
      <Encabezado titulo="Me deben y debo" sub={`${ctx.empresas.length > 1 ? 'Las dos empresas' : ctx.empresa.nombre} · primero lo más atrasado`}>
        <Acciones excel="/api/exportar?tipo=saldos" />
      </Encabezado>
      <section className="kpis">
        <div className="kpi"><div className="et">Me deben</div><div className="va">{cop(a.total)}</div><div className="de">por ventas, pedidos y tiendas</div></div>
        <div className="kpi"><div className="et">Me deben, atrasado</div><div className={`va ${a.atrasado ? 'neg' : ''}`}>{cop(a.atrasado)}</div><div className="de">{a.nAtrasado ? `la más vieja, ${dias(aFavor.cartera[0].dias)}` : 'Nada atrasado'}</div></div>
        {veDeudas && <div className="kpi"><div className="et">Debo pagar</div><div className="va">{cop(d.total)}</div><div className="de">{sinCompra ? 'lo que está anotado' : 'proveedores, cuotas y gastos fijos'}</div></div>}
        {veDeudas && <div className="kpi"><div className="et">Debo, atrasado</div><div className={`va ${d.atrasado ? 'neg' : ''}`}>{cop(d.atrasado)}</div><div className="de">{d.nAtrasado ? `${d.nAtrasado} ${d.nAtrasado === 1 ? 'pago' : 'pagos'}` : 'Nada atrasado'}</div></div>}
      </section>
      <section className="caja"><h2>Me deben</h2><Partes r={a} /><Lista filas={aFavor.cartera} vacio="Nadie debe nada por ventas." /></section>
      {aFavor.prestamos.length > 0 && <section className="caja"><h2>Préstamos por cobrar <small>a empleados y otras personas; no son ventas</small></h2><Lista filas={aFavor.prestamos} /></section>}
      {veDeudas && (
        <section className="caja"><h2>Debo pagar <small>proveedores, cuotas de este mes y gastos fijos de este mes</small></h2>
          {deudas.sinCompra.length > 0 && <div className="aviso" style={{ background: 'var(--campo)', margin: '0 0 12px' }}><b>Aquí puede faltar lo que les debes a los proveedores.</b> Hay {cop(sinCompra)} en pagos a {[...new Set(deudas.sinCompra.map(p => p.nombre))].join(', ')} sin la compra anotada.
            Mientras falten esas compras, la app no puede saber cuánto les debes. <Link href="/proveedores/al-dia">Poner al día</Link></div>}
          <Partes r={d} /><Lista filas={deudas.lista} vacio="No hay pagos pendientes anotados." />
          {deudas.creditos > 0 && <p className="muted">De los créditos solo sale la cuota de este mes. En total se deben {cop(deudas.creditos)}: míralo en <Link href="/creditos">Créditos y bancos</Link>.</p>}
        </section>)}
    </>
  );
}
