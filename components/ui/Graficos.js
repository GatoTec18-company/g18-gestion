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
            <defs><linearGradient id="relleno-ventas" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--marca-2)" stopOpacity=".32" /><stop offset="1" stopColor="var(--marca-2)" stopOpacity="0" /></linearGradient></defs>
            {ultimo > 0 && <path d={`${linea('actual')}L${px(ultimo)} 100L0 100Z`} fill="url(#relleno-ventas)" />}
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
export function Barras({ filas, series, diferencia, valores }) {
  const [i, setI] = useState(null);
  const max = tope(Math.max(1, ...filas.flatMap(f => series.map(([k]) => f[k]))) * (valores ? 1.1 : 1)); // con valores escritos, deja aire arriba
  const cada = Math.ceil(filas.length / 8);           // con muchas barras, solo algunas etiquetas
  return (
    <>
      {series.length > 1 && <div className="leyenda">{series.map(([k, t, c]) => <span key={k} style={{ '--c': c }}>{t}</span>)}</div>}
      <Marco max={max} claseX="dias" x={filas.map((f, k) => ({ t: f.corto, px: ((k + .5) / filas.length) * 100, k })).filter(x => (filas.length - 1 - x.k) % cada === 0)}>
        <div className="graf-meses" onPointerLeave={() => setI(null)}>
          {filas.map((f, k) => (
            <button type="button" key={f.k} className={`graf-mes${valores ? ' con-valor' : ''}`} onPointerEnter={() => setI(k)} onFocus={() => setI(k)} onBlur={() => setI(null)}
              aria-label={`${f.nombre}: ${series.map(([c, t]) => `${t} ${cop(f[c])}`).join(', ')}`}>
              {series.map(([c, , color]) => <b key={c} style={{ height: `${(f[c] / max) * 100}%`, '--c': color }}>{valores && f[c] > 0 && <em>${eje(f[c])}</em>}</b>)}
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

const Segmentos = ({ opciones, valor, cambiar, nombre }) => (
  <div className="segmentos" role="group" aria-label={nombre}>{opciones.map(([k, t]) => <button type="button" key={k} aria-pressed={valor === k} onClick={() => cambiar(k)}>{t}</button>)}</div>);

// Ventas mes a mes, o el mes en curso día a día contra el anterior
export function VentasMensuales({ meses, dias, mes, mesAnterior, notaMeses, notaDias, icono }) {
  const [ver, setVer] = useState('meses');
  return (
    <>
      <div className="caja-cab con-control"><span className="ico-caja">{icono}</span>
        <div><h2>Ventas mensuales</h2><p>{ver === 'meses' ? notaMeses : notaDias}</p></div>
        <Segmentos nombre="Ver ventas" opciones={[['meses', 'Mes a mes'], ['dias', 'Evolución']]} valor={ver} cambiar={setVer} /></div>
      {ver === 'meses' ? <Barras filas={meses} series={[['ventas', 'Ventas', 'var(--marca-2)']]} valores /> : <VentasAcumuladas dias={dias} mes={mes} mesAnterior={mesAnterior} />}
    </>
  );
}

const num = v => new Intl.NumberFormat('es-CO').format(v);
const porc = (v, t) => (t ? (v / t) * 100 : 0);
const textoPorc = x => `${x > 0 && x < 1 ? '<1' : Math.round(x)} %`;
// Anillo con su leyenda. partes: [{ t, v, c }] · centro: qué es el total · dinero: valores en pesos
export function Anillo({ partes, centro, dinero }) {
  const [i, setI] = useState(null);
  const total = partes.reduce((s, p) => s + p.v, 0), R = 42, vuelta = 2 * Math.PI * R;
  const ver = v => (dinero ? cop(v) : num(v));
  const corto = v => (dinero ? `$${eje(v)}` : num(v));
  const visibles = partes.filter(p => p.v > 0).length, hueco = visibles > 1 ? 1.6 : 0;
  let antes = 0;
  const arcos = partes.map(p => { const largo = porc(p.v, total) / 100 * vuelta, a = { ...p, largo, desde: antes }; antes += largo; return a; });
  const f = i === null ? null : partes[i];
  return (
    <div className="anillo" onPointerLeave={() => setI(null)}>
      <div className="anillo-dib">
        <svg viewBox="0 0 100 100" role="img" aria-label={`${centro}: ${ver(total)}. ${partes.map(p => `${p.t} ${textoPorc(porc(p.v, total))}`).join(', ')}`}>
          <circle cx="50" cy="50" r={R} fill="none" stroke="var(--gris-f)" strokeWidth="11" />
          {arcos.map((a, k) => a.v > 0 && <circle key={a.t} cx="50" cy="50" r={R} fill="none" stroke={a.c} strokeWidth={i === k ? 14 : 11} opacity={i === null || i === k ? 1 : .35}
            strokeDasharray={`${Math.max(.8, a.largo - hueco)} ${vuelta}`} strokeDashoffset={-a.desde - hueco / 2} transform="rotate(-90 50 50)" onPointerEnter={() => setI(k)} onPointerDown={() => setI(k)} />)}
        </svg>
        <div className="anillo-centro" aria-hidden="true"><b>{f ? textoPorc(porc(f.v, total)) : corto(total)}</b><span>{f ? f.t : centro}</span></div>
      </div>
      <ul className="anillo-ley">{partes.map((p, k) => (
        <li key={p.t} className={i === k ? 'activo' : ''} onPointerEnter={() => setI(k)}><i style={{ background: p.c }} /><span>{p.t}</span><b>{ver(p.v)}</b><small>{textoPorc(porc(p.v, total))}</small></li>))}</ul>
    </div>
  );
}

// En qué se va la plata: anillo con las categorías más grandes, o la tabla completa. gastos: [{ t, v }] de mayor a menor
const COLORES = ['var(--marca-2)', 'var(--serie-2)', 'var(--serie-3)', 'var(--serie-4)', 'var(--serie-5)'];
export function DistribucionGastos({ gastos, periodo, icono }) {
  const [ver, setVer] = useState('grafico');
  const total = gastos.reduce((s, g) => s + g.v, 0);
  const junta = gastos.length > 6, otras = gastos.slice(5);
  const partes = gastos.slice(0, junta ? 5 : 6).map((g, k) => ({ ...g, c: COLORES[k] ?? 'var(--suave)' }));
  if (junta) partes.push({ t: `Otras ${otras.length} categorías`, v: otras.reduce((s, g) => s + g.v, 0), c: 'var(--suave)' });
  return (
    <>
      <div className="caja-cab con-control"><span className="ico-caja">{icono}</span><div><h2>Distribución de gastos</h2><p>{periodo} · {cop(total)}</p></div>
        <Segmentos nombre="Ver gastos" opciones={[['grafico', 'Gráfico'], ['tabla', 'Tabla']]} valor={ver} cambiar={setVer} /></div>
      {!gastos.length ? <p className="vacio">Sin gastos en este período.</p> : ver === 'grafico' ? <Anillo partes={partes} centro="Total gastado" dinero /> : (
        <table className="tabla-simple"><thead><tr><th>Categoría</th><th className="n">Monto</th><th className="n">%</th></tr></thead>
          <tbody>{gastos.map(g => <tr key={g.t}><td>{g.t}</td><td className="n">{cop(g.v)}</td><td className="n">{textoPorc(porc(g.v, total))}</td></tr>)}</tbody>
          <tfoot><tr><td>Total</td><td className="n">{cop(total)}</td><td className="n">100 %</td></tr></tfoot></table>)}
    </>
  );
}
