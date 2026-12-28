import Link from 'next/link';
import { sql, uno } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, mesVecino, nombreMes } from '@/lib/formato';
import { Encabezado, SelectorMes } from '@/components/ui/Comunes';
import Icono from '@/components/ui/Icono';
import { FlujoMeses, VentasAcumuladas } from '@/components/ui/Graficos';
import ListaAlertas from '@/components/ui/ListaAlertas';
import { alertasRapidas } from '@/lib/alertas';
import { metaConjunta, veTodasLasEmpresas } from '@/lib/metaConjunta';

const TIPO_GASTO = {
  proveedores: 'Proveedores', inversion: 'Inversión', gasto_fijo: 'Gasto fijo', gasto_variable: 'Gasto variable',
  nomina: 'Nómina', deuda_financieros: 'Deuda y financieros', impuestos_bancarios: 'Impuestos y bancarios', otros: 'Otros',
};

const Cab = ({ icono, titulo, children }) => <div className="caja-cab"><span className="ico-caja"><Icono n={icono} /></span><div><h2>{titulo}</h2>{children && <p>{children}</p>}</div></div>;
// Cambio contra los mismos días del mes anterior. bueno: si subir es buena noticia
function Delta({ ahora, antes, bueno = true, nota }) {
  if (!antes) return null;
  const p = Math.round(((ahora - antes) / antes) * 100);
  return <div className="de"><span className={`delta ${p === 0 ? '' : (p > 0) === bueno ? 'pos' : 'neg'}`}>{p > 0 ? '▲' : p < 0 ? '▼' : '='} {Math.abs(p)} %</span> {nota}</div>;
}

export default async function Panel({ searchParams }) {
  const ctx = await requerir(searchParams, 'panel');
  const { empresa, mes, mesInicio } = ctx;
  const e = empresa.id;
  const mesAntes = mesVecino(mes, -1), hoyStr = hoyCol();
  const enCurso = mes === hoyStr.slice(0, 7);
  const diaCorte = enCurso ? Number(hoyStr.slice(8)) : 31;
  const [r, conjunta, veTodas, saldo, bols, gastos, dias, ped, cxc, gf, meses, antes] = await Promise.all([
    uno('select * from v_resumen_mes where empresa_id = $1 and mes = $2', [e, mesInicio]),
    metaConjunta(mesInicio),
    veTodasLasEmpresas(ctx, 'panel'),
    uno(`select coalesce(sum(case tipo when 'ingreso' then monto else -monto end), 0) saldo from movimientos
         where empresa_id = $1 and fecha < ($2::date + interval '1 month')`, [e, mesInicio]),
    sql(`select b.codigo, b.nombre, b.porcentaje,
           coalesce(sum(x.monto) filter (where x.medio in ('efectivo','caja_menor')), 0) efectivo,
           coalesce(sum(x.monto) filter (where x.medio in ('banco','billetera')), 0) banco,
           coalesce(sum(x.monto) filter (where x.tipo = 'ingreso' and x.clase = 'operacion' and x.fecha >= $2), 0) le_toco,
           coalesce(-sum(x.monto) filter (where x.tipo = 'egreso' and x.clase = 'operacion' and x.fecha >= $2), 0) gasto
         from bolsillos b
         left join (select mb.bolsillo_id, mb.monto, m.tipo, m.clase, m.fecha, c.tipo::text medio
                    from movimiento_bolsillos mb join movimientos m on m.id = mb.movimiento_id
                    join cuentas c on c.id = m.cuenta_id
                    where m.fecha < ($2::date + interval '1 month')) x on x.bolsillo_id = b.id
         where b.empresa_id = $1
         group by b.id order by b.orden`, [e, mesInicio]),
    sql(`select categoria, tipo, monto from v_gastos_categoria where empresa_id = $1 and mes = $2 order by monto desc`, [e, mesInicio]),
    sql(`select extract(day from d)::int dia, coalesce(sum(m.monto), 0) total
         from generate_series($2::date, ($2::date + interval '1 month - 1 day'), interval '1 day') d
         left join movimientos m on m.fecha = d::date and m.empresa_id = $1 and m.tipo = 'ingreso' and m.clase = 'operacion'
         group by d order by d`, [e, mesInicio]),
    uno(`select count(*) filter (where alerta = 'ATRASADO') atrasados, count(*) filter (where alerta = 'FALTA VALOR') sin_valor,
           count(*) filter (where alerta = 'POR PEDIR') por_pedir, coalesce(sum(saldo) filter (where estado <> 'cancelado'), 0) saldo
         from v_pedidos where empresa_id = any($1)`, [ctx.empresasCon('panel')]),
    uno(`select coalesce(sum(pendiente), 0) pendiente, count(*) filter (where estado = 'Vencido') vencidas,
           count(*) filter (where estado = 'Por vencer') por_vencer,
           count(*) filter (where estado = 'Pagado: falta aplicar en factura') sin_aplicar
         from v_cuentas_por_cobrar where empresa_id = any($1) and etapa <> 'rechazada'`, [ctx.empresasCon('panel')]),
    uno(`select count(*) filter (where estado = 'Vencido') vencidos, coalesce(sum(greatest(diferencia, 0)), 0) por_pagar
         from gastos_fijos_mes($1, $2)`, [e, mesInicio]),
    sql(`select to_char(mes, 'YYYY-MM') mes, coalesce(ventas_caja, 0) ventas, coalesce(egresos, 0) egresos from v_resumen_mes
         where empresa_id = $1 and mes between $2 and $3 order by mes`, [e, `${mesVecino(mes, -5)}-01`, mesInicio]),
    sql(`select extract(day from fecha)::int dia, coalesce(sum(monto) filter (where tipo = 'ingreso'), 0) ventas, coalesce(sum(monto) filter (where tipo = 'egreso'), 0) egresos
         from movimientos where empresa_id = $1 and clase = 'operacion' and fecha >= $2 and fecha < $3 group by 1`, [e, `${mesAntes}-01`, mesInicio]),
  ]);

  const avisos = await alertasRapidas(ctx);
  const ventas = r?.ventas_caja ?? 0, egresos = r?.egresos ?? 0;
  const meta = veTodas ? conjunta.meta : null;
  const pctMeta = meta ? conjunta.ventas / meta : null;
  const totalGastos = gastos.reduce((s, g) => s + g.monto, 0);
  const diasCon = dias.filter(d => d.total > 0).length;
  const porTipo = Object.entries(gastos.reduce((a, g) => ({ ...a, [g.tipo ?? 'sin']: (a[g.tipo ?? 'sin'] ?? 0) + g.monto }), {}))
    .sort((a, b) => b[1] - a[1]);
  // Gráfico de ventas acumuladas y comparación con los mismos días del mes anterior
  const ultimoAntes = new Date(Date.UTC(+mesAntes.slice(0, 4), +mesAntes.slice(5), 0)).getUTCDate();
  const sumaAntes = (k, hasta) => antes.reduce((s, x) => s + (x.dia <= hasta ? Number(x[k]) : 0), 0);
  let acum = 0;
  const acumulado = Array.from({ length: Math.max(dias.length, ultimoAntes) }, (_, i) => {
    const dia = i + 1, d = dias[i];
    if (d) acum += d.total;
    return { dia, actual: d && dia <= diaCorte ? acum : null, anterior: antes.length && dia <= ultimoAntes ? sumaAntes('ventas', dia) : null };
  });
  const notaAntes = enCurso ? `que al día ${diaCorte} de ${nombreMes(mesAntes).split(' ')[0]}` : `que ${nombreMes(mesAntes).split(' ')[0]}`;
  const pasados = bols.filter(b => b.gasto > b.le_toco).length;

  return (
    <>
      <Encabezado titulo="Panel financiero" sub={`${empresa.nombre} · ${nombreMes(mes)}`}>
        <SelectorMes mes={mes} ruta="/" />
      </Encabezado>

      <section className="kpis panel-kpis">
        <div className="kpi"><div className="kpi-cab"><div className="et">Ventas del mes</div><span className="ico-caja"><Icono n="proyeccion" /></span></div><div className="va">{cop(ventas)}</div>
          <div className="de">Efectivo {cop(r?.ventas_efectivo ?? 0)} · Banco {cop(r?.ventas_banco ?? 0)}</div>
          <Delta ahora={ventas} antes={sumaAntes('ventas', diaCorte)} nota={notaAntes} /></div>
        <div className="kpi"><div className="kpi-cab"><div className="et">Egresos</div><span className="ico-caja"><Icono n="baja" /></span></div><div className="va">{cop(egresos)}</div>
          <div className="de">{r?.gastos_sin_categoria ? `${r.gastos_sin_categoria} sin categoría` : 'Todos con categoría'}</div>
          <Delta ahora={egresos} antes={sumaAntes('egresos', diaCorte)} bueno={false} nota={notaAntes} /></div>
        <div className="kpi"><div className="kpi-cab"><div className="et">Flujo neto</div><span className="ico-caja"><Icono n="prestamo" /></span></div><div className={`va ${ventas - egresos < 0 ? 'neg' : 'pos'}`}>{cop(ventas - egresos)}</div>
          <div className="de">Ventas − egresos</div></div>
        <div className="kpi"><div className="kpi-cab"><div className="et">Saldo real (caja + bancos)</div><span className="ico-caja"><Icono n="billete" /></span></div><div className={`va ${saldo.saldo < 0 ? 'neg' : ''}`}>{cop(saldo.saldo)}</div>
          <div className="de">Al cierre del mes</div></div>
        {veTodas && <div className="kpi"><div className="kpi-cab"><div className="et">Meta conjunta (las dos empresas)</div><span className="ico-caja"><Icono n="meta" /></span></div>
          <div className="va">{pctMeta === null ? '—' : `${Math.round(pctMeta * 100)} %`}</div>
          <div className="de">{meta ? `${cop(conjunta.ventas)} de ${cop(meta)}` : 'Sin meta para este mes'}</div>
          {pctMeta !== null && <div className="barra"><div style={{ width: `${Math.min(100, pctMeta * 100)}%` }} /></div>}
          {meta && <div className="de">{conjunta.porEmpresa.map(x => `${x.nombre.split(' ')[0]} ${cop(x.ventas)}`).join(' · ')}</div>}</div>}
      </section>

      <div className="panel-graficos">
        <section className="caja">
          <Cab icono="proyeccion" titulo="Ventas acumuladas">Este mes contra el anterior, día a día</Cab>
          <VentasAcumuladas dias={acumulado} mes={nombreMes(mes)} mesAnterior={nombreMes(mesAntes)} />
        </section>
        <section className="caja">
          <Cab icono="billete" titulo="Flujo de caja">Ventas y egresos por mes</Cab>
          {meses.length ? <FlujoMeses meses={meses.map(m => ({ mes: m.mes, nombre: nombreMes(m.mes), ventas: Number(m.ventas), egresos: Number(m.egresos) }))} /> : <p className="vacio">Todavía no hay movimientos.</p>}
        </section>
      </div>

      <div className="panel-graficos">
        <section className="caja">
          <Cab icono="alerta" titulo="Alertas"><Link href="/alertas">Ver todas</Link></Cab>
          <ListaAlertas lista={avisos} max={5} />
        </section>
        <section className="caja">
          <Cab icono="barras" titulo="En resumen">{nombreMes(mes)}</Cab>
          <ul className="alertas">
            {pasados > 0 && <li><Icono n="alerta" /><span><b>{pasados} de {bols.length}</b> bolsillos gastaron más de lo que les tocó por ventas</span></li>}
            <li><Icono n="caja" /><span>Pedidos: por cobrar a clientes <b>{cop(ped.saldo)}</b> · <b>{ped.sin_valor}</b> sin valor · <b>{ped.por_pedir}</b> por pedir</span></li>
            <li><Icono n="tarjeta" /><span>Por cobrar a entidades <b>{cop(cxc.pendiente)}</b></span></li>
            <li><Icono n="calendario" /><span><b>{diasCon}</b> días con ventas · promedio <b>{cop(diasCon ? ventas / diasCon : 0)}</b></span></li>
          </ul>
        </section>
      </div>

      <section className="caja">
        <h2>Bolsillos <small>saldo acumulado al cierre del mes</small></h2>
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>Bolsillo</th><th className="n">%</th><th className="n">Efectivo</th><th className="n">Banco</th><th className="n">Total</th>
            <th className="n">Le tocó este mes</th><th className="n">Gastó este mes</th></tr></thead>
          <tbody>{bols.map(b => (
            <tr key={b.codigo}>
              <td className="t-tit"><b>{b.codigo}</b> · {b.nombre}</td><td className="n" data-label="%">{b.porcentaje}</td>
              <td className={`n ${b.efectivo < 0 ? 'neg' : ''}`} data-label="Efectivo">{cop(b.efectivo)}</td>
              <td className={`n ${b.banco < 0 ? 'neg' : ''}`} data-label="Banco">{cop(b.banco)}</td>
              <td className={`n ${b.efectivo + b.banco < 0 ? 'neg' : ''}`} data-label="Total"><b>{cop(b.efectivo + b.banco)}</b></td>
              <td className="n" data-label="Le tocó este mes">{cop(b.le_toco)}</td>
              <td className={`n ${b.gasto > b.le_toco ? 'neg' : ''}`} data-label="Gastó este mes">{cop(b.gasto)}</td>
            </tr>))}
          </tbody>
          <tfoot><tr><td className="t-tit">Total</td><td data-label="%" /><td className="n" data-label="Efectivo">{cop(bols.reduce((s, b) => s + b.efectivo, 0))}</td>
            <td className="n" data-label="Banco">{cop(bols.reduce((s, b) => s + b.banco, 0))}</td>
            <td className="n" data-label="Total">{cop(bols.reduce((s, b) => s + b.efectivo + b.banco, 0))}</td>
            <td className="n" data-label="Le tocó este mes">{cop(bols.reduce((s, b) => s + b.le_toco, 0))}</td><td className="n" data-label="Gastó este mes">{cop(bols.reduce((s, b) => s + b.gasto, 0))}</td></tr></tfoot>
        </table></div>
      </section>

      <div className="grilla">
        <section className="caja">
          <Cab icono="barras" titulo="Gastos por categoría">Porcentaje del gasto del mes</Cab>
          {gastos.length === 0 ? <p className="vacio">Sin egresos este mes.</p> : <div className="barras-h dos-lineas">{gastos.map(g => (
            <div key={g.categoria ?? 'sin'} className="barra-h"><span>{g.categoria ?? 'Sin categoría'}</span><span className="n">{cop(g.monto)}</span>
              <span className="muted n">{totalGastos ? Math.round((g.monto / totalGastos) * 100) : 0} %</span>
              <div className="pista"><div style={{ width: `${(g.monto / Math.max(1, gastos[0].monto)) * 100}%`, background: 'var(--marca-2)' }} /></div></div>))}</div>}
        </section>
        <section className="caja">
          <h2>Gastos por tipo</h2>
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Tipo</th><th className="n">Monto</th><th className="n">% de las ventas</th></tr></thead>
            <tbody>{porTipo.map(([t, m]) => (
              <tr key={t}><td className="t-tit">{TIPO_GASTO[t] ?? 'Sin categoría'}</td><td className="n" data-label="Monto">{cop(m)}</td>
                <td className="n" data-label="% de las ventas">{ventas ? Math.round((m / ventas) * 100) : 0} %</td></tr>))}
            </tbody>
          </table></div>
        </section>
      </div>
    </>
  );
}
