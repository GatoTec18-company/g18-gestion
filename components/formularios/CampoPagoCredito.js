'use client';
import { useEffect, useRef, useState } from 'react';

const cop = n => `$${Math.round(n).toLocaleString('es-CO')}`;

// Tasa del periodo → tasa mensual (la anual se toma como efectiva anual, como la dan los bancos en Colombia)
function tasaMensual(c) {
  if (c?.tasa == null) return null;
  const t = Number(c.tasa) / 100;
  return c.tasa_periodo === 'anual' ? Math.pow(1 + t, 1 / 12) - 1 : t;
}

// Elegir el crédito que se paga y cuánto de ese pago fue interés (lo demás baja la deuda).
export default function CampoPagoCredito({ creditos, inicial = '', interesInicial = '' }) {
  const ref = useRef(null);
  const [sel, setSel] = useState(inicial ?? '');
  useEffect(() => {
    const f = ref.current?.closest('form');
    const limpiar = () => setSel('');
    f?.addEventListener('reset', limpiar);
    return () => f?.removeEventListener('reset', limpiar);
  }, []);
  const c = creditos.find(x => x.id === sel);
  const tm = tasaMensual(c);
  const sugerido = tm && c.saldo > 0 ? Math.round(c.saldo * tm) : null;
  return <>
    <label ref={ref}>Pago de crédito / banco<select name="credito_id" value={sel} onChange={e => setSel(e.target.value)}>
      <option value="">—</option>
      {creditos.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
    {c && <label>De esto, intereses
      <input name="interes" inputMode="numeric" defaultValue={interesInicial ?? ''} key={sel}
        placeholder={sugerido ? `≈ ${Math.round(sugerido).toLocaleString('es-CO')}` : 'Lo que dice el extracto'} />
      <small className="muted">{sugerido ? `Sugerido por la tasa: ${cop(sugerido)} (saldo ${cop(c.saldo)}). ` : ''}
        Pon lo que dice el extracto o recibo del banco. Solo lo demás baja la deuda.</small></label>}
  </>;
}
