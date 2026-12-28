'use client';
import { useCallback, useEffect, useState } from 'react';
import { registrarDevolucion } from '@/servidor/devoluciones';
import CamposDePago from './CamposDePago';
import LineasInventario from './LineasInventario';
import useEnvio from './useEnvio';

const fmt = v => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.round(v))}`;
const plata = v => { const n = Number(String(v ?? '').replace(/[^\d,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

// Cambio o devolución: qué trae el cliente, en qué estado y con qué se arregla
export default function FormDevolucion({ venta, lineas, productos, hoy, desde, cuentas, bolsillos, cuentasPago, puedePlata, porCobrar }) {
  const { estado, enviando, onSubmit } = useEnvio(registrarDevolucion);
  const [filas, setFilas] = useState(() => Object.fromEntries(lineas.map(l => [l.linea, { va: lineas.length === 1 && !l.seriales, cantidad: l.queda === 1 ? '1' : '', seriales: [], bueno: '', valor: null }])));
  const [modo, setModo] = useState(''), [nuevo, setNuevo] = useState(0), [forma, setForma] = useState('efectivo'), [envio, setEnvio] = useState('');
  useEffect(() => setEnvio(crypto.randomUUID()), []);
  const alSumar = useCallback(s => setNuevo(s), []);
  const poner = (k, x) => setFilas(fs => ({ ...fs, [k]: { ...fs[k], ...x } }));
  const cant = l => (l.seriales ? filas[l.linea].seriales.length : Number(/^\d+$/.test(filas[l.linea].cantidad.trim()) ? filas[l.linea].cantidad : 0));
  const valor = l => (filas[l.linea].valor === null ? cant(l) * l.precio : plata(filas[l.linea].valor));
  const trae = lineas.filter(l => filas[l.linea].va), total = trae.reduce((s, l) => s + valor(l), 0);
  const listas = trae.length > 0 && trae.every(l => cant(l) > 0 && cant(l) <= l.queda && filas[l.linea].bueno && valor(l) <= cant(l) * l.precio + 0.5);
  const diferencia = modo === 'cambio' ? nuevo - total : 0, devolver = modo === 'plata' ? total : Math.max(0, -diferencia), sinPermiso = devolver > 0 && !puedePlata;
  const datos = trae.map(l => ({ linea: l.linea, cantidad: String(cant(l)), seriales: filas[l.linea].seriales, valor: String(Math.round(valor(l))), bueno: filas[l.linea].bueno === 'si' }));
  const puede = listas && total > 0 && !sinPermiso && (modo === 'cambio' ? nuevo > 0 : modo === 'plata' || (modo === 'descontar' && total <= porCobrar + 0.5));
  return (
    <form onSubmit={onSubmit} className="vender compra">
      <input type="hidden" name="venta_id" value={venta} /><input type="hidden" name="envio" value={envio} /><input type="hidden" name="devueltos" value={JSON.stringify(datos)} />
      <section className="caja"><h2>1. ¿Qué devuelve el cliente?</h2>
        {lineas.map(l => { const f = filas[l.linea]; return (
          <fieldset key={l.linea} className="linea-inv devuelve">
            <label className="mini ancho"><input type="checkbox" checked={f.va} onChange={e => poner(l.linea, { va: e.target.checked })} /> <span><b>{l.descripcion}</b> <span className="muted">· {l.queda < l.cantidad ? `quedan ${l.queda} de ${l.cantidad}` : l.cantidad} × {fmt(l.precio)}</span></span></label>
            {f.va && <>
              {l.seriales ? <div className="li-ser"><small className="muted">¿Cuál devuelve?</small><div className="li-chips">{l.seriales.map(s => <label className="mini" key={s}><input type="checkbox" checked={f.seriales.includes(s)} onChange={e => poner(l.linea, { seriales: e.target.checked ? [...f.seriales, s] : f.seriales.filter(x => x !== s) })} /> {s}</label>)}</div></div>
                : <label className="li-cant">¿Cuántos?<input value={f.cantidad} inputMode="numeric" onChange={e => poner(l.linea, { cantidad: e.target.value })} />{cant(l) > l.queda && <small className="neg">Solo se pueden devolver {l.queda}</small>}</label>}
              <label>¿Cómo llegó?<select value={f.bueno} onChange={e => poner(l.linea, { bueno: e.target.value })}><option value="" disabled>Elegir…</option><option value="si">Bueno, a la bodega</option><option value="no">Dañado, no entra</option></select></label>
              <label>Se le reconoce<input value={f.valor ?? (cant(l) ? String(Math.round(cant(l) * l.precio)) : '')} inputMode="numeric" onChange={e => poner(l.linea, { valor: e.target.value })} />{valor(l) > cant(l) * l.precio + 0.5 && cant(l) > 0 && <small className="neg">Pagó {fmt(cant(l) * l.precio)}</small>}</label>
            </>}
          </fieldset>); })}
        <div className="formulario"><label className="ancho">¿Por qué lo devuelve?<input name="motivo" required maxLength={300} placeholder="Salió dañado, no era lo que quería…" /></label>
          <label>Fecha<input type="date" name="fecha" defaultValue={hoy} min={desde} max={hoy} required /></label></div></section>
      <section className="caja"><h2>2. ¿Qué quiere el cliente?</h2>
        <div className="formulario">
          <label className="para-que">Arreglo<select name="modo" value={modo} onChange={e => { setModo(e.target.value); setNuevo(0); }} required>
            <option value="" disabled>Elegir…</option><option value="cambio">Llevarse otro producto</option><option value="plata" disabled={!puedePlata}>Que se le devuelva la plata{puedePlata ? '' : ' (pídeselo a quien maneja la caja)'}</option>
            {porCobrar > 0 && <option value="descontar">Descontarlo de lo que falta por cobrar ({fmt(porCobrar)})</option>}</select></label>
          {modo === 'cambio' && <LineasInventario productos={productos} tipo="venta" libre alSumar={alSumar} />}
        </div>
        {modo === 'cambio' && nuevo > 0 && total > 0 && <p className={sinPermiso ? 'neg' : ''}>{Math.abs(diferencia) < 1 ? 'Queda en paz: vale lo mismo.' : diferencia > 0 ? <>El cliente paga <b>{fmt(diferencia)}</b> más.</> : <>Hay que devolverle <b>{fmt(-diferencia)}</b>.{sinPermiso && ' Eso lo registra quien maneja el Libro diario.'}</>}</p>}
        {modo === 'descontar' && total > porCobrar + 0.5 && <p className="neg">Solo faltan {fmt(porCobrar)} por cobrar de esta venta.</p>}
        {diferencia >= 1 && <div className="formulario"><label className="para-que">¿Cómo paga la diferencia?<select name="forma" value={forma} onChange={e => setForma(e.target.value)}><option value="efectivo">Efectivo</option>{cuentasPago.length > 0 && <><option value="transferencia">Transferencia</option><option value="tarjeta_debito">Tarjeta débito</option></>}</select></label>
          {forma !== 'efectivo' && <label>¿A qué cuenta?<select name="cuenta_pago" required defaultValue=""><option value="" disabled>Elegir…</option>{cuentasPago.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>}</div>}
        {devolver >= 1 && puedePlata && <div className="formulario"><CamposDePago hoy={hoy} cuentas={cuentas} bolsillos={bolsillos} sinFecha /></div>}
      </section>
      <div className="vender-pie"><span>Se le reconoce <b>{fmt(total)}</b></span><button className="btn" disabled={enviando || !envio || !puede}>{enviando ? 'Guardando…' : modo === 'cambio' ? 'Guardar cambio' : 'Guardar devolución'}</button></div>
      {estado?.mensaje && <p role="status" className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p>}
      <p className="muted">{devolver >= 1 ? 'La plata que se le devuelve queda sola como egreso en el Libro diario: no la anotes otra vez ni la restes del total del día.' : diferencia >= 1 ? 'La diferencia va en el total del día del Libro diario, como cualquier venta de contado.' : 'La venta original no cambia: lo devuelto se resta de las ventas el día en que lo devuelven.'}</p>
    </form>
  );
}
