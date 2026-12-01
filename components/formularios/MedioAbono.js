'use client';
import { useState } from 'react';

const cop = n => `$${Math.round(n).toLocaleString('es-CO')}`;
const num = s => Number(String(s ?? '').replace(/[^\d]/g, '')) || 0;
const pct = v => String(Number(v)).replace('.', ',');

// Monto + medio de un abono de pedido: una cuenta (efectivo, bancos) o una entidad (Addi, Sumas Pay, tarjeta, cooperativa).
// Con entidad se muestra cuánto paga el cliente con la comisión encima (al pedido se le abona el valor sin comisión).
export default function MedioAbono({ cuentas, entidades, nombreMonto = 'monto', etiqueta = 'Monto', montoInicial = '', cuentaInicial, requerido = true }) {
  const [monto, setMonto] = useState(montoInicial ? num(montoInicial).toLocaleString('es-CO') : '');
  const [medio, setMedio] = useState(cuentaInicial ? `c:${cuentaInicial}` : cuentas[0] ? `c:${cuentas[0].id}` : '');
  const ent = medio.startsWith('e:') ? entidades.find(x => x.id === medio.slice(2)) : null;
  const valor = num(monto);
  const comision = ent ? Math.round(valor * Number(ent.comision) / 100) : 0;
  return <>
    <label>{etiqueta}<input name={nombreMonto} value={monto} inputMode="numeric" required={requerido} placeholder="0"
      onChange={e => { const d = num(e.target.value); setMonto(d ? d.toLocaleString('es-CO') : ''); }} /></label>
    <label>Medio de pago<select name="medio" value={medio} onChange={e => setMedio(e.target.value)}>
      <optgroup label="Entra a la caja">{cuentas.map(c => <option key={c.id} value={`c:${c.id}`}>{c.nombre}</option>)}</optgroup>
      {entidades.length > 0 && <optgroup label="Lo paga una entidad">{entidades.map(x => (
        <option key={x.id} value={`e:${x.id}`}>{x.nombre}{Number(x.comision) ? ` (+${pct(x.comision)} %)` : ''}</option>))}</optgroup>}
    </select></label>
    {ent && valor > 0 && (
      <p className="aviso ok ancho" style={{ margin: 0 }}>
        {comision > 0
          ? <>El cliente paga <b>{cop(valor + comision)}</b> con {ent.nombre}: {cop(valor)} del abono + {cop(comision)} de comisión ({pct(ent.comision)} %). Al pedido se le abonan {cop(valor)}.</>
          : <>Con {ent.nombre} no hay comisión: el cliente paga {cop(valor)}.</>}
        {' '}La plata la gira {ent.nombre} después: no entra a la caja hoy.
      </p>)}
  </>;
}
