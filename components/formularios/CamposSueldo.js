'use client';
import { useState } from 'react';

// Cómo se le paga a la persona; el sueldo y desde cuándo solo se piden si es fijo.
export default function CamposSueldo({ formas, forma = 'quincena', sueldo = '', nuevo = false }) {
  const [f, setF] = useState(forma);
  const fija = f === 'quincena' || f === 'mes';
  return (
    <>
      <label>Cómo se le paga<select name="forma_pago" value={f} onChange={e => setF(e.target.value)}>
        {Object.entries(formas).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      {fija && <>
        <label>{f === 'mes' ? 'Sueldo del mes' : 'Sueldo de la quincena'}<input name="sueldo" inputMode="numeric" defaultValue={sueldo} placeholder="0" /></label>
        <label>{nuevo ? 'Llevar la cuenta desde' : 'Rige desde (vacío = sin cambio de fecha)'}<input type="date" name="desde" /></label>
      </>}
    </>
  );
}
