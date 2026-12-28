// De dónde sale la plata de un pago (compras y proveedores)
export default function CamposDePago({ hoy, cuentas, bolsillos, sinFecha = false }) {
  return (<>
    {!sinFecha && <label>Fecha del pago<input type="date" name="fecha_pago" defaultValue={hoy} max={hoy} required /></label>}
    <label>¿De qué cuenta sale?<select name="cuenta_id" required defaultValue={cuentas.length === 1 ? cuentas[0].id : ''}>
      <option value="" disabled>Elegir…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
    <label>Bolsillo<select name="bolsillo_id" required defaultValue="">
      <option value="" disabled>Elegir…</option>{bolsillos.map(b => <option key={b.id} value={b.id}>{b.codigo} · {b.nombre}</option>)}</select></label>
  </>);
}
