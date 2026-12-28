'use client';
import { useEffect, useState } from 'react';
import useEnvio from './useEnvio';

const NORM = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const lista = s => String(s ?? '').split(/[\r\n,;]+/).filter(x => x.trim());

// Conteo físico: un renglón por producto. Lo que queda vacío no se cuenta ni se cambia.
export default function ConteoBodega({ action, productos, costos }) {
  const [v, setV] = useState({}), [buscar, setBuscar] = useState(''), [soloFaltan, setSoloFaltan] = useState(false);
  const { estado, enviando, onSubmit } = useEnvio(action);
  useEffect(() => { if (estado?.ok) setV({}); }, [estado]);
  const poner = (id, k, x) => setV(a => ({ ...a, [id]: { ...a[id], [k]: x } }));
  const contado = p => { const x = v[p.id] ?? {}; return p.serial ? (x.ninguno ? 0 : lista(x.s).length || null) : (/^\d{1,6}$/.test((x.c ?? '').trim()) ? Number(x.c) : null); };
  const listos = productos.filter(p => contado(p) !== null), difieren = listos.filter(p => contado(p) !== p.hay).length;
  const b = NORM(buscar);
  const visible = p => (!b || NORM(`${p.codigo} ${p.descripcion} ${p.referencia ?? ''}`).includes(b)) && (!soloFaltan || !p.contado);
  return (
    <form onSubmit={onSubmit} onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); }}>
      <div className="filtros-form"><label>Buscar<input value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Nombre o código de barras" /></label>
        <label className="mini"><input type="checkbox" checked={soloFaltan} onChange={e => setSoloFaltan(e.target.checked)} style={{ width: 'auto' }} /> Solo los que nunca he contado</label></div>
      {!productos.some(visible) && <p className="vacio">Ningún producto coincide.</p>}
      <div className="tabla-cont"><table className="tarjetas">
        <thead><tr><th>Producto</th><th className="n">Dice el sistema</th><th>Contaste</th>{costos && <th>Costo de lo que entra</th>}<th className="n">Diferencia</th></tr></thead>
        <tbody>{productos.map(p => {
          const x = v[p.id] ?? {}, c = contado(p), dif = c === null ? null : c - p.hay;
          return (
            <tr key={p.id} hidden={!visible(p)}>
              <td className="t-tit"><b>{p.descripcion}</b><div className="muted">{p.codigo}{p.referencia ? ` · ${p.referencia}` : ''}</div></td>
              <td className="n" data-label="Dice el sistema">{p.contado ? <>{p.hay}<div className="muted">contado el {p.contado}</div></> : <span className="muted">sin contar</span>}</td>
              <td data-label="Contaste"><input type="hidden" name={`v_${p.id}`} value={p.hay} />
                {p.serial ? <div className="conteo-serial">
                  <textarea name={`s_${p.id}`} rows={2} value={x.ninguno ? '' : x.s ?? ''} disabled={x.ninguno} onChange={e => poner(p.id, 's', e.target.value)} placeholder="Un serial o IMEI por renglón" aria-label={`Seriales de ${p.descripcion}`} />
                  {x.ninguno && <input type="hidden" name={`s_${p.id}`} value="" />}
                  <label className="mini"><input type="checkbox" name={`n_${p.id}`} checked={!!x.ninguno} onChange={e => poner(p.id, 'ninguno', e.target.checked)} style={{ width: 'auto' }} /> No hay ninguno</label>
                  {p.seriales.length > 0 && !x.ninguno && !x.s && <button type="button" className="btn-sec" onClick={() => poner(p.id, 's', p.seriales.join('\n'))}>Traer los {p.seriales.length} que dice el sistema</button>}
                </div> : <input name={`c_${p.id}`} value={x.c ?? ''} onChange={e => poner(p.id, 'c', e.target.value)} inputMode="numeric" className="conteo-num" aria-label={`Cantidad de ${p.descripcion}`} />}</td>
              {costos && <td data-label="Costo de lo que entra"><input name={`k_${p.id}`} value={x.k ?? ''} onChange={e => poner(p.id, 'k', e.target.value)} inputMode="numeric" className="conteo-costo" placeholder={p.costo ? new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(p.costo) : 'Falta'} aria-label={`Costo de ${p.descripcion}`} /></td>}
              <td className={`n ${dif > 0 ? 'pos' : dif < 0 ? 'neg' : ''}`} data-label="Diferencia">{dif === null ? '—' : dif === 0 ? 'Cuadra' : `${dif > 0 ? '+' : '−'}${Math.abs(dif)}`}</td>
            </tr>);
        })}</tbody>
      </table></div>
      <label className="conteo-nota">Nota<input name="nota" maxLength={200} placeholder="Opcional: quién ayudó a contar, qué faltó…" /></label>
      <div className="conteo-pie">
        <span>{listos.length} {listos.length === 1 ? 'producto contado' : 'productos contados'}{difieren > 0 && ` · ${difieren} con diferencia`}</span>
        <button className="btn" disabled={enviando || !listos.length}>{enviando ? 'Guardando…' : 'Guardar conteo'}</button></div>
      {estado?.mensaje && <p className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p>}
    </form>
  );
}
