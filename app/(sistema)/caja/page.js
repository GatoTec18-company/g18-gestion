import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cuentasCaja, TIPO_CUENTA, trasladosDe } from '@/lib/caja';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { contexto } from '@/lib/sesion';
import IrA from '@/components/ui/IrA';
import { Encabezado } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { anularTraslado } from '@/servidor/caja';

// Lo que hay en cada cuenta de las dos empresas, según el Libro diario
export default async function Caja({ searchParams }) {
  const ctx = await contexto(searchParams), ids = ctx.empresasCon('libro'), hoy = hoyCol();
  if (!ids.length) redirect('/sin-permiso');
  const [{ cuentas, atrasados }, traslados] = await Promise.all([cuentasCaja(ids, hoy), trasladosDe(ids)]);
  const suma = f => cuentas.filter(f).reduce((s, c) => s + c.saldo, 0), empresas = [...new Map(cuentas.map(c => [c.empresa_id, c.empresa]))], varias = ids.length > 1;
  const conteo = c => !c.conteo ? <span className="muted">Nunca se ha contado</span> : c.del_cierre ? <span className="muted">Se contó en el cierre de mes del {fecha(c.contado_en)}</span> : <>
    <span className="muted">Contada {c.dias === 0 ? 'hoy' : c.dias === 1 ? 'ayer' : `hace ${c.dias} días`}: </span>{Math.abs(c.diferencia) < 1 ? <span className="pos">cuadró</span> : c.ajuste ? <span className="muted">se ajustó</span> : <span className="neg">{c.diferencia > 0 ? 'sobraban' : 'faltaban'} {cop(Math.abs(c.diferencia))}</span>}</>;
  return <>
    <Encabezado titulo="Caja y bancos" sub={`${varias ? 'Las dos empresas' : ctx.empresa.nombre} · lo que hay según el Libro diario`}><Link className="btn btn-link" href="/caja/pasar">Pasar plata entre cuentas</Link></Encabezado>
    <section className="kpis">
      <div className="kpi"><div className="et">Hay en total</div><div className={`va ${suma(() => true) < 0 ? 'neg' : ''}`}>{cop(suma(() => true))}</div><div className="de">Efectivo y bancos</div></div>
      <div className="kpi"><div className="et">En efectivo</div><div className="va">{cop(suma(c => c.efectivo))}</div></div>
      <div className="kpi"><div className="et">En bancos y billeteras</div><div className="va">{cop(suma(c => !c.efectivo))}</div></div>
    </section>
    {empresas.map(([e, nombre]) => <section className="caja" key={e}><h2>{nombre} <small>{cop(suma(c => c.empresa_id === e))}</small></h2>
      {atrasados[e]?.length > 0 && <p className="muted">Faltan ventas de contado de otros días en el Libro diario ({cop(atrasados[e].reduce((s, x) => s + x.falta, 0))}): <IrA empresa={e} activa={ctx.empresa.id} href={`/ventas/cierre?dia=${atrasados[e][0].fecha}`}>confírmalas</IrA> para que el saldo sea real.</p>}
      <div className="cuentas-caja">{cuentas.filter(c => c.empresa_id === e).map(c => <article key={c.id} className="cuenta-caja">
        <header><Link href={`/caja/${c.id}`}>{c.nombre}</Link>{(c.nombre !== TIPO_CUENTA[c.tipo] || !c.activa) && <span className="chip gris">{c.activa ? TIPO_CUENTA[c.tipo] : 'Desactivada'}</span>}</header>
        <b className={`saldo ${c.saldo < 0 ? 'neg' : ''}`}>{cop(c.saldo)}</b>
        <p>Este mes: entró {cop(c.entro)} · salió {cop(c.salio)}</p>
        {c.sinConfirmar > 0 && <p className="ambar">Más {cop(c.sinConfirmar)} de hoy <IrA empresa={e} activa={ctx.empresa.id} href="/ventas/cierre">sin confirmar</IrA></p>}
        <p>{conteo(c)}</p>
        <footer><Link className="btn-sec btn-link" href={`/caja/contar?cuenta=${c.id}`}>{c.efectivo ? 'Contar' : 'Comparar con el banco'}</Link><Link className="btn-sec btn-link" href={`/caja/${c.id}`}>Movimientos</Link></footer>
      </article>)}</div></section>)}
    {traslados.length > 0 && <section className="caja"><h2>Plata pasada entre cuentas</h2><div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Fecha</th><th>De dónde a dónde</th><th className="n">Monto</th><th /></tr></thead>
      <tbody>{traslados.map(t => <tr key={t.id}><td className="nw" data-label="Fecha">{fecha(t.fecha)}</td><td className="t-tit">{t.concepto}{varias && <span className="muted"> · {t.empresa}</span>}</td><td className="n t-mon">{cop(t.monto)}</td>
        <td className="t-linea">{!t.cerrado && <FormAccion action={anularTraslado} boton="Anular" className="mini" confirmar={`¿Anular ${cop(t.monto)} de ${t.de} a ${t.a}? La plata vuelve a ${t.de}.`}><input type="hidden" name="id" value={t.id} /></FormAccion>}</td></tr>)}</tbody></table></div></section>}
    <p className="muted">Los saldos salen del Libro diario: si falta anotar algo, aquí también falta. {ctx.puede('configuracion') && <>¿Usas otra cuenta, como Nequi? Actívala en <Link href="/configuracion/cuentas">Configuración</Link>.</>}</p>
  </>;
}
