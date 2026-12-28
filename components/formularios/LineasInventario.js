'use client';
import { useEffect, useRef, useState } from 'react';
import Icono from '@/components/ui/Icono';

const fmt = v => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.round(v))}`;
const plata = v => { const n = Number(String(v ?? '').replace(/[^\d,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const partir = s => String(s ?? '').split(/[\r\n,;]+/).map(x => x.trim()).filter(Boolean);
const vacia = () => ({ k: Math.random(), busca: '', id: '', cantidad: '', seriales: '', elegidos: [], costo: '', precio: '', nuevo: null, libre: false, enCero: false });
const nombre = p => `${p.descripcion} · ${p.codigo}`;

// Productos de una entrada, un traslado o una salida. Se busca por nombre o con el lector de código de barras.
export default function LineasInventario({ productos, tipo, costos = false, totalCompra = null, otra = null, libre = false, alSumar = null }) {
  const [filas, setFilas] = useState([vacia()]);
  const caja = useRef(null);
  useEffect(() => {                                            // al guardar bien, el formulario se limpia y queda un renglón vacío
    const form = caja.current?.closest('form'), limpiar = () => setFilas([vacia()]);
    form?.addEventListener('reset', limpiar);
    return () => form?.removeEventListener('reset', limpiar);
  }, []);
  const venta = tipo === 'venta', entra = tipo === 'entrada', porId = Object.fromEntries(productos.map(p => [p.id, p]));
  const poner = (k, x) => setFilas(fs => fs.map(f => (f.k === k ? { ...f, ...x } : f)));
  const buscar = (k, t) => {
    const b = t.trim().toUpperCase(), p = productos.find(p => nombre(p).toUpperCase() === b || p.codigo.toUpperCase() === b);
    poner(k, { busca: p ? nombre(p) : t, id: p?.id ?? '', elegidos: [], seriales: '', libre: false, ...(venta && { precio: p?.precio ? String(Math.round(p.precio)) : '' }) });
  };
  // En una venta, el producto con serial que no está contado se anota por cantidad
  const serial = f => (f.nuevo ? f.nuevo.maneja_serial : porId[f.id]?.serial && (!venta || porId[f.id].contado || porId[f.id].seriales.length > 0));
  const cant = f => (serial(f) ? (entra ? partir(f.seriales).length : f.elegidos.length) : Number(/^\d+$/.test(f.cantidad.trim()) ? f.cantidad : 0));
  const usadas = filas.filter(f => f.id || f.nuevo || f.busca.trim());
  const und = usadas.reduce((s, f) => s + cant(f), 0), suma = usadas.reduce((s, f) => s + cant(f) * plata(venta ? f.precio : f.costo), 0);
  useEffect(() => { alSumar?.(suma); }, [suma, alSumar]);
  const datos = usadas.map(f => (f.libre ? { libre: true, descripcion: f.busca, cantidad: f.cantidad, precio: f.precio } : { id: f.id || null, nuevo: f.nuevo && { ...f.nuevo, descripcion: f.busca }, cantidad: f.cantidad, seriales: entra ? partir(f.seriales) : f.elegidos, costo: f.costo, precio: f.precio, estaba_en_cero: f.enCero }));
  return (
    <div ref={caja} className="ancho lineas-inv" onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); }}>
      <input type="hidden" name="lineas" value={JSON.stringify(datos)} />
      <datalist id="lista-productos">{productos.map(p => <option key={p.id} value={nombre(p)} />)}</datalist>
      {filas.map((f, n) => {
        const p = porId[f.id], sinContar = p && (entra ? !p.contado && p.hay === 0 : otra && !p.contadoOtra && p.hayOtra === 0);
        return (
          <fieldset key={f.k} className="linea-inv">
            <label className="li-prod">Producto {n + 1}
              <input list={f.nuevo ? undefined : 'lista-productos'} value={f.busca} onChange={e => (f.nuevo || (f.libre && e.target.value) ? poner(f.k, { busca: e.target.value }) : buscar(f.k, e.target.value))} placeholder="Nombre o código de barras" maxLength={200} />
              {p && <small className="muted">{p.contado || p.hay > 0 ? `Hay ${p.hay} en la bodega` : venta ? 'Sin contar en la bodega: se anota, pero no se descuenta' : 'Sin contar en la bodega'}</small>}
              {f.libre && <small className="muted">No está en el catálogo: se vende, pero no descuenta de la bodega ni guarda costo</small>}
              {!p && !f.nuevo && !f.libre && f.busca.trim().length > 2 && (libre
                ? <small>No está en el catálogo. <button type="button" className="enlace" onClick={() => poner(f.k, { libre: true })}>Venderlo con ese nombre</button></small>
                : entra
                ? <small>No está en el catálogo. <button type="button" className="enlace" onClick={() => poner(f.k, { nuevo: { codigo: '', precio_ref: '', maneja_serial: false } })}>Crearlo como producto nuevo</button></small>
                : <small className="muted">Elige uno de la lista.</small>)}
            </label>
            {f.nuevo && <>
              <label>Código<input value={f.nuevo.codigo} onChange={e => poner(f.k, { nuevo: { ...f.nuevo, codigo: e.target.value } })} placeholder="Vacío = automático" maxLength={30} /></label>
              <label>Precio de venta<input value={f.nuevo.precio_ref} inputMode="numeric" onChange={e => poner(f.k, { nuevo: { ...f.nuevo, precio_ref: e.target.value } })} /></label>
              <label className="mini"><input type="checkbox" checked={f.nuevo.maneja_serial} onChange={e => poner(f.k, { nuevo: { ...f.nuevo, maneja_serial: e.target.checked } })} /> Maneja serial / IMEI</label>
            </>}
            {serial(f) ? (entra
              ? <label className="li-ser">Seriales o IMEI ({cant(f)})<textarea rows={2} value={f.seriales} onChange={e => poner(f.k, { seriales: e.target.value })} placeholder="Uno por renglón" /></label>
              : <div className="li-ser"><small className="muted">Marca los que salen ({f.elegidos.length} de {p.seriales.length})</small>
                {p.seriales.length === 0 ? <p className="muted">No hay unidades en la bodega.</p> : <div className="li-chips">{p.seriales.map(s => <label className="mini" key={s}><input type="checkbox" checked={f.elegidos.includes(s)} onChange={e => poner(f.k, { elegidos: e.target.checked ? [...f.elegidos, s] : f.elegidos.filter(x => x !== s) })} /> {s}</label>)}</div>}</div>)
              : <label className="li-cant">Cantidad<input value={f.cantidad} inputMode="numeric" onChange={e => poner(f.k, { cantidad: e.target.value })} />{!entra && p && (!venta || p.contado) && cant(f) > p.hay && <small className="neg">Solo hay {p.hay}</small>}</label>}
            {venta && <label>Precio de cada unidad<input value={f.precio} inputMode="numeric" onChange={e => poner(f.k, { precio: e.target.value })} />
              {totalCompra > 0 && usadas.length === 1 && cant(f) > 0 && Math.abs(plata(f.precio) * cant(f) - totalCompra) >= 1 && <small><button type="button" className="enlace" onClick={() => poner(f.k, { precio: String(Math.round(totalCompra / cant(f))) })}>Usar {fmt(totalCompra / cant(f))}: lo que costó la venta</button></small>}</label>}
            {entra && costos && <label>Costo de cada unidad<input value={f.costo} inputMode="numeric" onChange={e => poner(f.k, { costo: e.target.value })} placeholder={p?.costo ? fmt(p.costo) : ''} />
              {totalCompra > 0 && usadas.length === 1 && cant(f) > 0 && !f.costo && <small><button type="button" className="enlace" onClick={() => poner(f.k, { costo: String(Math.round(totalCompra / cant(f))) })}>Usar {fmt(totalCompra / cant(f))}: el total entre {cant(f)}</button></small>}</label>}
            {sinContar && <label className="mini li-cero"><input type="checkbox" checked={f.enCero} onChange={e => poner(f.k, { enCero: e.target.checked })} /> {entra ? 'Antes de esto no había ninguno en la bodega' : `En la bodega de ${otra} no había ninguno`}</label>}
            {filas.length > 1 && <button type="button" className="btn-sec li-quitar" onClick={() => setFilas(fs => fs.filter(x => x.k !== f.k))} aria-label={`Quitar producto ${n + 1}`}><Icono n="cerrar" /></button>}
          </fieldset>);
      })}
      <div className="li-pie"><button type="button" className="btn-sec" onClick={() => setFilas(fs => [...fs, vacia()])}>+ Otro producto</button>
        <span><b>{und}</b> {und === 1 ? 'unidad' : 'unidades'}{(venta || (entra && costos)) && suma > 0 && <> · {fmt(suma)}{totalCompra > 0 && Math.abs(suma - totalCompra) >= 1 && <span className="muted"> ({venta ? 'la venta fue por' : 'la compra costó'} {fmt(totalCompra)})</span>}</>}</span></div>
    </div>
  );
}
