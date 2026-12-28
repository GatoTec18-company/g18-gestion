'use client';
import { useState } from 'react';

const cop = v => `${v < 0 ? '−' : ''}$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.abs(Math.round(v)))}`;
const eje = v => (v >= 1e6 ? `${(v / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(v));
// Tope redondo del eje, divisible en 4 partes
function tope(max) {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, max)));
  return [1, 2, 4, 6, 8, 10].map(k => k * p).find(t => t >= max) ?? 10 * p;
}
function Marco({ max, x, claseX, children }) {
  return (
    <div className="graf">
      <div className="graf-y" aria-hidden="true">{[4, 3, 2, 1, 0].map(k => <span key={k}>{eje((max * k) / 4)}</span>)}</div>
      <div className="graf-area">{[0, 25, 50, 75].map(t => <div key={t} className="graf-linea" style={{ top: `${t}%` }} />)}{children}</div>
      <div className={`graf-x ${claseX ?? ''}`} aria-hidden="true">{x.map((t, i) => <span key={i} style={t?.px === undefined ? undefined : { left: `${t.px}%` }}>{t?.t ?? t}</span>)}</div>
    </div>
  );
}
const Nota = ({ izq, titulo, filas }) => (
  <div className="graf-nota" style={izq > 55 ? { right: `${100 - izq + 2}%` } : { left: `${izq + 2}%` }}>
    <b>{titulo}</b>{filas.map(([t, v, c]) => <span key={t}>{c && <i style={{ background: c }} />}{t}: <b>{cop(v)}</b></span>)}
  </div>);

// Ventas acumuladas día a día: este mes contra el anterior. dias: [{ dia, actual | null, anterior | null }]
export function VentasAcumuladas({ dias, mes, mesAnterior }) {
  const [i, setI] = useState(null);
  const max = tope(Math.max(1, ...dias.flatMap(d => [d.actual ?? 0, d.anterior ?? 0])));
  const px = k => (dias.length > 1 ? (k / (dias.length - 1)) * 100 : 0), py = v => 100 - (v / max) * 100;
  const linea = c => dias.map((d, k) => [d, k]).filter(([d]) => d[c] !== null).map(([d, k], n) => `${n ? 'L' : 'M'}${px(k)} ${py(d[c])}`).join('');
  const ultimo = dias.reduce((u, d, k) => (d.actual !== null ? k : u), -1);
  const mover = e => { const r = e.currentTarget.getBoundingClientRect(); setI(Math.max(0, Math.min(dias.length - 1, Math.round(((e.clientX - r.left) / r.width) * (dias.length - 1))))); };
  const d = i === null ? null : dias[i];
  const marca = i !== null && d.actual !== null ? i : ultimo;
  return (
    <>
      <div className="leyenda"><span style={{ '--c': 'var(--marca-2)' }}>{mes}</span>{dias.some(d => d.anterior !== null) && <span style={{ '--c': 'var(--suave)' }}>{mesAnterior}</span>}</div>
      <Marco max={max} claseX="dias" x={dias.map((x, k) => ({ t: x.dia, px: px(k) })).filter(x => x.t === 1 || x.t % 5 === 0)}>
        <div style={{ position: 'absolute', inset: 0 }} onPointerMove={mover} onPointerDown={mover} onPointerLeave={() => setI(null)}
          role="img" aria-label={`Ventas acumuladas de ${mes}: ${cop(ultimo >= 0 ? dias[ultimo].actual : 0)}`}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
            {ultimo > 0 && <path d={`${linea('actual')}L${px(ultimo)} 100L0 100Z`} fill="var(--marca-2)" opacity=".1" />}
            <path d={linea('anterior')} stroke="var(--suave)" vectorEffect="non-scaling-stroke" />
            <path d={linea('actual')} stroke="var(--marca-2)" vectorEffect="non-scaling-stroke" />
          </svg>
          {i !== null && <div className="graf-cruz" style={{ left: `${px(i)}%` }} />}
          {marca >= 0 && <div className="graf-punto" style={{ left: `${px(marca)}%`, top: `${py(dias[marca].actual)}%`, background: 'var(--marca-2)' }} />}
          {d && <Nota izq={px(i)} titulo={`Hasta el día ${d.dia}`} filas={[d.actual !== null && [mes, d.actual, 'var(--marca-2)'], d.anterior !== null && [mesAnterior, d.anterior, 'var(--suave)']].filter(Boolean)} />}
        </div>
      </Marco>
    </>
  );
}

// Barras por día, semana o mes. filas: [{ k, nombre, corto, ... }] · series: [[campo, nombre, color]]
export function Barras({ filas, series, diferencia }) {
  const [i, setI] = useState(null);
  const max = tope(Math.max(1, ...filas.flatMap(f => series.map(([k]) => f[k]))));
  const cada = Math.ceil(filas.length / 8);           // con muchas barras, solo algunas etiquetas
  return (
    <>
      {series.length > 1 && <div className="leyenda">{series.map(([k, t, c]) => <span key={k} style={{ '--c': c }}>{t}</span>)}</div>}
      <Marco max={max} claseX="dias" x={filas.map((f, k) => ({ t: f.corto, px: ((k + .5) / filas.length) * 100, k })).filter(x => (filas.length - 1 - x.k) % cada === 0)}>
        <div className="graf-meses" onPointerLeave={() => setI(null)}>
          {filas.map((f, k) => (
            <button type="button" key={f.k} className="graf-mes" onPointerEnter={() => setI(k)} onFocus={() => setI(k)} onBlur={() => setI(null)}
              aria-label={`${f.nombre}: ${series.map(([c, t]) => `${t} ${cop(f[c])}`).join(', ')}`}>
              {series.map(([c, , color]) => <b key={c} style={{ height: `${(f[c] / max) * 100}%`, background: color }} />)}
            </button>))}
        </div>
        {i !== null && filas[i] && <Nota izq={((i + .5) / filas.length) * 100} titulo={filas[i].nombre}
          filas={[...series.map(([c, t, color]) => [t, filas[i][c], color]), ...(diferencia ? [['Diferencia', filas[i][series[0][0]] - filas[i][series[1][0]]]] : [])]} />}
      </Marco>
    </>
  );
}

const Cab = ({ titulo, children }) => <div className="caja-cab"><div><h2>{titulo}</h2>{children && <p>{children}</p>}</div></div>;
// Los dos gráficos de barras del panel, con un solo control para verlos por día, semana o mes
export function VentasYFlujo({ datos }) {
  const [por, setPor] = useState('dia');
  const filas = datos[por];
  return (
    <>
      <div className="graf-control"><h2 className="seccion">Ventas, ingresos y gastos</h2>
        <div className="segmentos" role="group" aria-label="Agrupar por">{[['dia', 'Por día'], ['semana', 'Por semana'], ['mes', 'Por mes']].map(([k, t]) =>
          <button type="button" key={k} aria-pressed={por === k} onClick={() => setPor(k)}>{t}</button>)}</div></div>
      <div className="panel-mitades">
        <section className="caja"><Cab titulo="Ventas">Lo vendido, se haya cobrado o no</Cab>
          <Barras key={por} filas={filas} series={[['ventas', 'Ventas', 'var(--marca-2)']]} /></section>
        <section className="caja"><Cab titulo="Ingresos y gastos">Plata que entró y plata que salió</Cab>
          <Barras key={por} filas={filas} series={[['ingresos', 'Ingresos', 'var(--serie-3)'], ['gastos', 'Gastos', 'var(--serie-2)']]} diferencia /></section>
      </div>
    </>
  );
}
