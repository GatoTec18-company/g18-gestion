'use client';
import Icono from '@/components/ui/Icono';
import { useState } from 'react';

const cop = v => (v ? `$${new Intl.NumberFormat('es-CO').format(Math.round(v))}` : '—');
const num = v => { const n = Number(String(v ?? '').replace(/[^\d,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const vacia = () => ({ k: Math.random(), producto_id: '', cantidad: '1', costo: '', pactado: '', sugerido: '', seriales: '', bodega_id: '' });

// Líneas de una entrega en consignación. Cada renglón manda los seis campos (aunque vayan vacíos)
// para que el servidor los lea en orden con getAll().
export default function LineasEntrega({ productos, iniciales = [], bodegas = [] }) {
  const [filas, setFilas] = useState(iniciales.length ? iniciales.map(l => ({ ...l, k: Math.random() })) : [vacia()]);
  const porId = Object.fromEntries(productos.map(p => [p.id, p]));
  const cambiar = (k, campo, valor) => setFilas(fs => fs.map(f => {
    if (f.k !== k) return f;
    const n = { ...f, [campo]: valor };
    if (campo === 'producto_id' && porId[valor]) {          // al elegir el producto trae su costo y precio de referencia
      const p = porId[valor];
      if (!f.costo && p.costo_ref) n.costo = String(p.costo_ref);
      if (!f.sugerido && p.precio_ref) n.sugerido = String(p.precio_ref);
      n.bodega_id = (bodegas.find(b => p.hay?.[b.id] > 0) ?? bodegas[0])?.id ?? '';   // la bodega donde sí hay
    }
    return n;
  }));
  const cant = f => (porId[f.producto_id]?.maneja_serial ? f.seriales.split(/[\r\n,;]+/).filter(s => s.trim()).length : num(f.cantidad));
  const und = filas.reduce((s, f) => s + (f.producto_id ? cant(f) : 0), 0);
  const total = filas.reduce((s, f) => s + (f.producto_id ? cant(f) * num(f.pactado) : 0), 0);

  return (
    <div className="ancho lineas-entrega">
      <table className="tarjetas">
        <thead><tr><th>Producto</th><th>Cantidad / seriales</th><th>Costo unitario</th><th>Precio pactado</th><th>Precio sugerido</th><th className="n">Subtotal pactado</th><th /></tr></thead>
        <tbody>
          {filas.map(f => {
            const p = porId[f.producto_id], b = f.bodega_id || bodegas[0]?.id || '', hay = p?.hay?.[b];
            return (
              <tr key={f.k}>
                <td className="t-tit"><select name="producto_id" value={f.producto_id} onChange={e => cambiar(f.k, 'producto_id', e.target.value)}>
                  <option value="">Elige…</option>
                  {productos.map(x => <option key={x.id} value={x.id}>{x.codigo} · {x.descripcion}{x.referencia ? ` (${x.referencia})` : ''}{x.empresa ? ` — ${x.empresa}` : ''}</option>)}</select>
                  {bodegas.length > 1 && p ? <label className="sale-de">Sale de la bodega de <select name="bodega_id" value={b} onChange={e => cambiar(f.k, 'bodega_id', e.target.value)}>{bodegas.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label> : <input type="hidden" name="bodega_id" value={b} />}
                  {p && (hay == null ? <small className="muted">Sin contar en la bodega: no se descuenta</small> : <small className={cant(f) > hay ? 'neg' : 'muted'}>{hay === 1 ? 'Hay 1' : `Hay ${hay}`} en la bodega</small>)}</td>
                <td data-label="Cantidad">
                  <input name="cantidad" type={p?.maneja_serial ? 'hidden' : 'text'} inputMode="numeric" value={p?.maneja_serial ? '' : f.cantidad}
                    onChange={e => cambiar(f.k, 'cantidad', e.target.value)} style={{ width: 70 }} />
                  {p?.maneja_serial
                    ? <textarea name="seriales" rows={2} value={f.seriales} placeholder="Un serial o IMEI por renglón" onChange={e => cambiar(f.k, 'seriales', e.target.value)} />
                    : <input type="hidden" name="seriales" value="" />}
                  {p?.maneja_serial && <div className="muted">{cant(f)} und.</div>}
                </td>
                <td data-label="Costo"><input name="costo" inputMode="numeric" value={f.costo} onChange={e => cambiar(f.k, 'costo', e.target.value)} style={{ width: 110 }} /></td>
                <td data-label="Pactado"><input name="pactado" inputMode="numeric" value={f.pactado} onChange={e => cambiar(f.k, 'pactado', e.target.value)} style={{ width: 110 }} placeholder="Nos paga" /></td>
                <td data-label="Sugerido"><input name="sugerido" inputMode="numeric" value={f.sugerido} onChange={e => cambiar(f.k, 'sugerido', e.target.value)} style={{ width: 110 }} placeholder="Opcional" /></td>
                <td className="n" data-label="Subtotal">{f.producto_id ? cop(cant(f) * num(f.pactado)) : '—'}</td>
                <td>{filas.length > 1 && <button type="button" className="btn-sec" onClick={() => setFilas(fs => fs.filter(x => x.k !== f.k))} title="Quitar línea"><Icono n="cerrar" /></button>}</td>
              </tr>);
          })}
        </tbody>
        <tfoot><tr><td><button type="button" className="btn-sec" onClick={() => setFilas(fs => [...fs, vacia()])}>+ Agregar producto</button></td>
          <td><b>{und} und.</b></td><td /><td /><td /><td className="n"><b>{cop(total)}</b></td><td /></tr></tfoot>
      </table>
      {productos.length === 0 && <p className="aviso error">No hay productos activos en el catálogo. Créalos primero en la pestaña Productos.</p>}
    </div>
  );
}
