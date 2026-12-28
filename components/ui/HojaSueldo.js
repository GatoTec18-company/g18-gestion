import Link from 'next/link';
import { cop, fecha, nombreMes } from '@/lib/formato';
import { Vacio } from './Comunes';

// Cuenta de la quincena o el mes que va corriendo y el historial de sueldos y entregas.
// propia: lo que ve la misma persona (solo lectura). enlaces: si puede abrir los egresos del Libro diario.
export default function HojaSueldo({ p, propia = false, enlaces = false }) {
  const c = p.cuenta;
  const filas = [
    ...(c?.ganados ?? []).map(g => ({ k: `s${g.desde}`, fecha: g.desde, orden: 0, gana: g.sueldo, t: `Sueldo ${g.forma === 'mes' ? 'del mes' : 'de la quincena'} (${fecha(g.desde).slice(0, 5)} al ${fecha(g.hasta).slice(0, 5)})` })),
    ...p.entregas.map(e => ({ k: e.id, fecha: e.fecha, orden: 1, recibe: Number(e.monto), id: e.origen === 'caja' ? e.id : null, fuera: c && e.fecha < c.corte, extra: e.nomina_tipo === 'extra',
      t: e.nomina_tipo === 'adelanto' ? 'Adelanto' : e.nomina_tipo === 'extra' ? 'Prima o extra' : 'Pago', d: [e.origen === 'caja' ? `salió de ${e.empresa}` : 'por fuera de la caja', e.concepto].filter(Boolean).join(' · ') })),
  ].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.orden - a.orden);
  const nombrePer = c?.forma === 'mes' ? 'este mes' : 'esta quincena';
  return (
    <>
      {c && <>
        <div className={`aviso ${c.falta < 0 ? 'error' : 'ok'}`} style={{ marginBottom: 12 }}>
          {c.falta < 0 ? <>{propia ? 'Has recibido' : 'Se le ha adelantado'} <b>{cop(-c.falta)}</b> más de lo ganado hasta {nombrePer}.</>
            : c.falta === 0 ? <>{propia ? 'Estás' : 'Está'} al día hasta {nombrePer}.</>
            : <>{propia ? 'Te falta recibir' : 'Falta pagarle'} <b>{cop(c.falta)}</b> al cierre de {nombrePer} ({fecha(c.actual.hasta)}).</>}</div>
        <div className="tabla-cont" style={{ marginBottom: 14 }}><table><tbody>
          <tr><td>{c.antes < 0 ? 'Venía adelantado de antes' : 'Venía pendiente de antes'}</td><td className="n">{cop(c.antes)}</td></tr>
          <tr><td>+ Sueldo de {nombrePer}</td><td className="n">{cop(c.sueldo)}</td></tr>
          <tr><td>− Adelantos de {nombrePer}</td><td className="n">{cop(c.adelantos)}</td></tr>
          <tr><td>− Pagos hechos en {nombrePer}</td><td className="n">{cop(c.pagos)}</td></tr>
          <tr><td><b>= Falta</b></td><td className={`n ${c.falta < 0 ? 'neg' : ''}`}><b>{cop(c.falta)}</b></td></tr>
        </tbody></table></div></>}
      {filas.length === 0 ? <Vacio>Todavía no hay sueldos ni entregas.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>Fecha</th><th>Detalle</th><th className="n">Ganó</th><th className="n">Recibió</th></tr></thead>
          <tbody>{filas.map((f, i) => {
            const mes = f.fecha.slice(0, 7);
            return [(i === 0 || filas[i - 1].fecha.slice(0, 7) !== mes) && <tr key={`m${mes}`} className="fila-mes"><td colSpan={4}><b>{nombreMes(mes)}</b></td></tr>,
              <tr key={f.k} className={f.gana ? 'fila-pago' : ''}>
                <td className="nw" data-label="Fecha">{fecha(f.fecha)}</td>
                <td className="t-tit">{enlaces && f.id ? <Link href={`/libro/movimiento/${f.id}`} className="link-editar">{f.t}</Link> : <b>{f.t}</b>}
                  {f.d && <div className="muted">{f.d}{f.extra ? ' · no se descuenta del sueldo' : f.fuera ? ' · anterior a la cuenta, no se descuenta' : ''}</div>}</td>
                <td className="n pos" data-label={f.gana ? 'Ganó' : undefined}>{f.gana ? cop(f.gana) : ''}</td>
                <td className="n" data-label={f.recibe ? 'Recibió' : undefined}>{f.recibe ? cop(f.recibe) : ''}</td>
              </tr>];
          })}</tbody>
        </table></div>)}
    </>
  );
}
