import Link from 'next/link';
import { notFound } from 'next/navigation';
import { conteosCuenta, cuentasCaja, movimientosCuenta } from '@/lib/caja';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha, fechaHora, nombreMes, num } from '@/lib/formato';
import { contexto } from '@/lib/sesion';
import IrA from '@/components/ui/IrA';
import { Encabezado, SelectorMes, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { ajustarConteo, quitarAjuste } from '@/servidor/caja';

const CLASE = { traslado: 'Entre cuentas', prestamo: 'Préstamo', ajuste: 'Ajuste', saldo_inicial: 'Saldo inicial' };

// Una cuenta: sus movimientos del mes con lo que iba quedando, y sus conteos
export default async function Cuenta({ params, searchParams }) {
  const ctx = await contexto(searchParams), { id } = await params, hoy = hoyCol();
  const c = (await cuentasCaja(ctx.empresasCon('libro'), hoy)).cuentas.find(x => x.id === id);
  if (!c) notFound();
  const [{ filas, venia }, conteos] = await Promise.all([movimientosCuenta(id, ctx.mesInicio), conteosCuenta(id)]);
  const entra = filas.filter(m => m.tipo === 'ingreso').reduce((s, m) => s + m.monto, 0), sale = filas.filter(m => m.tipo === 'egreso').reduce((s, m) => s + m.monto, 0);
  const ult = conteos.find(k => !k.del_cierre), abierto = ult && conteos[0].id === ult.id && Math.abs(ult.diferencia) >= 1 && !ult.ajuste_id, ajusta = ctx.empresasCon('cierre').includes(c.empresa_id);
  const dif = d => Math.abs(d) < 1 ? <span className="pos">Cuadró</span> : <span className="neg">{d > 0 ? 'Sobraron' : 'Faltaron'} {cop(Math.abs(d))}</span>;
  return <>
    <Encabezado titulo={c.nombre} sub={`${c.empresa} · ${nombreMes(ctx.mes)}`}><SelectorMes mes={ctx.mes} ruta={`/caja/${id}`} /><Link className="btn-sec btn-link" href="/caja">← Caja y bancos</Link></Encabezado>
    {ctx.sp.contado && ult && Math.abs(ult.diferencia) < 1 && <p className="aviso ok">Conteo guardado: cuadró con el libro.</p>}
    {abierto && <section className="caja"><h2>{ult.diferencia > 0 ? 'Sobran' : 'Faltan'} {cop(Math.abs(ult.diferencia))} <small>según el conteo del {fechaHora(ult.creado_en)}</small></h2>
      <p>Contaste {cop(ult.contado)} y el libro decía {cop(ult.libro)}. Revisa primero si falta anotar {ult.diferencia > 0 ? 'una venta, un abono o plata que pasaron a esta cuenta' : 'un pago, un gasto o plata que sacaron'}. Si lo encuentras, anótalo y vuelve a contar.</p>
      {ajusta && <details className="mini-det"><summary>No aparece: ajustar el libro a lo contado</summary>
        <FormAccion action={ajustarConteo} boton="Ajustar" confirmar={`¿Dejar ${c.nombre} en ${cop(ult.contado)}? Queda un ajuste de ${cop(Math.abs(ult.diferencia))} en el Libro diario.`}><input type="hidden" name="id" value={ult.id} /><label className="ancho">¿A qué se debe?<input name="motivo" required maxLength={200} /></label></FormAccion></details>}
    </section>}
    <section className="kpis">
      <div className="kpi"><div className="et">Hay hoy</div><div className={`va ${c.saldo < 0 ? 'neg' : ''}`}>{cop(c.saldo)}</div><div className="de">{c.sinConfirmar > 0 ? <>Más {cop(c.sinConfirmar)} <IrA empresa={c.empresa_id} activa={ctx.empresa.id} href="/ventas/cierre">sin confirmar</IrA></> : 'Según el Libro diario'}</div></div>
      <div className="kpi"><div className="et">Entró</div><div className="va pos">{cop(entra)}</div><div className="de">Venía con {cop(venia)}</div></div>
      <div className="kpi"><div className="et">Salió</div><div className="va">{cop(sale)}</div><div className="de">Quedó en {cop(venia + entra - sale)}</div></div>
    </section>
    <p><Link className="btn btn-link" href={`/caja/contar?cuenta=${id}`}>{c.efectivo ? 'Contar' : 'Comparar con el banco'}</Link> {c.activa && <Link className="btn-sec btn-link" href={`/caja/pasar?de=${id}`}>Pasar plata a otra cuenta</Link>}</p>
    <section className="caja"><h2>Movimientos</h2>
      {filas.length === 0 ? <Vacio>Sin movimientos en este mes.</Vacio> : <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Fecha</th><th>Qué fue</th><th className="n">Entró</th><th className="n">Salió</th><th className="n">Quedó</th></tr></thead>
        <tbody>{filas.map(m => <tr key={m.id}><td className="nw" data-label="Fecha">{fecha(m.fecha)}</td><td className="t-tit"><IrA empresa={c.empresa_id} activa={ctx.empresa.id} className="link-editar" href={`/libro/movimiento/${m.id}`}>{m.concepto}</IrA><div className="muted">{[CLASE[m.clase], m.categoria, m.tercero].filter(Boolean).join(' · ')}</div></td>
          <td className={`n pos ${m.tipo === 'ingreso' ? 't-mon' : 't-no'}`}>{m.tipo === 'ingreso' && `+${cop(m.monto)}`}</td><td className={`n ${m.tipo === 'egreso' ? 't-mon' : 't-no'}`}>{m.tipo === 'egreso' && `−${cop(m.monto)}`}</td><td className="n" data-label="Quedó"><span className={m.queda < 0 ? 'neg' : 'muted'}>{cop(m.queda)}</span></td></tr>)}</tbody></table></div>}</section>
    <section className="caja"><h2>Conteos</h2>
      {conteos.length === 0 ? <Vacio>Todavía no se ha contado.</Vacio> : <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Cuándo</th><th>Resultado</th><th className="n">Según el libro</th><th className="n">Contado</th><th>Quién</th><th /></tr></thead>
        <tbody>{conteos.map(k => <tr key={k.id}><td className="nw" data-label="Cuándo">{k.del_cierre ? fecha(k.fecha) : fechaHora(k.creado_en)}{k.del_cierre && <div className="muted">Cierre de mes</div>}</td><td className="t-tit">{dif(k.diferencia)}{k.ajuste_id && <> <span className="chip gris">Ajustado</span></>}{k.nota && !k.del_cierre && <div className="muted">{k.nota}</div>}
            {k.billetes && <div className="muted">{Object.entries(k.billetes).filter(([b]) => b !== 'monedas').sort(([a], [b]) => b - a).map(([b, n]) => `${num(n)} de ${cop(b)}`).concat(k.billetes.monedas ? [`${cop(k.billetes.monedas)} en monedas`] : []).join(' · ')}</div>}</td>
          <td className="n" data-label="Según el libro">{cop(k.libro)}</td><td className="n t-mon">{cop(k.contado)}</td><td data-label="Contó">{k.quien ?? '—'}</td>
          <td className="t-linea">{k.ajuste_id && ajusta && <FormAccion action={quitarAjuste} boton="Quitar ajuste" className="mini" confirmar={`¿Quitar el ajuste de ${cop(Math.abs(k.diferencia))}? El saldo vuelve a lo que decía el libro.`}><input type="hidden" name="id" value={k.id} /></FormAccion>}</td></tr>)}</tbody></table></div>}</section>
  </>;
}
