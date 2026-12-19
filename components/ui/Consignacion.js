import { cop, fecha } from '@/lib/formato';
import { Vacio } from './Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { tiendaQuitarReporte } from '@/servidor/consignacion';

const hora = f => new Date(f).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// Trazabilidad de una unidad: cada paso con quién lo hizo y cuándo
export function HistorialUnidad({ eventos }) {
  if (!eventos.length) return <p className="muted">Sin historial.</p>;
  return (
    <ol className="historial-unidad">
      {eventos.map(e => <li key={e.id}><b>{e.evento}</b>{e.detalle ? ` · ${e.detalle}` : ''}<div className="muted">{hora(e.fecha)}{e.quien ? ` · ${e.quien}` : ''}</div></li>)}
    </ol>
  );
}

const ESTADO_PAGO = { por_verificar: ['Por verificar', 'ambar'], verificado: ['Verificado', 'verde'], rechazado: ['Rechazado', 'rojo'] };

// Lista de pagos de una tienda. tienda: la ve la propia tienda (puede quitar un reporte que no se ha verificado).
export function PagosConsignacion({ pagos, tienda = false }) {
  if (!pagos.length) return <Vacio>Todavía no hay pagos.</Vacio>;
  return (
    <div className="tabla-cont"><table className="tarjetas">
      <thead><tr><th>Fecha</th><th>Detalle</th><th className="n">Valor</th><th>Estado</th></tr></thead>
      <tbody>{pagos.map(p => {
        const [txt, tono] = ESTADO_PAGO[p.estado];
        return (
          <tr key={p.id}>
            <td className="nw" data-label="📅">{fecha(p.fecha)}</td>
            <td className="t-tit">{p.medio ?? '—'}{p.referencia ? ` · ref. ${p.referencia}` : ''}
              <div className="muted">{p.unidades} und.{p.detalle ? `: ${p.detalle}` : ''}</div>
              {p.comprobante_id && <a href={`/api/comprobante/${p.comprobante_id}`} target="_blank" rel="noreferrer">📎 comprobante</a>}
              {p.estado === 'rechazado' && p.motivo_rechazo && <div className="neg">Motivo: {p.motivo_rechazo}</div>}</td>
            <td className="n t-mon"><b>{cop(p.monto)}</b></td>
            <td data-label="Estado"><span className={`chip ${tono}`}>{txt}</span>
              {p.verificado_en && <div className="muted">{fecha(String(p.verificado_en.toISOString?.() ?? p.verificado_en).slice(0, 10))}{p.verificado_nombre ? ` · ${p.verificado_nombre}` : ''}</div>}
              {tienda && p.estado === 'por_verificar' && (
                <FormAccion action={tiendaQuitarReporte} boton="Quitar reporte" className="mini" limpiar={false} confirmar="¿Quitar este reporte de pago? Las unidades vuelven a quedar por pagar.">
                  <input type="hidden" name="id" value={p.id} /></FormAccion>)}</td>
          </tr>);
      })}</tbody>
    </table></div>
  );
}
