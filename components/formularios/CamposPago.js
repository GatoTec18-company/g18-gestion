import { hoy } from '@/lib/fechas';

// Campos de un pago de consignación (la tienda o nosotros lo registran)
export default function CamposPago({ sugerido }) {
  return (<>
    <label>Fecha del pago<input type="date" name="fecha" defaultValue={hoy()} max={hoy()} required /></label>
    <label>Valor<input name="monto" inputMode="numeric" required defaultValue={sugerido > 0 ? String(Math.round(sugerido)) : ''} /></label>
    <label>Cómo pagó<select name="medio" defaultValue="transferencia">
      <option value="transferencia">Transferencia</option><option value="consignacion">Consignación bancaria</option>
      <option value="efectivo">Efectivo</option><option value="otro">Otro</option></select></label>
    <label>Referencia<input name="referencia" maxLength={80} placeholder="N° de la transferencia" /></label>
    <label className="ancho">Comprobante (foto o PDF)<input type="file" name="archivo" accept="image/*,application/pdf" /></label>
    <label className="ancho">Nota<input name="nota" maxLength={300} /></label>
  </>);
}
