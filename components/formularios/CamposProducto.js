// Campos de un producto del catálogo
export default function CamposProducto({ p = {}, costos }) {
  return <>
    <label>Código<input name="codigo" defaultValue={p.codigo ?? ''} required={!!p.id} maxLength={30} placeholder={p.id ? '' : 'Vacío = automático'} /></label>
    <label className="ancho">Descripción<input name="descripcion" defaultValue={p.descripcion ?? ''} required maxLength={160} placeholder="Ej. iPhone 13 128GB" /></label>
    <label>Referencia<input name="referencia" defaultValue={p.referencia ?? ''} maxLength={120} placeholder="Marca, modelo, color" /></label>
    {costos && <label>Costo de referencia<input name="costo_ref" inputMode="numeric" defaultValue={p.costo_ref ?? ''} placeholder="Lo que te cuesta" /></label>}
    <label>Precio de venta<input name="precio_ref" inputMode="numeric" defaultValue={p.precio_ref ?? ''} /></label>
    <label>Avisar cuando queden<input name="minimo" inputMode="numeric" defaultValue={p.minimo ?? ''} placeholder="Vacío = al agotarse; 0 = no avisar" /></label>
    <label className="mini"><input type="checkbox" name="maneja_serial" defaultChecked={p.maneja_serial} style={{ width: 'auto' }} /> Maneja serial / IMEI</label>
    {p.id && <label className="mini"><input type="checkbox" name="activo" defaultChecked={p.activo} style={{ width: 'auto' }} /> Activo</label>}
  </>;
}
