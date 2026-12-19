import Link from 'next/link';
import { notFound } from 'next/navigation';
import { contexto } from '@/lib/sesion';
import { cop, fecha, fechaHora } from '@/lib/formato';
import { empresasConsignacion, entregaCompleta, puedeVerEntrega } from '@/lib/consignacion';
import Acciones from '@/components/ui/Acciones';

const uuid = v => /^[0-9a-f-]{36}$/i.test(v ?? '');

// Comprobante de entrega y acta de recepción, para imprimir o guardar en PDF.
// Los ve quien maneja consignación en la empresa y la tienda dueña del documento (sin nuestro costo).
export default async function ImprimirEntrega({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { id } = await params;
  if (!uuid(id)) notFound();
  const e = await entregaCompleta(id);
  if (!e || !puedeVerEntrega(ctx, e)) notFound();
  const acta = ctx.sp.doc === 'acta';
  if (acta && e.estado !== 'recibida') notFound();
  const deLaEmpresa = empresasConsignacion(ctx).includes(e.empresa_id);
  const marca = { borrador: 'BORRADOR · sin autorizar', anulada: `ANULADA · ${e.motivo_anulacion}` }[e.estado];

  return (
    <>
      <div className="no-imprimir" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <Link href={deLaEmpresa ? `/consignacion/entregas/${e.id}` : '/mi-consignacion'} className="btn-sec btn-link">← Volver</Link>
        {e.estado === 'recibida' && <Link href={`/consignacion/entregas/${e.id}/imprimir${acta ? '' : '?doc=acta'}`} className="btn-sec btn-link">
          {acta ? 'Ver comprobante de entrega' : 'Ver acta de recepción'}</Link>}
        <Acciones />
      </div>
      <article className="recibo documento">
        <header>
          <div><b className="recibo-emp">{e.empresa}</b>{e.nit && <div className="muted">NIT {e.nit}</div>}
            {(e.direccion || e.ciudad_empresa) && <div className="muted">{[e.direccion, e.ciudad_empresa].filter(Boolean).join(', ')}</div>}
            {e.tel_empresa && <div className="muted">Tel. {e.tel_empresa}</div>}</div>
          <div className="recibo-num"><span className="muted">{acta ? 'Acta de recepción de mercancía en consignación' : 'Comprobante de entrega en consignación'}</span>
            <b>N° {e.doc}</b><span>Fecha: {fecha(e.fecha)}</span></div>
        </header>
        {marca && <p className="marca-doc">{marca}</p>}
        <dl>
          <dt>Consignatario</dt><dd>{e.consignatario} ({e.cod_consignatario}){e.nit_consignatario ? ` · NIT ${e.nit_consignatario}` : ''}</dd>
          {(e.dir_consignatario || e.ciudad) && <><dt>Dirección</dt><dd>{[e.dir_consignatario, e.ciudad].filter(Boolean).join(', ')}</dd></>}
          {(e.contacto || e.tel_consignatario) && <><dt>Contacto</dt><dd>{[e.contacto, e.tel_consignatario].filter(Boolean).join(' · ')}</dd></>}
          {e.bodega && <><dt>Bodega / origen</dt><dd>{e.bodega}</dd></>}
        </dl>
        <table>
          <thead><tr><th>#</th><th>Producto</th><th className="n">Cant.</th><th className="n">Precio pactado</th><th className="n">Precio sugerido</th><th className="n">Subtotal</th></tr></thead>
          <tbody>{e.lineas.map(l => (
            <tr key={l.id}><td>{l.orden}</td><td>{l.codigo} · {l.descripcion}{l.referencia ? ` · ${l.referencia}` : ''}
              {l.seriales && <div className="muted">Seriales: {l.seriales.join(', ')}</div>}</td>
              <td className="n">{l.cantidad}</td><td className="n">{cop(l.precio_pactado)}</td><td className="n">{cop(l.precio_sugerido)}</td>
              <td className="n">{cop(l.cantidad * l.precio_pactado)}</td></tr>))}</tbody>
          <tfoot><tr><td /><td>Total</td><td className="n">{e.unidades}</td><td /><td /><td className="n">{cop(e.totalPactado)}</td></tr></tfoot>
        </table>
        {e.observaciones && <p><b>Observaciones:</b> {e.observaciones}</p>}
        {acta
          ? <p>El consignatario declara haber recibido en consignación la mercancía relacionada ({fechaHora(e.recibido_en)}).
              La mercancía sigue siendo propiedad de {e.empresa} hasta que se venda y se liquide.
              {e.recepcion_nota ? <><br /><b>Novedades en la recepción:</b> {e.recepcion_nota}</> : ' Sin novedades.'}</p>
          : <p className="muted">Mercancía entregada en consignación: sigue siendo propiedad de {e.empresa}. El precio pactado es lo que el consignatario paga por cada unidad vendida.</p>}
        <div className="firmas">
          <div><span>Entrega</span><b>{e.entrega_nombre ?? ''}</b><small>{e.empresa}</small></div>
          <div><span>Recibe</span><b>{e.recibe_nombre ?? ''}</b><small>{e.consignatario} · C.C. / NIT</small></div>
        </div>
        {e.autorizado_en && <p className="muted recibo-pie">Autorizada el {fechaHora(e.autorizado_en)}{e.autorizado_nombre ? ` por ${e.autorizado_nombre}` : ''}</p>}
      </article>
    </>
  );
}
