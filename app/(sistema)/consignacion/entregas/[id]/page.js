import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { contexto } from '@/lib/sesion';
import { cop, fecha, fechaHora } from '@/lib/formato';
import { bodegasEntrega, empresasConsignacion, entregaCompleta, ESTADOS_ENTREGA, productosParaEntrega, puedeVerEntrega } from '@/lib/consignacion';
import { Encabezado } from '@/components/ui/Comunes';
import Comprobantes from '@/components/ui/Comprobantes';
import FormAccion from '@/components/formularios/FormAccion';
import LineasEntrega from '@/components/formularios/LineasEntrega';
import { anularEntrega, autorizarEntrega, devolverAPorConfirmar, editarEntrega, registrarRecepcion } from '@/servidor/consignacion';

const uuid = v => /^[0-9a-f-]{36}$/i.test(v ?? '');

// Una entrega en consignación: sus líneas, su historia y lo que se puede hacer según el estado.
export default async function Entrega({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { id } = await params;
  if (!uuid(id)) notFound();
  const e = await entregaCompleta(id);
  if (!e || !puedeVerEntrega(ctx, e)) notFound();
  if (!empresasConsignacion(ctx).includes(e.empresa_id)) redirect('/mi-consignacion');   // la tienda ve sus entregas en su portal
  const opera = ctx.empresasCon('consignacion').includes(e.empresa_id);
  const autoriza = ctx.empresasCon('consignacion_autorizar').includes(e.empresa_id);
  const productos = opera && e.estado === 'borrador' ? await productosParaEntrega(ctx, e.lineas.map(l => l.producto_id)) : [];
  const [nombre, tono] = ESTADOS_ENTREGA[e.estado];
  const historia = [
    ['Creada', e.creado_en, e.creado_nombre],
    e.autorizado_en && ['Autorizada (entró al inventario de la tienda)', e.autorizado_en, e.autorizado_nombre],
    e.recibido_en && ['Recepción confirmada', e.recibido_en, e.recibido_nombre, e.recepcion_nota && `Nota: ${e.recepcion_nota}`],
    e.anulado_en && ['Anulada', e.anulado_en, e.anulado_nombre, `Motivo: ${e.motivo_anulacion}`],
  ].filter(Boolean);

  return (
    <>
      <Encabezado titulo={`Entrega ${e.doc}`} sub={`${e.cod_consignatario} · ${e.consignatario} · ${fecha(e.fecha)}`}>
        <span className={`chip ${tono}`}>{nombre}</span>
      </Encabezado>
      <div className="no-imprimir" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <Link href="/consignacion?tab=entregas" className="btn-sec btn-link">← Entregas</Link>
        <Link href={`/consignacion/entregas/${e.id}/imprimir`} className="btn-sec btn-link"><Icono n="imprimir" /> Comprobante de entrega</Link>
        {e.estado === 'recibida' && <Link href={`/consignacion/entregas/${e.id}/imprimir?doc=acta`} className="btn-sec btn-link"><Icono n="imprimir" /> Acta de recepción</Link>}
      </div>
      {ctx.sp.nueva && e.estado === 'borrador' && <p className="aviso ok">Entrega {e.doc} guardada como borrador. Falta autorizarla para que entre al inventario de la tienda.</p>}
      {e.estado === 'autorizada' && <p className="aviso">{e.tienda_confirma ? `Falta que ${e.consignatario} confirme desde su usuario que recibió esta mercancía.` : 'La tienda todavía no ha confirmado que recibió esta mercancía.'}</p>}

      <section className="caja">
        <h2>Productos <small>{e.unidades} und. · total pactado {cop(e.totalPactado)}</small></h2>
        <div className="tabla-cont"><table>
          <thead><tr><th>#</th><th>Producto</th><th className="n">Cantidad</th><th className="n">Costo unit.</th><th className="n">Precio pactado</th>
            <th className="n">Precio sugerido</th><th className="n">Subtotal pactado</th>{e.estado !== 'borrador' && <th className="n">Queda en la tienda</th>}</tr></thead>
          <tbody>{e.lineas.map(l => (
            <tr key={l.id}><td>{l.orden}</td><td>{l.codigo} · {l.descripcion}{l.referencia ? <span className="muted"> · {l.referencia}</span> : ''}
              {l.seriales && <div className="muted">Seriales: {l.seriales.join(', ')}</div>}{l.bodega_id && l.bodega_id !== e.empresa_id && <div className="muted">Sale de la bodega de {l.bodega}</div>}</td>
              <td className="n">{l.cantidad}</td><td className="n">{cop(l.costo_unitario)}</td><td className="n">{cop(l.precio_pactado)}</td>
              <td className="n">{cop(l.precio_sugerido)}</td><td className="n">{cop(l.cantidad * l.precio_pactado)}</td>
              {e.estado !== 'borrador' && <td className="n">{l.disponible}</td>}</tr>))}</tbody>
          <tfoot><tr><td /><td>Total</td><td className="n">{e.unidades}</td><td className="n">{cop(e.totalCosto)}</td><td /><td className="n">{e.totalSugerido ? cop(e.totalSugerido) : ''}</td>
            <td className="n">{cop(e.totalPactado)}</td>{e.estado !== 'borrador' && <td />}</tr></tfoot>
        </table></div>
      </section>

      <div className="dos">
        <section className="caja">
          <h2>Datos de la entrega</h2>
          <dl className="datos">
            <dt>Consignatario</dt><dd>{e.consignatario}{e.nit_consignatario ? ` · NIT ${e.nit_consignatario}` : ''}</dd>
            <dt>Ciudad</dt><dd>{e.ciudad ?? '—'}</dd>
            <dt>Bodega / origen</dt><dd>{e.bodega ?? '—'}</dd>
            <dt>Entrega</dt><dd>{e.entrega_nombre ?? '—'}</dd>
            <dt>Recibe</dt><dd>{e.recibe_nombre ?? '—'}</dd>
            <dt>Observaciones</dt><dd>{e.observaciones ?? '—'}</dd>
          </dl>
        </section>
        <section className="caja">
          <h2>Historia</h2>
          <ul className="historia">{historia.map(([t, cuando, quien, nota]) => (
            <li key={t}><b>{t}</b> · {fechaHora(cuando)}{quien ? ` · ${quien}` : ''}{nota && <div className="muted">{nota}</div>}</li>))}</ul>
        </section>
      </div>

      {(opera || autoriza) && e.estado !== 'anulada' && (
        <section className="caja">
          <h2>Acciones</h2>
          <div className="dos">
            {e.estado === 'borrador' && autoriza && (
              <FormAccion action={autorizarEntrega} boton="✓ Autorizar entrega" limpiar={false}
                confirmar={`¿Autorizar ${e.doc}? ${e.unidades} unidades salen de la bodega, entran al inventario de ${e.consignatario} y ya no se podrá editar.`}>
                <input type="hidden" name="id" value={e.id} />
                <p className="muted ancho">Al autorizar, la mercancía se descuenta de la bodega (si ese producto ya se contó), entra al inventario consignado (kardex) y la tienda la ve en su portal para confirmar la recepción.</p>
              </FormAccion>)}
            {e.estado === 'borrador' && !autoriza && <p className="muted">Falta que alguien con permiso de <b>Autorizar consignación</b> la autorice.</p>}
            {e.estado === 'autorizada' && opera && !e.tienda_confirma && (
              <FormAccion action={registrarRecepcion} boton="Registrar recepción" limpiar={false}>
                <input type="hidden" name="id" value={e.id} />
                <label>Recibió<input name="recibe_nombre" defaultValue={e.recibe_nombre ?? ''} maxLength={120} /></label>
                <label className="ancho">Diferencias o novedades (opcional)<input name="recepcion_nota" maxLength={500} placeholder="Ej. llegó una caja golpeada" /></label>
                <p className="muted ancho">Esta tienda no tiene usuario para confirmar: regístrala cuando te firmen el acta en papel.</p>
              </FormAccion>)}
            {e.estado === 'recibida' && opera && e.tienda_confirma && e.recibido_por !== e.tienda_usuario && (
              <FormAccion action={devolverAPorConfirmar} boton="Dejar por confirmar" limpiar={false}
                confirmar={`¿Dejar ${e.doc} por confirmar? La confirmará ${e.consignatario} desde su usuario.`}>
                <input type="hidden" name="id" value={e.id} />
                <p className="muted ancho">Esta recepción la confirmó {e.recibido_nombre ?? 'alguien de la empresa'}, no la tienda. Al dejarla por confirmar, el inventario no cambia.</p>
              </FormAccion>)}
            {autoriza && (
              <FormAccion action={anularEntrega} boton="Anular entrega" limpiar={false}
                confirmar={e.estado === 'borrador' ? `¿Anular el borrador ${e.doc}?` : `¿Anular ${e.doc}? La mercancía sale del inventario de la tienda con una reversión en el kardex.`}>
                <input type="hidden" name="id" value={e.id} />
                <label className="ancho">Motivo de la anulación<input name="motivo" required maxLength={300} /></label>
              </FormAccion>)}
          </div>
          {e.estado === 'borrador' && opera && (
            <details className="mini-det" style={{ marginTop: 12 }}>
              <summary>Corregir el borrador</summary>
              <FormAccion action={editarEntrega} boton="Guardar cambios" limpiar={false}>
                <input type="hidden" name="id" value={e.id} />
                <label>Fecha<input type="date" name="fecha" defaultValue={e.fecha} required /></label>
                <label>Bodega / origen<input name="bodega" defaultValue={e.bodega ?? ''} maxLength={80} /></label>
                <label>Entrega<input name="entrega_nombre" defaultValue={e.entrega_nombre ?? ''} maxLength={120} /></label>
                <label>Recibe<input name="recibe_nombre" defaultValue={e.recibe_nombre ?? ''} maxLength={120} /></label>
                <LineasEntrega productos={productos} bodegas={bodegasEntrega(ctx, e.empresa_id)} iniciales={e.lineas.map(l => ({ bodega_id: l.bodega_id ?? '', producto_id: l.producto_id, cantidad: String(l.cantidad), costo: String(l.costo_unitario),
                  pactado: String(l.precio_pactado), sugerido: l.precio_sugerido ? String(l.precio_sugerido) : '', seriales: (l.seriales ?? []).join('\n') }))} />
                <label className="ancho">Observaciones<textarea name="observaciones" rows={2} defaultValue={e.observaciones ?? ''} maxLength={1000} /></label>
              </FormAccion>
            </details>)}
        </section>)}

      <section className="caja">
        <h2>Soportes <small>guía de envío, fotos, acta firmada</small></h2>
        <Comprobantes destino="consig_entrega" id={e.id} lista={e.adjuntos} puedeQuitar={opera} />
      </section>
    </>
  );
}
