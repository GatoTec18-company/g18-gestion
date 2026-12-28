'use client';
import { useEffect, useRef, useState } from 'react';
import { contarCuenta, pasarPlata } from '@/servidor/caja';
import useEnvio from './useEnvio';

const fmt = v => `${v < 0 ? '−' : ''}$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.abs(Math.round(v)))}`;
const miles = t => { const neg = t.trim().startsWith('-'), d = t.replace(/\D/g, ''); return d ? `${neg ? '-' : ''}${Number(d).toLocaleString('es-CO')}` : neg ? '-' : ''; };
const num = t => { const d = t.replace(/\D/g, ''); return d ? Number(d) * (t.trim().startsWith('-') ? -1 : 1) : null; };
const Aviso = ({ e }) => e?.mensaje ? <p role="status" className={`aviso ${e.ok ? 'ok' : 'error'}`}>{e.mensaje}</p> : null;

export function FormPasar({ cuentas, inicial, hoy }) {
  const { estado, enviando, onSubmit } = useEnvio(pasarPlata);
  const [envio, setEnvio] = useState(''), [de, setDe] = useState(inicial ?? ''), [a, setA] = useState(''), [valor, setValor] = useState('');
  const form = useRef(null);
  useEffect(() => setEnvio(crypto.randomUUID()), []);
  useEffect(() => { if (estado?.ok) { setValor(''); setA(''); setEnvio(crypto.randomUUID()); form.current?.reset(); } }, [estado]);
  const origen = cuentas.find(c => c.id === de), destinos = cuentas.filter(c => origen && c.empresa_id === origen.empresa_id && c.id !== de), destino = destinos.find(c => c.id === a), v = num(valor);
  const empresas = [...new Set(cuentas.map(c => c.empresa))];
  return (
    <form ref={form} onSubmit={onSubmit} className="formulario">
      <input type="hidden" name="envio" value={envio} />
      <label>Sale de<select name="de" required value={de} onChange={e => { setDe(e.target.value); setA(''); }}><option value="" disabled>Elegir…</option>
        {empresas.map(n => <optgroup key={n} label={n}>{cuentas.filter(c => c.empresa === n).map(c => <option key={c.id} value={c.id}>{c.nombre} · {fmt(c.saldo)}</option>)}</optgroup>)}</select></label>
      <label>Entra a<select name="a" required value={a} onChange={e => setA(e.target.value)} disabled={!origen}><option value="" disabled>{origen ? 'Elegir…' : 'Primero elige de dónde sale'}</option>{destinos.map(c => <option key={c.id} value={c.id}>{c.nombre} · {fmt(c.saldo)}</option>)}</select></label>
      <label>¿Cuánto?<input name="monto" inputMode="numeric" required value={valor} onChange={e => setValor(miles(e.target.value).replace('-', ''))} /></label>
      <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} required /></label>
      <label className="ancho">Nota<input name="nota" maxLength={150} placeholder="Opcional: consignación en el cajero…" /></label>
      {origen && destino && v > 0 && <p className="ancho muted">Quedaría: {origen.nombre} <b className={origen.saldo - v < 0 ? 'neg' : ''}>{fmt(origen.saldo - v)}</b> · {destino.nombre} <b>{fmt(destino.saldo + v)}</b>{origen.saldo - v < 0 && '. Según el libro no alcanza: revisa si falta registrar algo.'}</p>}
      <div className="ancho"><button className="btn" disabled={enviando || !envio}>{enviando ? 'Guardando…' : 'Pasar la plata'}</button></div>
      <div className="ancho"><Aviso e={estado} /></div>
    </form>
  );
}

export function FormContar({ cuenta, billetes }) {
  const { estado, enviando, onSubmit } = useEnvio(contarCuenta);
  const [envio, setEnvio] = useState(''), [porB, setPorB] = useState(cuenta.efectivo), [n, setN] = useState({}), [monedas, setMonedas] = useState(''), [total, setTotal] = useState('');
  useEffect(() => setEnvio(crypto.randomUUID()), []);
  const algo = Object.values(n).some(x => x !== '') || monedas !== '';
  const contado = porB ? (algo ? billetes.reduce((s, b) => s + b * Number(n[b] || 0), 0) + (num(monedas) ?? 0) : null) : num(total), dif = contado === null ? null : contado - cuenta.saldo;
  return (
    <form onSubmit={onSubmit} className="vender">
      <input type="hidden" name="cuenta_id" value={cuenta.id} /><input type="hidden" name="envio" value={envio} /><input type="hidden" name="por_billetes" value={porB ? 'si' : 'no'} />
      <section className="caja"><h2>{cuenta.efectivo ? '¿Cuánta plata hay?' : '¿Cuánto dice el banco?'}</h2>
        {cuenta.efectivo && <div className="filtros"><button type="button" className={porB ? 'activo' : ''} onClick={() => setPorB(true)}>Contar billetes</button><button type="button" className={porB ? '' : 'activo'} onClick={() => setPorB(false)}>Escribir el total</button></div>}
        {porB ? <div className="billetes">{billetes.map(b => <label key={b}><span>{fmt(b)}</span><input name={`b${b}`} value={n[b] ?? ''} onChange={e => setN(x => ({ ...x, [b]: e.target.value.replace(/\D/g, '').slice(0, 5) }))} inputMode="numeric" placeholder="0" aria-label={`Billetes de ${fmt(b)}`} /><b>{fmt(b * Number(n[b] || 0))}</b></label>)}
            <label><span>Monedas</span><input name="monedas" value={monedas} onChange={e => setMonedas(miles(e.target.value).replace('-', ''))} inputMode="numeric" placeholder="$ en total" /><b>{fmt(num(monedas) ?? 0)}</b></label></div>
          : <div className="formulario"><label>{cuenta.efectivo ? 'Efectivo contado' : 'Saldo en la app o el extracto'}<input name="contado" value={total} onChange={e => setTotal(miles(e.target.value))} inputMode={cuenta.efectivo ? 'numeric' : 'text'} required /></label></div>}
        <div className="formulario"><label className="ancho">Nota<input name="nota" maxLength={300} placeholder="Opcional" /></label></div>
      </section>
      <div className="vender-pie"><span>{contado === null ? <>Según el libro <b>{fmt(cuenta.saldo)}</b></> : <>Contaste <b>{fmt(contado)}</b> <span className={Math.abs(dif) < 1 ? 'pos' : 'neg'}>{Math.abs(dif) < 1 ? 'Cuadra con el libro' : `${dif > 0 ? 'Sobran' : 'Faltan'} ${fmt(Math.abs(dif))}`}</span></>}</span>
        <button className="btn" disabled={enviando || !envio || contado === null}>{enviando ? 'Guardando…' : 'Guardar conteo'}</button></div>
      <Aviso e={estado} />
      <p className="muted">Guardar el conteo no cambia el saldo.</p>
    </form>
  );
}
