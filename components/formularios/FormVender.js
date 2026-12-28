'use client';
import { useCallback, useEffect, useState } from 'react';
import { vender } from '@/servidor/ventas';
import CamposCliente from './CamposCliente';
import LineasInventario from './LineasInventario';
import useEnvio from './useEnvio';

const fmt = v => `$${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Math.round(v))}`;
const plata = v => { const n = Number(String(v ?? '').replace(/[^\d,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const pagoNuevo = () => ({ k: Math.random(), medio: '', cuenta: '', monto: '' });

// Vender: qué se lleva, cómo paga y, si se quiere, quién es el cliente
export default function FormVender({ productos, hoy, cuentas, entidades, clientes, vendedores, eligeVendedor, revisaSolo }) {
  const { estado, enviando, onSubmit } = useEnvio(vender);
  const [total, setTotal] = useState(0), [pagos, setPagos] = useState([{ ...pagoNuevo(), medio: 'efectivo' }]), [vend, setVend] = useState(''), [envio, setEnvio] = useState('');
  useEffect(() => setEnvio(crypto.randomUUID()), []);          // identifica esta venta: un doble toque no la guarda dos veces
  const alSumar = useCallback(s => setTotal(s), []);
  const poner = (k, x) => setPagos(ps => ps.map(p => (p.k === k ? { ...p, ...x } : p)));
  const uno = pagos.length === 1, puesto = uno ? total : pagos.reduce((s, p) => s + plata(p.monto), 0), falta = total - puesto;
  const financia = pagos.some(p => p.medio.startsWith('e:'));
  const datos = pagos.map(p => (p.medio.startsWith('e:') ? { forma: 'financiada', entidad_id: p.medio.slice(2), monto: p.monto } : { forma: p.medio, cuenta_id: p.cuenta, monto: p.monto }));
  return (
    <form onSubmit={onSubmit} className="vender">
      <input type="hidden" name="envio" value={envio} /><input type="hidden" name="pagos" value={JSON.stringify(datos)} />
      <section className="caja"><h2>1. ¿Qué se lleva?</h2>
        <div className="formulario"><LineasInventario productos={productos} tipo="venta" libre alSumar={alSumar} /></div></section>
      <section className="caja"><h2>2. ¿Cómo paga?</h2>
        {pagos.map((p, i) => (
          <div className="formulario pago" key={p.k}>
            <label>{uno ? 'Forma de pago' : `Pago ${i + 1}`}<select value={p.medio} required onChange={e => poner(p.k, { medio: e.target.value, cuenta: '' })}>
              <option value="" disabled>Elegir…</option>
              <optgroup label="Paga ya"><option value="efectivo">Efectivo</option>{cuentas.length > 0 && <><option value="transferencia">Transferencia</option><option value="tarjeta_debito">Tarjeta débito</option></>}</optgroup>
              {entidades.length > 0 && <optgroup label="La entidad paga después">{entidades.map(x => <option key={x.id} value={`e:${x.id}`}>{x.nombre}</option>)}</optgroup>}</select></label>
            {['transferencia', 'tarjeta_debito'].includes(p.medio) && <label>¿A qué cuenta?<select value={p.cuenta} required onChange={e => poner(p.k, { cuenta: e.target.value })}>
              <option value="" disabled>Elegir…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>}
            {!uno && <label>Valor<input value={p.monto} inputMode="numeric" required onChange={e => poner(p.k, { monto: e.target.value })} />
              {falta !== 0 && plata(p.monto) + falta > 0 && <small><button type="button" className="enlace" onClick={() => poner(p.k, { monto: String(Math.round(plata(p.monto) + falta)) })}>Poner {fmt(plata(p.monto) + falta)}</button></small>}</label>}
            {!uno && <button type="button" className="btn-sec quitar" onClick={() => setPagos(ps => ps.filter(x => x.k !== p.k))}>Quitar</button>}
          </div>))}
        {pagos.length < 6 && <button type="button" className="btn-sec" onClick={() => setPagos(ps => [...ps.map(p => (uno ? { ...p, monto: '' } : p)), pagoNuevo()])}>{uno ? '+ Paga con dos o más formas' : '+ Otra forma de pago'}</button>}
        {!uno && total > 0 && <p className={Math.abs(falta) < 1 ? 'pos' : 'neg'}>{Math.abs(falta) < 1 ? 'Los pagos cuadran con la venta.' : falta > 0 ? `Faltan ${fmt(falta)} por repartir.` : `Los pagos se pasan por ${fmt(-falta)}.`}</p>}
        {financia && <div className="formulario"><label>N° de aprobación / ID del crédito<input name="referencia" maxLength={80} placeholder="Del voucher o del crédito" /></label>
          <label>Canal<input name="detalle" maxLength={80} placeholder="Tienda física, marketplace…" /></label></div>}
      </section>
      <section className="caja"><h2>3. Cliente y datos de la venta</h2>
        <div className="formulario">
          <CamposCliente clientes={clientes} obligatorio={financia} />
          {eligeVendedor && <label>Vendedor<select name="vendedor" value={vend} onChange={e => setVend(e.target.value)}>
            <option value="">Sin indicar</option>{vendedores.map(v => <option key={v} value={v}>{v}</option>)}<option value="nuevo">+ Vendedor nuevo…</option></select></label>}
          {vend === 'nuevo' && <label>Nombre del vendedor<input name="vendedor_nuevo" required /></label>}
          <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} required /></label>
          <label>N° de factura<input name="numero_factura" maxLength={40} placeholder="Opcional" /></label>
          <label className="ancho">Nota<input name="observaciones" maxLength={300} placeholder="Opcional. Sale en el recibo" /></label>
        </div></section>
      <div className="vender-pie"><span>Total <b>{fmt(total)}</b></span><button className="btn" disabled={enviando || !envio || total <= 0 || Math.abs(falta) >= 1}>{enviando ? 'Guardando…' : 'Guardar venta'}</button></div>
      {estado?.mensaje && <p role="status" className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p>}
      <p className="muted">{financia ? `Lo que paga la entidad queda por cobrar en Seguimiento de ventas${revisaSolo ? '' : ', pendiente de que el administrador lo confirme'}. ` : ''}Lo que paga de contado no se suma solo a la caja: va en el total del día del Libro diario, como siempre.</p>
    </form>
  );
}
