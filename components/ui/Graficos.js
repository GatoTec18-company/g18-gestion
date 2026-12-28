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

// Ventas y egresos por mes. meses: [{ mes, nombre, ventas, egresos }]
export function FlujoMeses({ meses }) {
  const [i, setI] = useState(null);
  const max = tope(Math.max(1, ...meses.flatMap(m => [m.ventas, m.egresos])));
  return (
    <>
      <div className="leyenda"><span style={{ '--c': 'var(--marca-2)' }}>Ventas</span><span style={{ '--c': 'var(--serie-2)' }}>Egresos</span></div>
      <Marco max={max} claseX="meses" x={meses.map(m => m.nombre.slice(0, 3))}>
        <div className="graf-meses" onPointerLeave={() => setI(null)}>
          {meses.map((m, k) => (
            <button type="button" key={m.mes} className="graf-mes" onPointerEnter={() => setI(k)} onFocus={() => setI(k)} onBlur={() => setI(null)}
              aria-label={`${m.nombre}: ventas ${cop(m.ventas)}, egresos ${cop(m.egresos)}`}>
              <b style={{ height: `${(m.ventas / max) * 100}%`, background: 'var(--marca-2)' }} /><b style={{ height: `${(m.egresos / max) * 100}%`, background: 'var(--serie-2)' }} />
            </button>))}
        </div>
        {i !== null && <Nota izq={((i + .5) / meses.length) * 100} titulo={meses[i].nombre} filas={[['Ventas', meses[i].ventas, 'var(--marca-2)'], ['Egresos', meses[i].egresos, 'var(--serie-2)'], ['Diferencia', meses[i].ventas - meses[i].egresos]]} />}
      </Marco>
    </>
  );
}
