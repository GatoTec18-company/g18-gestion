'use client';
import { useState } from 'react';
import { cerrarDia } from '@/servidor/libro';
import useEnvio from './useEnvio';

const fmt = v => `$${Math.round(v).toLocaleString('es-CO')}`;
const num = s => Number(String(s ?? '').replace(/[^\d]/g, '')) || 0;
const escribir = v => (v ? Math.round(v).toLocaleString('es-CO') : '0');

// Una fila por cuenta: lo que suma la app, lo que entró de verdad y la diferencia
export default function FormCierreDia({ fecha, filas }) {
  const { estado, enviando, onSubmit } = useEnvio(cerrarDia);
  const [v, setV] = useState(() => Object.fromEntries(filas.map(c => [c.id, escribir(c.libro ?? c.propuesto)])));
  const poner = (id, x) => setV(o => ({ ...o, [id]: x }));
  const total = filas.reduce((s, c) => s + num(v[c.id]), 0), hay = filas.some(c => c.libro !== null);
  return (
    <form onSubmit={onSubmit} className="cierre-dia">
      <input type="hidden" name="fecha" value={fecha} />
      {filas.map(c => {
        const dif = num(v[c.id]) - c.propuesto, efectivo = ['efectivo', 'caja_menor'].includes(c.tipo);
        const partes = [['venta', 'Ventas de contado'], ['abono', 'Abonos de pedidos'], ['entidad', 'Pagos de entidades']].filter(([k]) => c[k] > 0);
        return (
          <div className="cierre-fila" key={c.id}>
            <input type="hidden" name="cuenta" value={c.id} /><input type="hidden" name={`antes_${c.id}`} value={c.libro ?? 0} />
            <div><h3>{c.nombre}</h3>
              {partes.length ? <dl>{partes.map(([k, t]) => <div key={k}><dt>{t}</dt><dd>{fmt(c[k])}</dd></div>)}</dl> : <p className="muted">Nada registrado este día.</p>}</div>
            <div className="cierre-app"><span className="muted">Según la app</span><b>{fmt(c.propuesto)}</b></div>
            <label>Lo que entró de verdad<input name={`valor_${c.id}`} value={v[c.id]} inputMode="numeric" required onChange={e => poner(c.id, e.target.value)} /></label>
            <p className="cierre-dif">
              {dif === 0 ? <span className="pos">Coincide con lo registrado.</span>
                : dif > 0 ? <span>Hay {fmt(dif)} más que lo registrado: ventas que no pasaron por Vender.</span>
                  : <span className="neg">Faltan {fmt(-dif)} frente a lo registrado.</span>}
              {dif !== 0 && c.propuesto > 0 && <> <button type="button" className="enlace" onClick={() => poner(c.id, escribir(c.propuesto))}>Poner {fmt(c.propuesto)}</button></>}
              {num(v[c.id]) !== (c.libro ?? 0) && <span className="muted"> Sin guardar todavía.</span>}
              {efectivo && c.salio > 0 && <span className="muted"> Ese día salieron {fmt(c.salio)} de aquí: si cuentas la caja, súmalos.</span>}
            </p>
          </div>);
      })}
      <div className="vender-pie"><span>Total del día <b>{fmt(total)}</b></span><button className="btn" disabled={enviando}>{enviando ? 'Guardando…' : hay ? 'Actualizar el total' : 'Confirmar el total'}</button></div>
      {estado?.mensaje && <p role="status" className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p>}
    </form>
  );
}
