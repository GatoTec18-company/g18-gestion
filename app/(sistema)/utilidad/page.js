import Link from 'next/link';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import { Encabezado, SelectorMes, Vacio } from '@/components/ui/Comunes';
import { requerir } from '@/lib/sesion';
import { mesActual } from '@/lib/fechas';
import { cop, fecha, mesVecino, nombreMes } from '@/lib/formato';
import { GRUPOS_OPERACION, margenMinimo, utilidadPorMes } from '@/lib/utilidad';
import { guardarMargen } from '@/servidor/configuracion';

const pct = x => `${Math.round(x)} %`;
const Valor = ({ v }) => <span className={v < 0 ? 'neg' : v > 0 ? 'pos' : ''}>{cop(v)}</span>;
const Resultado = ({ r }) => r.utilidad === null ? <span className="muted">Falta el costo</span> : <><Valor v={r.utilidad} />{r.estimada && <div className="muted">estimada</div>}</>;

// Utilidad del mes: ventas − costo de lo vendido − gastos de operación. Mismas cifras del dashboard, por empresa y juntas.
export default async function Utilidad({ searchParams }) {
  const ctx = await requerir(searchParams, 'reportes');
  const mes = ctx.mes > mesActual() ? mesActual() : ctx.mes;
  const ids = ctx.empresasCon('reportes');
  const { meses, inicio, empresas = [] } = await utilidadPorMes(ids, mesVecino(mes, -5), mes);
  const m = meses.find(x => x.mes === mes), varias = ids.length > 1;
  const cols = m ? [...(varias ? [{ t: 'Las dos', r: m.dos }] : []), ...m.cada.map(r => ({ t: r.corto, r }))] : [];
  const todo = m?.dos, minimo = todo && margenMinimo(todo), incompleto = x => inicio?.startsWith(x) && !inicio.endsWith('-01');
  const configura = ctx.empresasCon('configuracion').filter(e => ids.includes(e));
  // [nombre, valor, signo, clase]: solo salen las filas que tienen algo
  const filas = !m ? [] : [
    ['Mostrador', r => r.mostrador, 1, 'sangria'], ['Financiadas (Addi, Sumas Pay…)', r => r.financiada, 1, 'sangria'], ['Pedidos entregados', r => r.pedido, 1, 'sangria'],
    ['Consignación', r => r.consignacion, 1, 'sangria'], ['Devoluciones de clientes', r => r.devuelto, -1, 'sangria'],
    ['Vendido', r => r.ventas, 1, 'fila-total'],
    ['Costo conocido de lo vendido', r => r.costo, -1, ''], ['Vendido sin saber el costo', r => r.sinCosto, 1, 'sangria muted'],
    ...GRUPOS_OPERACION.map(g => [g, r => r.grupos[g], -1, 'sangria']),
    ['Gastos de operación', r => r.operacion, -1, 'fila-total'],
  ].filter(([t, k, , clase]) => clase === 'fila-total' || clase === '' || cols.some(c => k(c.r)));

  return (
    <>
      <Encabezado titulo="Utilidad del mes" sub={`${varias ? 'Las dos empresas' : ctx.empresa.nombre} · ${nombreMes(mes)}${m?.enCurso ? `, hasta el ${fecha(m.corte)}` : ''}${incompleto(mes) ? `, desde el ${fecha(inicio)}` : ''}`}>
        <SelectorMes mes={mes} ruta="/utilidad" /><Acciones excel={`/api/exportar?tipo=utilidad&mes=${mes}`} />
      </Encabezado>
      {!m ? <section className="caja"><Vacio>No hay ventas ni gastos registrados en {nombreMes(mes)}.</Vacio></section> : <>
        <section className="kpis">
          <div className="kpi"><div className="et">Vendido</div><div className="va">{cop(todo.ventas)}</div><div className="de">Se haya cobrado o no</div></div>
          <div className="kpi"><div className="et">Gastos de operación</div><div className="va">{cop(todo.operacion)}</div><div className="de">Sin pagos a proveedores</div></div>
          <div className="kpi"><div className="et">{todo.estimada && todo.utilidad !== null ? 'Utilidad estimada' : 'Utilidad'}</div><div className="va">{todo.utilidad === null ? <span className="sin-dato">Falta el costo</span> : <Valor v={todo.utilidad} />}</div>
            <div className="de">Se conoce el costo del {todo.cobertura > 0 && todo.cobertura < 0.01 ? 'menos de 1 %' : pct(todo.cobertura * 100)} de lo vendido</div></div>
          {minimo !== null && <div className="kpi"><div className="et">Para no perder</div><div className="va">{minimo > 100 ? 'No alcanza' : pct(Math.ceil(minimo))}</div>
            <div className="de">{minimo > 100 ? 'Los gastos son más que lo vendido' : 'de ganancia sobre lo vendido sin costo'}</div></div>}
        </section>
        {todo.estimada && <p className="aviso" style={{ background: 'var(--campo)', marginBottom: 14 }}>{todo.utilidad === null
          ? <>No se sabe cuánto costaron {cop(todo.sinCosto)} de lo vendido, así que no hay una utilidad real.</>
          : <>Es una <b>estimación</b>: de {cop(todo.sinCosto)} vendidos no se sabe el costo y se usó el margen que escribiste.</>}
          {minimo <= 100 && <> Para no perder, de cada $100 de esas ventas tendrían que quedarte al menos <b>${Math.ceil(minimo)}</b> después de pagar el producto.</>}
          {' '}La utilidad real sale cuando se registra <Link href="/ventas/productos">qué se vendió y cuánto costó</Link>.</p>}

        <section className="caja">
          <h2>Cómo sale el resultado</h2>
          <div className="tabla-cont"><table className="utilidad-tabla">
            <thead><tr><th />{cols.map(c => <th key={c.t} className="n">{c.t}</th>)}</tr></thead>
            <tbody>
              {filas.map(([t, k, signo, clase]) => clase === 'fila-total'
                ? <tr key={t} className={clase}><td><b>{t}</b></td>{cols.map(c => <td key={c.t} className="n"><b>{cop(signo * k(c.r))}</b></td>)}</tr>
                : <tr key={t}><td className={clase}>{t}</td>{cols.map(c => <td key={c.t} className="n">{k(c.r) ? cop(signo * k(c.r)) : <span className="muted">—</span>}</td>)}</tr>)}
              <tr className="fila-total resultado"><td><b>{todo.estimada && todo.utilidad !== null ? 'Utilidad estimada' : 'Utilidad'}</b></td>{cols.map(c => <td key={c.t} className="n"><b><Resultado r={c.r} /></b></td>)}</tr>
            </tbody>
          </table></div>
          {todo.perdidas > 0 && <p className="muted">Mercancía dañada, perdida o usada: {cop(todo.perdidas)} a costo. No está restada aquí.</p>}
          <p className="muted">Los pagos a proveedores no se restan, porque lo que cuenta es el costo de lo vendido.{varias && ' Un gasto compartido queda en la empresa que lo pagó; por eso el resultado más confiable es el de las dos juntas.'}</p>
        </section>

        {todo.capital + todo.sinInteres > 0 && (
          <section className="caja">
            <h2>Los créditos en la utilidad <small>por decidir</small></h2>
            <p>Hoy la app resta la cuota completa. Pero una parte de la cuota paga la deuda, y eso no es un gasto: el gasto son los intereses.</p>
            <div className="tabla-cont"><table>
              <thead><tr><th />{cols.map(c => <th key={c.t} className="n">{c.t}</th>)}</tr></thead>
              <tbody>
                <tr><td>Gastos de operación como se cuentan hoy</td>{cols.map(c => <td key={c.t} className="n">{cop(c.r.operacion)}</td>)}</tr>
                <tr><td>Parte que pagó deuda</td>{cols.map(c => <td key={c.t} className="n">{c.r.capital ? cop(-c.r.capital) : <span className="muted">—</span>}</td>)}</tr>
                <tr className="fila-total"><td><b>Contando solo los intereses</b></td>{cols.map(c => <td key={c.t} className="n"><b>{cop(c.r.operacion - c.r.capital)}</b></td>)}</tr>
              </tbody>
            </table></div>
            {todo.sinInteres > 0 && <p className="muted">Hay {cop(todo.sinInteres)} en pagos sin decir cuánto fue de intereses: por ahora cuentan completos. Se completa abriendo el pago en el Libro diario.</p>}
          </section>)}

        {meses.length > 1 && (
          <section className="caja">
            <h2>Mes a mes{varias && <small> las dos juntas</small>}</h2>
            <div className="tabla-cont"><table className="tarjetas">
              <thead><tr><th>Mes</th><th className="n">Vendido</th><th className="n">Costo conocido</th><th className="n">Gastos de operación</th><th className="n">Utilidad</th></tr></thead>
              <tbody>{[...meses].reverse().map(x => (
                <tr key={x.mes}><td className="t-tit"><Link href={`/utilidad?mes=${x.mes}`}>{nombreMes(x.mes)}</Link>{(x.enCurso || incompleto(x.mes)) && <div className="muted">{x.enCurso ? 'en curso' : `incompleto: el Libro empezó el ${fecha(inicio)}`}</div>}</td>
                  <td className="n" data-label="Vendido">{cop(x.dos.ventas)}</td><td className="n" data-label="Costo conocido">{cop(x.dos.costo)}</td>
                  <td className="n" data-label="Gastos">{cop(x.dos.operacion)}</td><td className="n t-mon"><Resultado r={x.dos} /></td></tr>))}</tbody>
            </table></div>
          </section>)}
      </>}

      {configura.length > 0 && (
        <section className="caja no-imprimir">
          <h2>Margen aproximado <small>opcional, solo para estimar</small></h2>
          <p>De cada $100 que vendes, ¿cuánto te queda después de pagar el producto, antes de los demás gastos? Con ese número se estima la utilidad de lo que no tiene costo.</p>
          <FormAccion action={guardarMargen} boton="Guardar margen" limpiar={false}>
            {(empresas.length ? empresas : []).filter(e => configura.includes(e.id)).map(e => (
              <label key={e.id}>{e.nombre}<input name={`margen_${e.id}`} defaultValue={e.margen_estimado === null ? '' : String(Number(e.margen_estimado)).replace('.', ',')} inputMode="decimal" placeholder="Sin estimar" /></label>))}
          </FormAccion>
        </section>)}
    </>
  );
}
