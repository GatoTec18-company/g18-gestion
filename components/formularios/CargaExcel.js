'use client';
import { startTransition, useActionState, useEffect, useState } from 'react';
import { cop, num } from '@/lib/formato';
import { leerExcel } from '@/lib/excelLeer';
import { agregarEmpresa } from './useEnvio';

const NOMBRE = { codigo: 'Código', descripcion: 'Descripción', referencia: 'Referencia', maneja_serial: 'Maneja serial', costo: 'Costo', precio: 'Precio de venta', minimo: 'Mínimo', cantidad: 'Cantidad', seriales: 'Seriales' };

// Dos pasos: subir y revisar (no guarda nada), y confirmar.
export default function CargaExcel({ action, costos }) {
  const [estado, accion, enviando] = useActionState(action, null);
  const [archivo, setArchivo] = useState(null), [error, setError] = useState(null), [clave, setClave] = useState(0);
  const mandar = (filas, aplicar) => { const fd = agregarEmpresa(new FormData()); fd.set('filas', JSON.stringify(filas)); if (aplicar) fd.set('aplicar', 'si'); startTransition(() => accion(fd)); };
  const subir = async e => {
    const f = e.target.files[0]; setArchivo(null); setError(null);
    if (!f) return;
    try { const r = await leerExcel(f); setArchivo({ ...r, nombre: f.name }); mandar(r.filas, false); } catch (err) { setError(err.message || 'No pude leer el archivo.'); }
    setClave(k => k + 1);                                   // permite volver a subir el mismo archivo ya corregido
  };
  useEffect(() => { if (estado?.listo) setArchivo(null); }, [estado]);
  const r = archivo && !enviando ? estado?.revision : null;
  return <>
    <label className="btn btn-link subir-archivo">{enviando ? 'Un momento…' : 'Elegir archivo de Excel'}<input key={clave} type="file" accept=".xlsx,.csv,.xls" onChange={subir} disabled={enviando} /></label>
    {archivo && <p className="muted"><b>{archivo.nombre}</b> · columnas encontradas: {archivo.columnas.map(c => NOMBRE[c]).join(', ')}{archivo.columnas.includes('costo') && !costos && ' (el costo no se carga: no tienes ese permiso)'}</p>}
    {error && <p className="aviso error">{error}</p>}
    {!enviando && !error && estado?.mensaje && <p className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p>}
    {!enviando && !error && estado?.errores && <ul className="lista-errores">{estado.errores.map((x, i) => <li key={i}><b>Fila {x.fila}:</b> {x.mensaje}</li>)}</ul>}
    {r && <div className="revision-carga">
      <p><b>Esto es lo que va a pasar:</b> {r.nuevos} {r.nuevos === 1 ? 'producto nuevo' : 'productos nuevos'}, {r.cambian} con datos cambiados y {r.contados} contados ({num(r.unidades)} unidades). Todavía no se ha guardado nada.</p>
      <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Producto</th><th>Código</th><th className="n">Dice el sistema</th><th className="n">Queda en</th>{costos && <th className="n">Costo</th>}<th className="n">Precio de venta</th></tr></thead>
        <tbody>{r.filas.map(f => <tr key={f.fila}><td className="t-tit">{f.descripcion} {f.nuevo && <span className="chip verde">Nuevo</span>}</td><td data-label="Código">{f.codigo}</td><td className="n" data-label="Dice el sistema">{f.antes ?? 'sin contar'}</td>
          <td className="n" data-label="Queda en">{f.cantidad === null ? <span className="muted">no cambia</span> : <b>{num(f.cantidad)}</b>}</td>{costos && <td className="n" data-label="Costo">{cop(f.costo)}</td>}<td className="n" data-label="Precio de venta">{cop(f.precio)}</td></tr>)}</tbody></table></div>
      {r.nuevos + r.cambian + r.contados > 0 && r.filas.length === 200 && <p className="muted">Se muestran las primeras 200 filas; se guardan todas.</p>}
      <div className="conteo-pie"><button type="button" className="btn" onClick={() => mandar(archivo.filas, true)}>Confirmar y guardar</button><button type="button" className="btn-sec" onClick={() => setArchivo(null)}>Cancelar</button></div>
    </div>}
  </>;
}
