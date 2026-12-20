import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { cop, fecha, fechaHora } from '@/lib/formato';
import { empresasConsignacion, estadoLiq, numeroDoc } from '@/lib/consignacion';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import { anularLiquidacion } from '@/servidor/consignacion';

const nombre = async uid => (uid ? (await uno('select nombre from miembros where user_id = $1 limit 1', [uid]))?.nombre : null);

// Liquidación: qué ventas cubre, cómo se calculó lo que la tienda debe y qué pagos se le han aplicado.
export default async function Liquidacion({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const l = await uno(`select l.*, c.nombre consignatario, c.codigo cod, c.ciudad, c.usuario_id tienda, tr.documento nit_c, tr.direccion dir_c,
      em.nombre empresa, em.nit, em.direccion, em.ciudad ciudad_e
    from v_consig_liquidaciones l join consignatarios c on c.id = l.consignatario_id left join terceros tr on tr.id = c.tercero_id
    join empresas em on em.id = l.empresa_id where l.id = $1`, [id]);
  const deLaEmpresa = l && empresasConsignacion(ctx).includes(l.empresa_id);
  if (!l || !(deLaEmpresa || l.tienda === ctx.usuario.id)) notFound();
  const [lineas, pagos, creo, anulo] = await Promise.all([
    sql(`select vl.*, v.numero rv, v.fecha, v.id venta_id, p.codigo, p.descripcion from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id
         join productos p on p.id = vl.producto_id where vl.liquidacion_id = $1 order by v.fecha, v.numero`, [l.estado === 'anulada' ? null : l.id]),
    sql(`select a.monto, r.id, r.numero, r.fecha, r.medio from consig_aplicaciones a join consig_recaudos r on r.id = a.recaudo_id where a.liquidacion_id = $1 order by r.fecha`, [l.id]),
    nombre(l.creado_por), nombre(l.anulado_por),
  ]);
  const doc = numeroDoc('LIQ', l.numero);
  const [est, tono] = estadoLiq(l, hoy());
  const autoriza = ctx.empresasCon('consignacion_autorizar').includes(l.empresa_id);
  return (
    <>
      <div className="no-imprimir" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <Link href={deLaEmpresa ? '/consignacion?tab=liquidaciones' : '/mi-consignacion'} className="btn-sec btn-link">← Volver</Link>
        <span className={`chip ${tono}`}>{est}</span>
        <Link href={`/consignacion/cuenta/${l.consignatario_id}`} className="btn-sec btn-link">Estado de cuenta</Link>
        <Acciones />
      </div>
      {ctx.sp.nuevo && l.estado === 'emitida' && <p className="aviso ok no-imprimir">Liquidación {doc} emitida por {cop(l.total)}{l.pagado > 0 ? `; ya se le aplicaron ${cop(l.pagado)} de pagos anteriores` : ''}.</p>}
      <article className="recibo documento">
        <header>
          <div><b className="recibo-emp">{l.empresa}</b>{l.nit && <div className="muted">NIT {l.nit}</div>}
            {(l.direccion || l.ciudad_e) && <div className="muted">{[l.direccion, l.ciudad_e].filter(Boolean).join(', ')}</div>}</div>
          <div className="recibo-num"><span className="muted">Liquidación de consignación</span><b>N° {doc}</b><span>Fecha: {fecha(l.fecha)}</span><span>Vence: {fecha(l.vence)}</span></div>
        </header>
        {l.estado === 'anulada' && <p className="marca-doc">ANULADA · {l.motivo_anulacion}</p>}
        <dl>
          <dt>Consignatario</dt><dd>{l.consignatario} ({l.cod}){l.nit_c ? ` · NIT ${l.nit_c}` : ''}</dd>
          {(l.dir_c || l.ciudad) && <><dt>Dirección</dt><dd>{[l.dir_c, l.ciudad].filter(Boolean).join(', ')}</dd></>}
          <dt>Ventas</dt><dd>aprobadas hasta el {fecha(l.corte)} · {l.modelo === 'comision' ? `comisión ${Number(l.comision_pct)}%` : 'a precio pactado'}</dd>
        </dl>
        {l.estado === 'emitida' && <table>
          <thead><tr><th>Reporte</th><th>Fecha</th><th>Producto</th><th className="n">Cant.</th><th className="n">Venta</th><th className="n">Pactado</th></tr></thead>
          <tbody>{lineas.map(x => (
            <tr key={x.id}><td><Link href={`/consignacion/doc/rv/${x.venta_id}`}>{numeroDoc('RV', x.rv)}</Link></td><td>{fecha(x.fecha)}</td>
              <td>{x.codigo} · {x.descripcion}{x.seriales && <div className="muted">{x.seriales.join(', ')}</div>}</td><td className="n">{x.cantidad}</td>
              <td className="n">{cop(x.cantidad * x.precio_venta - x.descuento)}</td><td className="n">{cop(x.cantidad * x.precio_pactado)}</td></tr>))}</tbody>
        </table>}
        <table className="totales">
          <tbody>
            <tr><td>Unidades</td><td className="n">{l.unidades}</td></tr>
            <tr><td>Venta de la tienda</td><td className="n">{cop(l.venta_bruta)}</td></tr>
            {l.modelo === 'comision' ? <tr><td>Comisión de la tienda ({Number(l.comision_pct)}%)</td><td className="n">− {cop(l.comision)}</td></tr>
              : <tr><td>Valor a precio pactado</td><td className="n">{cop(l.valor_pactado)}</td></tr>}
            <tr><td>Subtotal</td><td className="n">{cop(l.subtotal)}</td></tr>
            {Number(l.iva) > 0 && <tr><td>IVA ({Number(l.iva_pct)}%)</td><td className="n">+ {cop(l.iva)}</td></tr>}
            {Number(l.retencion) > 0 && <tr><td>Retención ({Number(l.retencion_pct)}%)</td><td className="n">− {cop(l.retencion)}</td></tr>}
            <tr><td><b>Total a pagar</b></td><td className="n"><b>{cop(l.total)}</b></td></tr>
            {pagos.map(p => <tr key={p.id}><td>Pago <Link href={`/consignacion/doc/rc/${p.id}`}>{numeroDoc('RC', p.numero)}</Link> · {fecha(p.fecha)}</td><td className="n">− {cop(p.monto)}</td></tr>)}
            {l.estado === 'emitida' && <tr><td><b>Saldo</b></td><td className="n"><b>{cop(l.saldo)}</b></td></tr>}
          </tbody>
        </table>
        {l.observaciones && <p><b>Observaciones:</b> {l.observaciones}</p>}
        <div className="firmas">
          <div><span>Elaboró</span><b>{creo ?? ''}</b><small>{l.empresa}</small></div>
          <div><span>Recibe y acepta</span><b /><small>{l.consignatario}</small></div>
        </div>
      </article>
      <div className="dos no-imprimir" style={{ marginTop: 16 }}>
        <section className="caja"><h2>Historia</h2><ul className="historia">
          <li><b>Emitida</b> · {fechaHora(l.creado_en)}{creo ? ` · ${creo}` : ''}</li>
          {l.anulado_en && <li><b>Anulada</b> · {fechaHora(l.anulado_en)}{anulo ? ` · ${anulo}` : ''}<div className="muted">Motivo: {l.motivo_anulacion}</div></li>}
        </ul></section>
        {autoriza && l.estado === 'emitida' && <section className="caja"><h2>Acciones</h2>
          <FormAccion action={anularLiquidacion} boton="Anular liquidación" limpiar={false} confirmar={`¿Anular ${doc}? Sus ventas vuelven a quedar por liquidar.`}>
            <input type="hidden" name="id" value={l.id} />
            <label className="ancho">Motivo<input name="motivo" required maxLength={300} /></label>
          </FormAccion></section>}
      </div>
    </>
  );
}
