'use client';
import { useState } from 'react';
import FormAccion from './FormAccion';
import { cancelarPedido } from '@/servidor/pedidos';
import { MOTIVOS_CANCELACION } from '@/lib/cancelacion';

const cop = n => `$${Math.round(n).toLocaleString('es-CO')}`;

// Cancelar un pedido: motivo y, si el cliente abonó, qué pasa con esa plata
export default function CancelarPedido({ pedido, abonado, puedeDevolver, cuentas, bolsillos, cuentaInicial, hoy, compraActiva }) {
  const [motivo, setMotivo] = useState('');
  const [destino, setDestino] = useState(abonado > 0 ? (puedeDevolver ? 'devuelto' : 'saldo_favor') : '');
  return (
    <FormAccion action={cancelarPedido} boton="Cancelar pedido" limpiar={false}
      confirmar="¿Cancelar este pedido? Se quita de los pedidos abiertos y de las alertas.">
      <input type="hidden" name="pedido_id" value={pedido} />
      <label>Motivo<select name="motivo" value={motivo} onChange={e => setMotivo(e.target.value)} required>
        <option value="" disabled>Elegir…</option>
        {Object.entries(MOTIVOS_CANCELACION).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      <label className="ancho">{motivo === 'otro' ? 'Cuál fue el motivo' : 'Nota (opcional)'}
        <input name="nota" required={motivo === 'otro'} maxLength={300} placeholder="Ej. Amazon canceló la orden por falta de inventario" /></label>
      {abonado > 0 && <>
        <label className="ancho">El cliente abonó {cop(abonado)}: ¿qué pasa con esa plata?
          <select name="destino" value={destino} onChange={e => setDestino(e.target.value)}>
            {puedeDevolver && <option value="devuelto">Se le devuelve (sale de la caja)</option>}
            <option value="saldo_favor">Queda como saldo a favor del cliente (para otro pedido)</option>
            <option value="retenido">La tienda se queda con el abono (no se devuelve)</option>
          </select></label>
        {destino === 'devuelto' && <>
          <label>Valor devuelto<input name="monto" defaultValue={Math.round(abonado).toLocaleString('es-CO')} inputMode="numeric" required /></label>
          <label>Fecha<input type="date" name="fecha" defaultValue={hoy} required /></label>
          <label>Sale de<select name="cuenta_id" defaultValue={cuentaInicial}>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
          <label>Bolsillo<select name="bolsillo_id" defaultValue={bolsillos[0]?.id} required>
            {bolsillos.map(b => <option key={b.id} value={b.id}>{b.codigo} · {b.nombre}</option>)}</select></label>
        </>}
      </>}
      {compraActiva && <p className="aviso ancho" style={{ margin: 0 }}>Este pedido tiene una compra en {compraActiva}. Recuerda cancelarla o devolverla en la tienda: la cancelación del pedido no la cancela.</p>}
    </FormAccion>
  );
}
