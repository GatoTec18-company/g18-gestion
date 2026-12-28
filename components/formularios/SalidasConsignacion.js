'use client';
import { useState } from 'react';

const cop = v => `$${new Intl.NumberFormat('es-CO').format(Math.round(v || 0))}`;
const num = v => { const n = Number(String(v ?? '').replace(/[^\d,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

// Tabla de la mercancía que la tienda tiene libre, por línea de entrega, para:
//  venta: cuánto vendió, a qué precio, descuento e impuesto · devolucion: cuánto devuelve y en qué estado
//  conteo: cuánto se contó (o qué seriales faltan) y si el faltante se asume o se cobra.
// Los nombres de los campos llevan el id de la línea: c_ cantidad, s_ seriales, p_ precio, d_ descuento,
// i_ impuesto, e_ estado físico, n_ nota, f_ físico, t_ tratamiento, x_ esperado.
export default function SalidasConsignacion({ lineas, modo }) {
  const [v, setV] = useState({});
  const val = (k, d = '') => v[k] ?? d;
  const set = (k, x) => setV(o => ({ ...o, [k]: x }));
  const marcados = id => Object.entries(v).filter(([k, x]) => k.startsWith(`s_${id}|`) && x).length;
  const cant = l => (l.maneja_serial ? marcados(l.linea_id) : num(val(`c_${l.linea_id}`)));

  const totalVenta = modo === 'venta' ? lineas.reduce((s, l) => {
    const c = cant(l); if (!c) return s;
    return s + c * num(val(`p_${l.linea_id}`, l.precio_sugerido ?? '')) - num(val(`d_${l.linea_id}`)) + num(val(`i_${l.linea_id}`));
  }, 0) : 0;
  const totalUnd = modo === 'conteo' ? 0 : lineas.reduce((s, l) => s + cant(l), 0);

  if (!lineas.length) return <p className="vacio ancho">No hay mercancía libre en la tienda.</p>;
  return (
    <div className="ancho tabla-cont salidas">
      <table className="tarjetas">
        <thead><tr>
          <th>Producto</th><th>Entrega</th><th className="n">{modo === 'conteo' ? 'Según sistema' : 'Libre'}</th>
          {modo === 'venta' && <><th>Vendidas</th><th>Precio de venta (und.)</th><th>Descuento</th><th>Impuesto</th><th className="n">Total</th></>}
          {modo === 'devolucion' && <><th>Devuelve</th><th>Estado físico</th><th>Nota</th></>}
          {modo === 'conteo' && <><th>Contado</th><th className="n">Diferencia</th><th>Faltante</th><th>Nota</th></>}
        </tr></thead>
        <tbody>{lineas.map(l => {
          const id = l.linea_id;
          const series = l.seriales_libres ?? [];
          const fisico = modo === 'conteo' ? (l.maneja_serial ? l.libre - marcados(id) : num(val(`f_${id}`, String(l.libre)))) : 0;
          const dif = fisico - l.libre;
          const c = cant(l);
          return (
            <tr key={id}>
              <td className="t-tit">{l.codigo} · {l.descripcion}<input type="hidden" name="linea" value={id} />
                {modo === 'conteo' && <input type="hidden" name={`x_${id}`} value={l.libre} />}</td>
              <td data-label="Entrega">{l.doc}</td><td className="n" data-label={modo === 'conteo' ? 'Según sistema' : 'Libre'}>{l.libre}</td>
              {modo !== 'conteo' && <td className="t-linea" data-label={modo === 'venta' ? 'Vendidas' : 'Devuelve'}>
                {l.maneja_serial
                  ? <div className="seriales">{series.map(s => (
                      <label key={s} className="mini"><input type="checkbox" name={`s_${id}`} value={s} checked={Boolean(v[`s_${id}|${s}`])}
                        onChange={e => set(`s_${id}|${s}`, e.target.checked)} style={{ width: 'auto' }} /> {s}</label>))}</div>
                  : <input name={`c_${id}`} inputMode="numeric" value={val(`c_${id}`)} onChange={e => set(`c_${id}`, e.target.value)} style={{ width: 70 }} placeholder="0" />}
              </td>}
              {modo === 'venta' && <>
                <td data-label="Precio de venta"><input name={`p_${id}`} inputMode="numeric" value={val(`p_${id}`, l.precio_sugerido ? String(l.precio_sugerido) : '')} onChange={e => set(`p_${id}`, e.target.value)} style={{ width: 110 }} /></td>
                <td data-label="Descuento"><input name={`d_${id}`} inputMode="numeric" value={val(`d_${id}`)} onChange={e => set(`d_${id}`, e.target.value)} style={{ width: 90 }} placeholder="0" /></td>
                <td data-label="Impuesto"><input name={`i_${id}`} inputMode="numeric" value={val(`i_${id}`)} onChange={e => set(`i_${id}`, e.target.value)} style={{ width: 90 }} placeholder="0" /></td>
                <td className="n" data-label="Total">{c ? cop(c * num(val(`p_${id}`, l.precio_sugerido ?? '')) - num(val(`d_${id}`)) + num(val(`i_${id}`))) : '—'}</td>
              </>}
              {modo === 'devolucion' && <>
                <td data-label="Estado"><select name={`e_${id}`} value={val(`e_${id}`, 'bueno')} onChange={e => set(`e_${id}`, e.target.value)}>
                  <option value="bueno">Buen estado</option><option value="averiado">Averiado</option><option value="incompleto">Incompleto</option></select></td>
                <td className="t-linea" data-label="Nota"><input name={`n_${id}`} maxLength={200} value={val(`n_${id}`)} onChange={e => set(`n_${id}`, e.target.value)} /></td>
              </>}
              {modo === 'conteo' && <>
                <td className="t-linea" data-label="Contado">{l.maneja_serial
                  ? <div className="seriales"><span className="muted">Marca los que faltan:</span>{series.map(s => (
                      <label key={s} className="mini"><input type="checkbox" name={`s_${id}`} value={s} checked={Boolean(v[`s_${id}|${s}`])}
                        onChange={e => set(`s_${id}|${s}`, e.target.checked)} style={{ width: 'auto' }} /> {s}</label>))}</div>
                  : <input name={`f_${id}`} inputMode="numeric" value={val(`f_${id}`, String(l.libre))} onChange={e => set(`f_${id}`, e.target.value)} style={{ width: 70 }} />}</td>
                <td data-label="Diferencia" className={`n ${dif < 0 ? 'neg' : dif > 0 ? 'pos' : ''}`}>{dif > 0 ? `+${dif}` : dif}</td>
                <td data-label="Faltante">{dif < 0 ? <select name={`t_${id}`} value={val(`t_${id}`, 'cobro')} onChange={e => set(`t_${id}`, e.target.value)}>
                  <option value="cobro">Se le cobra a la tienda</option><option value="ajuste">Lo asumimos (pérdida)</option></select> : <span className="muted">—</span>}</td>
                <td className="t-linea" data-label="Nota"><input name={`n_${id}`} maxLength={200} value={val(`n_${id}`)} onChange={e => set(`n_${id}`, e.target.value)} /></td>
              </>}
            </tr>);
        })}</tbody>
        {modo !== 'conteo' && <tfoot><tr><td colSpan={3}>Total</td><td>{totalUnd} und.</td>
          {modo === 'venta' && <><td /><td /><td /><td className="n">{cop(totalVenta)}</td></>}{modo === 'devolucion' && <><td /><td /></>}</tr></tfoot>}
      </table>
    </div>
  );
}
