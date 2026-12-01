'use client';
import { useState } from 'react';

const fmt = n => Math.abs(n).toLocaleString('es-CO');

// Campo de plata que se va escribiendo con puntos de miles (6.041.000), para que se vea clarito
// cuánto quedó escrito. Acepta negativos (un banco sobregirado). Si se pasa `libro`, muestra la diferencia.
export default function CampoMonto({ name, etiqueta, libro = null, required = false }) {
  const [texto, setTexto] = useState('');
  const negativo = texto.trim().startsWith('-');
  const digitos = texto.replace(/[^\d]/g, '');
  const valor = digitos ? (negativo ? -1 : 1) * Number(digitos) : null;
  const cambiar = e => {
    const t = e.target.value;
    const d = t.replace(/[^\d]/g, '');
    const neg = t.trim().startsWith('-');
    setTexto(d ? `${neg ? '-' : ''}${fmt(Number(d))}` : neg ? '-' : '');
  };
  const dif = valor !== null && libro !== null ? valor - libro : null;
  return (
    <label>{etiqueta}
      <input name={name} value={texto} onChange={cambiar} inputMode="numeric" required={required}
        placeholder={libro !== null ? `Libro: ${libro < 0 ? '−' : ''}$${fmt(libro)}` : '0'} />
      {valor !== null && (
        <small className="muted">
          Escribiste <b>{valor < 0 ? '−' : ''}${fmt(valor)}</b>
          {dif !== null && (Math.abs(dif) < 1 ? ' · cuadra con el libro ✓' : ` · ${dif > 0 ? 'sobran' : 'faltan'} $${fmt(dif)} frente al libro`)}
        </small>)}
    </label>
  );
}
