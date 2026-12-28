import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { cop, fecha, fechaHora, num } from '@/lib/formato';
import { numeroInv } from '@/lib/inventarioMov';
import { DESTINO, estadoFactura, facturasConPendiente, numeroCompra } from '@/lib/proveedores';
import { Chip, Encabezado } from '@/components/ui/Comunes';
import Comprobantes from '@/components/ui/Comprobantes';
import FormAccion from '@/components/formularios/FormAccion';
import { anularFactura } from '@/servidor/proveedores';

export default async function Compra({ params, searchParams }) {
  const ctx = await requerir(searchParams, 'proveedores'), { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [f] = await facturasConPendiente(ctx.empresasCon('proveedores'), { id });
  if (!f) notFound();
  const costos = ctx.empresasCon('inventario_costos').includes(f.empresa_id);
  const [doc, lineas, pago, adjuntos, quien] = await Promise.all([
    f.documento_id ? uno('select * from inv_documentos where id = $1', [f.documento_id]) : null,
    f.documento_id ? sql(`select m.id, m.cantidad, m.costo_unitario, m.valor, m.seriales, p.id producto, p.codigo, p.descripcion from inv_movimientos m join productos p on p.id = m.producto_id where m.documento_id = $1 and m.tipo = 'entrada' order by m.id`, [f.documento_id]) : [],
    f.pago_id ? uno('select m.fecha, m.monto, c.nombre cuenta from movimientos m join cuentas c on c.id = m.cuenta_id where m.id = $1', [f.pago_id]) : null,
    sql('select id, nombre, tipo from comprobantes where factura_id = $1 order by creado_en', [id]),
    f.creado_por ? uno('select nombre from miembros where user_id = $1 limit 1', [f.creado_por]) : null]);
  const n = f.numero_compra ? numeroCompra(f.numero_compra) : 'Factura', valor = lineas.reduce((s, l) => s + Number(l.valor), 0);
  const anula = (!f.documento_id || ctx.empresasCon('inventario').includes(f.empresa_id));
  return <>
    <Encabezado titulo={`${f.numero_compra ? 'Compra ' : ''}${n}`} sub={`${f.proveedor} · ${f.empresa}`}>
      <Link className="btn-sec btn-link" href={`/proveedores/${f.proveedor_id}`}>Cuenta de {f.proveedor}</Link><Link className="btn btn-link" href="/compras/nueva">Registrar otra</Link></Encabezado>
    {ctx.sp.nueva && <p className="aviso ok">Compra guardada{doc ? ': la mercancía ya está en la bodega' : ''}{pago ? `${doc ? ' y' : ':'} el pago quedó en el Libro diario` : ''}.</p>}
    <div className="kpis">
      <div className="kpi"><div className="et">Total de la compra</div><div className="va">{cop(f.monto)}</div><div className="de">{fecha(f.fecha)}</div></div>
      <div className="kpi"><div className="et">Falta por pagar</div><div className={`va ${f.pendiente > 0 ? 'neg' : ''}`}>{cop(f.pendiente)}</div><div className="de">{f.pendiente > 0 && f.fecha_vencimiento ? `Vence el ${fecha(f.fecha_vencimiento)}` : 'Los pagos cubren primero lo más antiguo'}</div></div>
      <div className="kpi"><div className="et">Estado</div><div className="va"><Chip>{estadoFactura(f, hoy())}</Chip></div>{f.pendiente > 0 && <div className="de"><Link href={`/proveedores/${f.proveedor_id}#pagar`}>Registrar un pago</Link></div>}</div>
    </div>
    <section className="caja"><h2>{doc ? 'Lo que entró a la bodega' : 'Datos de la compra'}</h2>
      {doc && <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Producto</th><th className="n">Cantidad</th>{costos && <><th className="n">Costo por unidad</th><th className="n">Total</th></>}</tr></thead>
        <tbody>{lineas.map(l => <tr key={l.id}><td className="t-tit">{l.descripcion} <span className="muted">· {l.codigo}</span>{l.seriales && <div className="muted">{l.seriales.join(', ')}</div>}</td><td className="n" data-label="Cantidad">{num(l.cantidad)}</td>{costos && <><td className="n" data-label="Costo por unidad">{cop(l.costo_unitario)}</td><td className="n t-mon">{cop(l.valor)}</td></>}</tr>)}
          {costos && f.monto - valor >= 1 && <tr><td className="t-tit">Flete u otros cargos</td><td /><td /><td className="n t-mon">{cop(f.monto - valor)}</td></tr>}</tbody></table></div>}
      <dl className="datos"><dt>Para</dt><dd>{DESTINO[f.destino]}</dd>{f.numero && <><dt>Factura</dt><dd>{f.numero}</dd></>}{doc && <><dt>Entrada</dt><dd>{ctx.puede('inventario') ? <Link href={`/inventario/doc/${doc.id}`}>{numeroInv(doc)}</Link> : numeroInv(doc)}</dd></>}
        {pago && <><dt>Pagado al registrar</dt><dd>{cop(pago.monto)} · {pago.cuenta} · {fecha(pago.fecha)}</dd></>}{f.observaciones && <><dt>Nota</dt><dd>{f.observaciones}</dd></>}<dt>Registró</dt><dd>{quien?.nombre ?? '—'} · {fechaHora(f.creado_en)}</dd></dl>
      <h3>Factura en foto o PDF</h3><Comprobantes destino="factura" id={f.id} lista={adjuntos} />
    </section>
    {anula && <section className="caja no-imprimir"><details><summary>Anular esta compra</summary>
      <p className="muted">Solo si se registró por error. {doc && 'La mercancía sale de la bodega. '}Se quita la deuda y queda en el historial de cambios.</p>
      <FormAccion action={anularFactura} boton="Anular compra" confirmar={`¿Anular ${n} de ${f.proveedor} por ${cop(f.monto)}?`}><input type="hidden" name="factura_id" value={f.id} />
        <label className="ancho">¿Por qué?<input name="motivo" required maxLength={300} /></label>
        {pago && ctx.empresasCon('libro').includes(f.empresa_id) && <label className="casilla ancho"><input type="checkbox" name="quitar_pago" /> La plata tampoco salió: quitar también el pago de {cop(pago.monto)} del Libro diario</label>}</FormAccion></details></section>}
  </>;
}
