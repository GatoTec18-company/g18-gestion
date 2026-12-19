'use client';
import { useEffect, useState } from 'react';
import useEnvio from './useEnvio';
import { comprimirCampo } from '@/lib/comprimir';
import { registrarPagoNuestro, tiendaMarcarVendidos, tiendaReportarPago } from '@/servidor/consignacion';

const cop = n => `$${Math.round(Number(n)).toLocaleString('es-CO')}`;
const fecha = f => (f ? String(f).slice(0, 10).split('-').reverse().join('/') : '');
export const ESTADOS_CONS = {
  en_tienda: ['En la tienda', 'azul'], vendido: ['Vendida · por pagar', 'ambar'], pago_reportado: ['Pago por verificar', 'ambar'],
  pagado: ['Pagada', 'verde'], devuelto: ['Devuelta', 'gris'],
};
const MEDIOS = ['Transferencia', 'Nequi', 'Daviplata', 'Efectivo', 'Consignación bancaria', 'Otro'];
const prepararFoto = fd => comprimirCampo(fd, 'archivo');

function Aviso({ estado }) {
  return estado?.mensaje ? <p className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p> : null;
}

// Tabla de unidades con casillas para marcar varias y actuar sobre ellas.
// modo 'tienda': la tienda marca vendidas o reporta un pago. modo 'nosotros': registramos un pago recibido en persona.
// extras: { [id]: elemento } con las acciones e historial de cada fila (los arma la página).
export default function UnidadesConsignacion({ items, modo, extras = {}, consignatarioId, destinos = [], hoy }) {
  const [sel, setSel] = useState([]);
  const elegibles = items.filter(i => ['en_tienda', 'vendido'].includes(i.estado));
  const marcadas = elegibles.filter(i => sel.includes(i.id));
  const total = marcadas.reduce((s, i) => s + Number(i.costo), 0);
  const soloEnTienda = marcadas.length > 0 && marcadas.every(i => i.estado === 'en_tienda');
  const alternar = id => setSel(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));

  const vendidas = useEnvio(tiendaMarcarVendidos);
  const pago = useEnvio(modo === 'tienda' ? tiendaReportarPago : registrarPagoNuestro, null, modo === 'tienda' ? prepararFoto : undefined);
  // Si salió bien, se desmarcan (el aviso se sigue viendo)
  useEffect(() => { if (vendidas.estado?.ok) setSel([]); }, [vendidas.estado]);
  useEffect(() => { if (pago.estado?.ok) setSel([]); }, [pago.estado]);
  const ocultos = marcadas.map(i => <input key={i.id} type="hidden" name="item" value={i.id} />);

  return (
    <>
      <div className="tabla-cont"><table className="tarjetas">
        <thead><tr>
          <th style={{ width: 32 }}>{elegibles.length > 0 && <input type="checkbox" aria-label="Marcar todas" checked={sel.length > 0 && sel.length === elegibles.length}
            onChange={e => setSel(e.target.checked ? elegibles.map(i => i.id) : [])} style={{ width: 'auto' }} />}</th>
          <th>Producto</th><th>Llegó a la tienda</th><th>Estado</th>
          <th className="n">{modo === 'tienda' ? 'Nos pagas' : 'Se la dejamos en'}</th><th className="n">Nuestro precio de venta</th><th />
        </tr></thead>
        <tbody>{items.map(i => {
          const [txt, tono] = ESTADOS_CONS[i.estado];
          const puede = ['en_tienda', 'vendido'].includes(i.estado);
          return (
            <tr key={i.id} className={['pagado', 'devuelto'].includes(i.estado) ? 'muted-suave' : ''}>
              <td>{puede && <input type="checkbox" aria-label={`Marcar ${i.producto}`} checked={sel.includes(i.id)} onChange={() => alternar(i.id)} style={{ width: 'auto' }} />}</td>
              <td className="t-tit"><b>{i.producto}</b>{i.referencia && <div className="muted">Ref. {i.referencia}</div>}{i.nota && <div className="muted">{i.nota}</div>}</td>
              <td className="nw" data-label="Llegó">{fecha(i.enviado_en)}</td>
              <td data-label="Estado"><span className={`chip ${tono}`}>{txt}</span>
                {i.vendido_en && i.estado !== 'en_tienda' && <div className="muted">vendida el {fecha(i.vendido_en)}</div>}
                {i.devuelto_en && i.estado === 'devuelto' && <div className="muted">el {fecha(i.devuelto_en)}</div>}</td>
              <td className="n t-mon" data-label={modo === 'tienda' ? 'Nos pagas' : 'Se la dejamos en'}><b>{cop(i.costo)}</b></td>
              <td className="n" data-label="Nuestro precio">{i.precio_venta ? cop(i.precio_venta) : '—'}</td>
              <td className="t-acc">{extras[i.id]}</td>
            </tr>);
        })}</tbody>
      </table></div>

      {elegibles.length > 0 && (
        <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'var(--marca-claro)' }}>
          <p style={{ margin: '0 0 8px' }}>{marcadas.length === 0 ? 'Marca las unidades en la tabla para actuar sobre ellas.'
            : <>Marcadas: <b>{marcadas.length}</b> · {modo === 'tienda' ? 'a pagarnos' : 'valor'}: <b>{cop(total)}</b></>}</p>
          {marcadas.length === 0 && <><Aviso estado={vendidas.estado} /><Aviso estado={pago.estado} /></>}
          {marcadas.length > 0 && <div className="dos">
            {modo === 'tienda' && soloEnTienda && (
              <form onSubmit={vendidas.onSubmit}>
                {ocultos}
                <div className="formulario">
                  <label>Fecha de la venta<input type="date" name="fecha" defaultValue={hoy} /></label>
                  <div><button className="btn" disabled={vendidas.enviando}>{vendidas.enviando ? 'Guardando…' : `Marcar ${marcadas.length === 1 ? 'vendida' : 'vendidas'}`}</button></div>
                </div>
                <p className="muted">Quedan “por pagar” hasta que nos reportes el pago.</p>
                <Aviso estado={vendidas.estado} />
              </form>)}
            <form onSubmit={pago.onSubmit}>
              {ocultos}
              {modo === 'nosotros' && <input type="hidden" name="consignatario_id" value={consignatarioId} />}
              <div className="formulario">
                <label>Fecha del pago<input type="date" name="fecha" defaultValue={hoy} required /></label>
                <label>Cómo {modo === 'tienda' ? 'pagaste' : 'pagó'}<select name="medio" required defaultValue="">
                  <option value="" disabled>Elige…</option>{MEDIOS.map(m => <option key={m}>{m}</option>)}</select></label>
                {modo === 'tienda' ? <>
                  <label>N° de referencia (opcional)<input name="referencia" maxLength={80} placeholder="Ej. número de la transferencia" /></label>
                  <label>Foto del comprobante (opcional)<input type="file" name="archivo" accept="image/*,application/pdf" /></label>
                  <label className="ancho">Nota (opcional)<input name="nota" maxLength={200} /></label>
                </> : (
                  <label className="ancho">¿Dónde entró la plata?<select name="destino" defaultValue={destinos[0]?.[0] ?? 'fuera'}>
                    {destinos.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    <option value="fuera">No registrar en el Libro diario (ya está o se anota aparte)</option></select></label>)}
                <div><button className="btn" disabled={pago.enviando}>{pago.enviando ? 'Guardando…' : modo === 'tienda' ? `Reportar pago de ${cop(total)}` : `Registrar pago de ${cop(total)}`}</button></div>
              </div>
              <p className="muted">{modo === 'tienda' ? 'Nosotros lo verificamos; mientras tanto queda “pago por verificar”.'
                : 'Queda verificado de una vez y las unidades quedan pagadas.'}</p>
              <Aviso estado={pago.estado} />
            </form>
          </div>}
        </div>)}
    </>
  );
}
