import Link from 'next/link';
import FormAccion from '@/components/formularios/FormAccion';
import { gastosPorCategoria } from '@/lib/gastos';
import { guardarTopes } from '@/servidor/configuracion';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha, nombreMes } from '@/lib/formato';
import { Chip, Encabezado, SelectorMes, Vacio } from '@/components/ui/Comunes';

// Los totales por categoría incluyen la nómina y lo demás del Libro: los ve quien ya puede ver el Libro o los reportes
const veTopes = ctx => ctx.puede('libro') || ctx.puede('reportes');
const Pestanas = ({ ctx, topes }) => veTopes(ctx) && (
  <div className="filtros no-imprimir"><Link href={`/gastos-fijos?mes=${ctx.mes}`} className={topes ? '' : 'activo'}>Gastos fijos</Link>
    <Link href={`/gastos-fijos?tab=topes&mes=${ctx.mes}`} className={topes ? 'activo' : ''}>Topes por categoría</Link></div>);
const mil = v => new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(v);

async function Topes({ ctx }) {
  const { empresa, mes, mesInicio } = ctx;
  const filas = await gastosPorCategoria([empresa.id], mesInicio);
  const con = filas.filter(f => f.tope), visibles = filas.filter(f => f.tope || f.gastado || f.antes).sort((a, b) => (b.parte ?? -1) - (a.parte ?? -1) || b.gastado - a.gastado);
  const total = l => l.reduce((s, f) => s + f.gastado, 0), pasados = con.filter(f => f.estado === 'pasado'), cerca = con.filter(f => f.estado === 'cerca');
  return (
    <>
      <Encabezado titulo="Gastos" sub={`${empresa.nombre} · ${nombreMes(mes)} · lo gastado en cada categoría frente a su tope`}>
        <SelectorMes mes={mes} ruta="/gastos-fijos" extra="&tab=topes" />
      </Encabezado>
      <Pestanas ctx={ctx} topes />
      <section className="kpis">
        <div className="kpi"><div className="et">Salió en el mes</div><div className="va">{cop(total(filas))}</div><div className="de">Todos los egresos del Libro diario</div></div>
        <div className="kpi"><div className="et">En categorías con tope</div><div className="va">{cop(total(con))}</div><div className="de">{con.length ? `de ${cop(con.reduce((s, f) => s + f.tope, 0))}` : 'Todavía no hay topes'}</div></div>
        <div className="kpi"><div className="et">Pasaron el tope</div><div className={`va ${pasados.length ? 'neg' : ''}`}>{pasados.length}</div><div className="de">{cerca.length ? `${cerca.length} más ${cerca.length === 1 ? 'va' : 'van'} cerca` : 'Ninguna otra va cerca'}</div></div>
      </section>
      <section className="caja">
        <h2>Por categoría</h2>
        {visibles.length === 0 ? <Vacio>No hay gastos en este mes ni en el anterior.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Categoría</th><th className="n">Gastado</th><th className="n">Tope</th><th className="n">Queda</th><th className="n">Mes anterior</th></tr></thead>
            <tbody>{visibles.map(f => (
              <tr key={f.id ?? 'sin'}>
                <td className="t-tit"><b>{f.nombre}</b>{f.tope && <div className={`barra-tope ${f.estado}`} role="img" aria-label={`${Math.round(f.parte * 100)} % del tope`}><div style={{ width: `${Math.min(100, f.parte * 100)}%` }} /></div>}
                  {f.tope && <div className={f.estado === 'pasado' ? 'neg' : 'muted'} style={{ fontSize: 12 }}>{Math.round(f.parte * 100)} % del tope{f.estado === 'pasado' ? ': se pasó' : f.estado === 'cerca' ? ': va cerca' : ''}</div>}</td>
                <td className="n t-mon">{cop(f.gastado)}</td><td className="n" data-label="Tope">{f.tope ? cop(f.tope) : <span className="muted">sin tope</span>}</td>
                <td className={`n ${f.tope && f.gastado > f.tope ? 'neg' : ''}`} data-label="Queda">{f.tope ? f.gastado > f.tope ? `${cop(f.gastado - f.tope)} de más` : cop(f.tope - f.gastado) : '—'}</td>
                <td className="n" data-label="Mes anterior">{cop(f.antes)}</td></tr>))}
            </tbody>
          </table></div>)}
        <p className="muted">Te avisamos cuando una categoría llega al 80 % de su tope y cuando lo pasa. El tope no impide registrar un gasto.</p>
        {ctx.puede('configuracion') && (
          <details className="mini-det" open={!con.length}><summary>{con.length ? 'Cambiar los topes' : 'Poner topes'}</summary>
            <FormAccion action={guardarTopes} boton="Guardar topes" limpiar={false}>
              <input type="hidden" name="_empresa" value={empresa.id} />
              {filas.filter(f => f.id).sort((a, b) => a.nombre.localeCompare(b.nombre)).map(f => (
                <label key={f.id}>{f.nombre}<input name={`tope_${f.id}`} defaultValue={f.tope ? mil(f.tope) : ''} inputMode="numeric" placeholder="Sin tope" /></label>))}
            </FormAccion>
            <p className="muted">El tope es por mes y solo para {empresa.nombre}. Deja vacías las categorías que no quieras controlar.</p>
          </details>)}
      </section>
    </>
  );
}

export default async function GastosFijos({ searchParams }) {
  const ctx = await requerir(searchParams, 'gastos_fijos');
  if (ctx.sp.tab === 'topes' && veTopes(ctx)) return <Topes ctx={ctx} />;
  const { empresa, mes, mesInicio } = ctx;
  const [filas, porEmpresa, info] = await Promise.all([
    sql(`select * from gastos_fijos_mes($1, $2) order by fecha_limite nulls last, concepto`, [empresa.id, mesInicio]),
    // Desde qué empresa se pagó cada gasto este mes
    sql(`select m.gasto_fijo_id, e.nombre, sum(m.monto) monto from movimientos m join empresas e on e.id = m.empresa_id
         where m.tipo = 'egreso' and m.gasto_fijo_id is not null and date_trunc('month', m.fecha) = $1::date group by 1, 2 order by 2`, [mesInicio]),
    sql(`select id, compartido, monto_variable from gastos_fijos`),
  ]);
  const compartido = id => info.find(x => x.id === id)?.compartido;
  const variable = id => info.find(x => x.id === id)?.monto_variable;
  const pagosDe = id => porEmpresa.filter(x => x.gasto_fijo_id === id);
  const corto = n => n.split(' ')[0];
  const totalPor = Object.entries(porEmpresa.filter(x => filas.some(f => f.gasto_fijo_id === x.gasto_fijo_id))
    .reduce((a, x) => ({ ...a, [x.nombre]: (a[x.nombre] ?? 0) + x.monto }), {}));
  const t = k => filas.reduce((s, f) => s + f[k], 0);
  const n = est => filas.filter(f => f.estado === est).length;

  return (
    <>
      <Encabezado titulo="Gastos fijos" sub={`${nombreMes(mes)} · los compartidos se pagan desde la empresa que tenga la plata`}>
        <SelectorMes mes={mes} ruta="/gastos-fijos" />
      </Encabezado>
      <Pestanas ctx={ctx} />
      <section className="kpis">
        <div className="kpi"><div className="et">Previsto del mes</div><div className="va">{cop(t('previsto'))}</div></div>
        <div className="kpi"><div className="et">Pagado</div><div className="va">{cop(t('pagado'))}</div>
          {totalPor.length > 0 && <div className="de">{totalPor.map(([n, v]) => `${corto(n)} ${cop(v)}`).join(' · ')}</div>}
          <div className="barra"><div style={{ width: `${t('previsto') ? Math.min(100, (t('pagado') / t('previsto')) * 100) : 0}%` }} /></div></div>
        <div className="kpi"><div className="et">Falta por pagar</div><div className="va">{cop(filas.reduce((s, f) => s + Math.max(f.diferencia, 0), 0))}</div></div>
        <div className="kpi"><div className="et">Estado</div><div className="va">{n('Vencido')} <span className="muted">vencidos</span></div>
          <div className="de">{n('Pagado')} pagados · {n('Parcial')} parciales · {n('Pendiente')} pendientes</div></div>
      </section>
      <section className="caja">
        {filas.length === 0 ? <Vacio>Esta empresa no tiene gastos fijos configurados.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Concepto</th><th>Fecha límite</th><th className="n">Previsto</th><th className="n">Pagado</th><th className="n">Diferencia</th><th>Estado</th></tr></thead>
            <tbody>{filas.map(f => (
              <tr key={f.gasto_fijo_id}>
                <td className="t-tit"><b>{f.concepto}</b>{compartido(f.gasto_fijo_id) && <span className="muted"> · compartido</span>}</td>
                <td data-label="Límite">{f.fecha_limite ? fecha(f.fecha_limite) : <span className="muted">sin fecha</span>}</td>
                <td className="n t-mon">{variable(f.gasto_fijo_id) ? '≈ ' : ''}{cop(f.previsto)}</td><td className="n" data-label="Pagado">{cop(f.pagado)}{pagosDe(f.gasto_fijo_id).length > 1 || (pagosDe(f.gasto_fijo_id)[0] && pagosDe(f.gasto_fijo_id)[0].nombre !== empresa.nombre)
                  ? <div className="muted">{pagosDe(f.gasto_fijo_id).map(x => `${corto(x.nombre)} ${cop(x.monto)}`).join(' · ')}</div> : null}</td>
                <td className={`n ${f.diferencia < 0 ? 'pos' : ''}`} data-label="Falta">{cop(f.diferencia)}</td>
                <td><Chip>{f.estado}</Chip></td>
              </tr>))}
            </tbody>
            <tfoot><tr><td className="t-tit">Total</td><td /><td className="n t-mon">{cop(t('previsto'))}</td><td className="n" data-label="Pagado">{cop(t('pagado'))}</td><td className="n" data-label="Falta">{cop(t('diferencia'))}</td><td /></tr></tfoot>
          </table></div>
        )}
        <p className="muted">Para que un pago cuente aquí, en el Libro diario elige el gasto fijo al registrar el egreso, desde la empresa que pagó.
          Los gastos <b>compartidos</b> salen en las dos empresas y quedan pagados sin importar desde cuál se pagaron.
          Los que tienen <b>≈</b> cambian de valor cada mes: quedan pagados con lo que llegó (se marca en Configuración → Gastos fijos, “valor varía”).</p>
      </section>
    </>
  );
}
