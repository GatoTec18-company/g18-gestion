'use client';
import { useState } from 'react';
import Link from 'next/link';
import FormAccion from './FormAccion';
import { anotarHoras } from '@/servidor/horas';

const cop = n => `$${Math.round(n).toLocaleString('es-CO')}`;
function entre(a, b) {
  if (!a || !b) return null;
  const m = t => { const [h, mi] = t.split(':').map(Number); return h * 60 + mi; };
  let d = m(b) - m(a); if (d <= 0) d += 1440;
  return Math.round(d / 60 * 10000) / 10000;
}

// Anotar el día de trabajo: entrada y salida (calcula las horas) o el total de horas
export default function AnotarHoras({ personas, hoy, valorGeneral, inicial, mes }) {
  const [persona, setPersona] = useState(personas.some(x => x.id === inicial) ? inicial : personas[0]?.id ?? '');
  const [entrada, setEntrada] = useState('');
  const [salida, setSalida] = useState('');
  const [total, setTotal] = useState('');
  const p = personas.find(x => x.id === persona);
  const valor = Number(p?.valor_hora) || valorGeneral;
  const horas = entre(entrada, salida) ?? (Number(String(total).replace(',', '.')) || 0);
  return (
    <FormAccion action={anotarHoras} boton="Anotar horas" limpiar={false}>
      <label>Persona<select name="persona_id" value={persona} onChange={e => setPersona(e.target.value)} required>
        {personas.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>
        {p && <small><span className={p.debe > 0 ? 'neg' : 'pos'}>{p.debe > 0 ? `Se le debe ${cop(p.debe)}` : 'Al día'}</span>
          {inicial !== p.id && <> · <Link href={`/horas?mes=${mes}&persona=${p.id}`}>ver su historial</Link></>}</small>}</label>
      <label>Fecha<input type="date" name="fecha" defaultValue={hoy} required /></label>
      <label>Entrada<input type="time" name="entrada" value={entrada} onChange={e => setEntrada(e.target.value)} /></label>
      <label>Salida<input type="time" name="salida" value={salida} onChange={e => setSalida(e.target.value)} /></label>
      <label>O total de horas<input name="horas" inputMode="decimal" placeholder="Ej. 4,5" value={total} onChange={e => setTotal(e.target.value)}
        disabled={!!(entrada && salida)} /></label>
      <label className="ancho">Nota (opcional)<input name="nota" maxLength={200} placeholder="Ej. inventario, vino en la tarde" /></label>
      <p className="muted ancho" style={{ margin: 0 }}>
        {horas > 0 ? <>{String(Math.round(horas * 100) / 100).replace('.', ',')} h × {cop(valor)} = <b>{cop(horas * valor)}</b></> : `Valor de la hora: ${cop(valor)}`}</p>
    </FormAccion>
  );
}
