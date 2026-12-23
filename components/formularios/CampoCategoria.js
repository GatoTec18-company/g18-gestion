'use client';
import { useEffect, useRef, useState } from 'react';

// Categoría del egreso. Si es de nómina aparece "¿A quién?" (la persona) y si fue un adelanto o un pago.
export default function CampoCategoria({ categorias, personas = [], inicial = '', persona = '', tipo = '' }) {
  const [cat, setCat] = useState(inicial);
  const ref = useRef(null);
  // Al guardar, el formulario se limpia: el campo de la persona también
  useEffect(() => {
    const f = ref.current?.form, limpiar = () => setCat(inicial);
    f?.addEventListener('reset', limpiar);
    return () => f?.removeEventListener('reset', limpiar);
  }, [inicial]);
  const ver = Boolean(persona) || categorias.find(c => c.id === cat)?.tipo === 'nomina';
  return (
    <>
      <label>Categoría<select ref={ref} name="categoria_id" defaultValue={inicial} onChange={e => setCat(e.target.value)} required>
        <option value="" disabled>Elegir…</option>
        {categorias.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
      {ver && <>
        <label>¿A quién?<select name="persona_id" defaultValue={persona}>
          <option value="">Sin persona</option>
          {personas.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
        <label>Es<select name="nomina_tipo" defaultValue={tipo || 'adelanto'}>
          <option value="adelanto">Adelanto</option><option value="pago">Pago de sueldo u horas</option><option value="extra">Prima u otro extra (no se descuenta)</option></select></label>
      </>}
    </>
  );
}
