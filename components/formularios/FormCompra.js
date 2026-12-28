'use client';
import { useCallback, useEffect, useState } from 'react';
import { comprimirCampo } from '@/lib/comprimir';
import { registrarCompra } from '@/servidor/proveedores';
import CamposDePago from './CamposDePago';
import LineasInventario from './LineasInventario';
import useEnvio from './useEnvio';

const fmt = v => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.round(v))}`;
const plata = v => { const n = Number(String(v ?? '').replace(/[^\d,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const prepararFoto = fd => comprimirCampo(fd, 'comprobante');

// Compra a un proveedor: qué llegó, a quién y cómo se paga
export default function FormCompra({ productos, proveedores, elegido, hoy, cuentas, bolsillos, bodega, puedePagar }) {
  const { estado, enviando, onSubmit } = useEnvio(registrarCompra, null, prepararFoto);
  const [prov, setProv] = useState(elegido ?? ''), [destino, setDestino] = useState(bodega ? 'mercancia' : 'otro'), [suma, setSuma] = useState(0), [otros, setOtros] = useState(''), [valor, setValor] = useState(''), [pago, setPago] = useState('debe'), [abono, setAbono] = useState(''), [envio, setEnvio] = useState('');
  useEffect(() => setEnvio(crypto.randomUUID()), []);          // un doble toque no la guarda dos veces
  const alSumar = useCallback(s => setSuma(s), []);
  const total = destino === 'mercancia' ? suma + plata(otros) : plata(valor), paga = pago === 'todo' ? total : pago === 'parte' ? plata(abono) : 0;
  return (
    <form onSubmit={onSubmit} className="vender compra">
      <input type="hidden" name="envio" value={envio} />
      <section className="caja"><h2>1. ¿A quién le compraste?</h2>
        <div className="formulario">
          <label>Proveedor<select name="proveedor_id" value={prov} onChange={e => setProv(e.target.value)} required>
            <option value="" disabled>Elegir…</option>{proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}<option value="nuevo">+ Proveedor nuevo…</option></select></label>
          {prov === 'nuevo' && <label>Nombre del proveedor<input name="proveedor_nuevo" required maxLength={120} /></label>}
          <label>N° de factura<input name="numero" maxLength={60} placeholder="Opcional" /></label>
          <label>Fecha de la factura<input type="date" name="fecha" defaultValue={hoy} max={hoy} required /></label>
        </div></section>
      <section className="caja"><h2>2. ¿Qué compraste?</h2>
        <div className="formulario">
          <label className="para-que">¿Para qué fue?<select name="destino" value={destino} onChange={e => setDestino(e.target.value)}>
            {bodega && <option value="mercancia">Mercancía: entra a la bodega</option>}<option value="pedido_cliente">Un pedido de un cliente</option><option value="activos">Equipos para el negocio</option><option value="otro">Otra cosa</option></select></label>
          {destino === 'mercancia' ? <>
            <LineasInventario productos={productos} tipo="entrada" costos alSumar={alSumar} />
            <label>Flete u otros cargos<input name="otros" value={otros} onChange={e => setOtros(e.target.value)} inputMode="numeric" placeholder="Opcional" /><small className="muted">Suma a la deuda, no al costo de cada producto</small></label>
          </> : <label>Valor de la factura<input name="monto" value={valor} onChange={e => setValor(e.target.value)} inputMode="numeric" required placeholder="0" /></label>}
        </div>
        {destino !== 'mercancia' && <p className="muted">No entra a la bodega: solo queda la deuda.</p>}</section>
      <section className="caja"><h2>3. ¿Cómo se paga?</h2>
        <div className="formulario">
          <label>Pago<select name="pago" value={pago} onChange={e => setPago(e.target.value)}>
            <option value="debe">Queda debiendo</option>{puedePagar && <><option value="todo">Se paga todo ahora</option><option value="parte">Se abona una parte</option></>}</select></label>
          {pago === 'parte' && <label>¿Cuánto se abona?<input name="abono" value={abono} onChange={e => setAbono(e.target.value)} inputMode="numeric" required /></label>}
          {pago !== 'debe' && <CamposDePago hoy={hoy} cuentas={cuentas} bolsillos={bolsillos} />}
          {pago !== 'todo' && <label>Vence<input type="date" name="fecha_vencimiento" /><small className="muted">La app te avisa antes</small></label>}
          <label className="ancho">Foto o PDF de la factura<input type="file" name="comprobante" accept="image/*,application/pdf" /></label>
          <label className="ancho">Nota<input name="observaciones" maxLength={300} placeholder="Opcional" /></label>
        </div></section>
      <div className="vender-pie"><span>Total <b>{fmt(total)}</b>{total > 0 && <small className="muted"> {paga > total ? 'El pago pasa del total' : paga >= total ? 'queda pagada' : `queda debiendo ${fmt(total - paga)}`}</small>}</span>
        <button className="btn" disabled={enviando || !envio || total <= 0 || paga > total || (pago === 'parte' && paga <= 0)}>{enviando ? 'Guardando…' : 'Guardar compra'}</button></div>
      {estado?.mensaje && <p role="status" className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p>}
    </form>
  );
}
