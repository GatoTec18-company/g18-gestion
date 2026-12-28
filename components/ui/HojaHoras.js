import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import { cop, fecha, nombreMes } from '@/lib/formato';
import { Vacio } from './Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { borrarHoras, borrarPagoFuera } from '@/servidor/horas';

export const horasTxt = n => `${String(Math.round(Number(n) * 100) / 100).replace('.', ',')} h`;
const hhmm = t => (t ? String(t).slice(0, 5) : '');

// Aviso de lo que se debe y tabla con todas las horas y pagos de una persona.
// editable: con botones para borrar (pantalla de Horas); sin él, solo lectura (lo que ve la persona en "Mis horas").
export default function HojaHoras({ hoja, editable = false, quien = 'Se le debe' }) {
  const h = horasTxt;
  return (
    <>
      {hoja.saldo > 0 ? (
        <div className="aviso error" style={{ marginBottom: 12 }}>
          {quien} <b>{cop(hoja.saldo)}</b>{hoja.pendientes.length > 0 && <> por <b>{hoja.pendientes.length} {hoja.pendientes.length === 1 ? 'día' : 'días'}</b> sin pagar
            ({hoja.pendientes.map(f => fecha(f.fecha).slice(0, 5)).join(', ')})</>}.</div>
      ) : <div className="aviso ok" style={{ marginBottom: 12 }}>{editable ? 'Está al día' : 'Estás al día'}{hoja.saldo < 0 ? `: se pagó ${cop(-hoja.saldo)} de más` : ''}. En total: {hoja.dias} días, {h(hoja.horas)}.</div>}
      {hoja.filas.length === 0 ? <Vacio>Todavía no hay horas anotadas.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>Fecha</th><th>Entrada</th><th>Salida</th><th className="n">Horas</th><th className="n">Valor turno</th><th className="n">Pago</th><th className="n">Saldo acumulado</th>{editable && <th />}</tr></thead>
          <tbody>{hoja.filas.map((f, i) => {
            const mesF = String(f.fecha).slice(0, 7), sep = i === 0 || String(hoja.filas[i - 1].fecha).slice(0, 7) !== mesF;
            return [sep && <tr key={`m${mesF}`} className="fila-mes"><td colSpan={editable ? 8 : 7}><b>{nombreMes(mesF)}</b></td></tr>,
              f.clase === 'horas' ? (
              <tr key={f.id} className={f.pendiente ? '' : 'muted-suave'}>
                <td className="nw" data-label="Fecha">{fecha(f.fecha)}{f.nota && <div className="muted">{f.nota}</div>}</td>
                <td data-label="Entrada">{hhmm(f.entrada) || '—'}</td><td data-label="Salida">{hhmm(f.salida) || '—'}</td>
                <td className="n" data-label="Horas">{h(f.horas)}</td><td className="n" data-label="Valor">{cop(f.valor)}</td>
                <td className="n" data-label="Pago">{f.pendiente ? <span className="neg">sin pagar</span> : <span className="pos">pagado</span>}</td>
                <td className={`n t-mon ${f.saldo > 0 ? 'neg' : ''}`}>{cop(f.saldo)}</td>
                {editable && <td className="t-acc"><FormAccion action={borrarHoras} boton="Borrar" className="mini" limpiar={false}
                  confirmar={`¿Borrar las ${h(f.horas)} del ${fecha(f.fecha)}?`}><input type="hidden" name="id" value={f.id} /></FormAccion></td>}
              </tr>) : (
              <tr key={f.id} className="fila-pago">
                <td className="nw" data-label="Fecha">{fecha(f.fecha)}</td>
                <td colSpan={4}><b><Icono n="billete" /> Pago</b> <span className="muted">· {f.tipo === 'caja' ? `salió de ${f.empresa}` : 'por fuera de la caja'}
                  {f.cubre ? ` · cubre del ${fecha(f.cubre.desde)} al ${fecha(f.cubre.hasta)} (${f.cubre.dias} ${f.cubre.dias === 1 ? 'día' : 'días'}, ${h(f.cubre.horas)})` : ''}
                  {editable && f.concepto ? ` · ${f.concepto}` : ''}</span></td>
                <td className="n pos" data-label="Pago"><b>{cop(f.monto)}</b></td>
                <td className={`n t-mon ${f.saldo > 0 ? 'neg' : ''}`}>{cop(f.saldo)}</td>
                {editable && <td className="t-acc">{f.tipo === 'fuera' ? <FormAccion action={borrarPagoFuera} boton="Borrar" className="mini" limpiar={false}
                  confirmar={`¿Borrar el pago de ${cop(f.monto)} del ${fecha(f.fecha)}?`}><input type="hidden" name="id" value={f.id} /></FormAccion>
                  : <Link href={`/libro/movimiento/${f.id}`} className="muted">ver</Link>}</td>}
              </tr>)];
          })}</tbody>
        </table></div>)}
    </>
  );
}
