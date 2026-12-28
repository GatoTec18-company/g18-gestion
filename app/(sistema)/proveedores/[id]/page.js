import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { DESTINO, estadoFactura, facturasConPendiente, medios, numeroCompra, proveedor } from '@/lib/proveedores';
import { Chip, Encabezado, Vacio } from '@/components/ui/Comunes';
import CamposDePago from '@/components/formularios/CamposDePago';
import FormAccion from '@/components/formularios/FormAccion';
import { pagarProveedor } from '@/servidor/proveedores';

// Estado de cuenta de un proveedor: compras, pagos y cuánto se le debía después de cada uno
export default async function CuentaProveedor({ params, searchParams }) {
  const ctx = await requerir(searchParams, 'proveedores'), { id } = await params, mias = ctx.empresasCon('proveedores'), hoy = hoyCol();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const p = await proveedor(id);
  if (!p || !mias.includes(p.empresa_id)) notFound();
  const paga = ctx.puede('libro');
  const [facturas, pagos, m] = await Promise.all([facturasConPendiente(mias, { proveedor: id }),
    sql(`select m.id, m.fecha, m.concepto, m.monto, m.empresa_id, m.creado_en, c.nombre cuenta, split_part(x.nombre, ' ', 1) pago from movimientos m join cuentas c on c.id = m.cuenta_id join empresas x on x.id = m.empresa_id
      where m.tercero_id = $1 and m.tipo = 'egreso' and m.clase = 'operacion'`, [id]), paga ? medios(ctx.empresa.id) : null]);
  let saldo = 0;
  const cuenta = [...facturas.map(f => ({ ...f, f: true })), ...pagos].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (b.f ? 1 : 0) - (a.f ? 1 : 0) || +new Date(a.creado_en) - +new Date(b.creado_en)))
    .map(x => ({ ...x, saldo: (saldo += x.f ? Number(x.monto) : -Number(x.monto)) })).reverse();
  const vencidas = facturas.filter(f => estadoFactura(f, hoy) === 'Vencida');
  return <>
    <Encabezado titulo={p.nombre} sub={`Proveedor de ${p.empresa}${p.telefono ? ` · ${p.telefono}` : ''}`}><Link className="btn-sec btn-link" href="/proveedores">← Proveedores</Link>
      {p.empresa_id === ctx.empresa.id && !p.proveedor_archivado && <Link className="btn btn-link" href={`/compras/nueva?proveedor=${id}`}>Registrar compra</Link>}</Encabezado>
    {ctx.sp.anulada && <p className="aviso ok">Compra anulada{ctx.sp.anulada === 'bodega' ? ': la mercancía salió de la bodega. Si se había pagado algo, ese pago sigue en el Libro diario' : ctx.sp.anulada === 'pago' ? ': también se quitó el pago del Libro diario' : ''}.</p>}
    <div className="kpis">
      <div className="kpi"><div className="et">{p.saldo < 0 ? 'Pagado sin compra registrada' : 'Se le debe'}</div><div className={`va ${p.saldo > 0 ? 'neg' : ''}`}>{cop(Math.abs(p.saldo))}</div><div className="de">{p.saldo < 0 ? <>Falta registrar compras o <Link href="/proveedores/al-dia">decir cuánto se le debe hoy</Link></> : p.cupo_credito > 0 ? `Cupo libre: ${cop(p.cupo_credito - p.saldo)}` : ''}</div></div>
      <div className="kpi"><div className="et">Vencido</div><div className={`va ${vencidas.length ? 'neg' : ''}`}>{cop(vencidas.reduce((s, f) => s + Number(f.pendiente), 0))}</div></div>
      <div className="kpi"><div className="et">Pagado en total</div><div className="va">{cop(p.pagado)}</div><div className="de">{pagos.length} {pagos.length === 1 ? 'pago' : 'pagos'}</div></div>
    </div>
    {paga && <section className="caja" id="pagar"><h2>Registrar un pago o abono <small>sale de {ctx.empresa.nombre}</small></h2>
      <FormAccion key={ctx.empresa.id} action={pagarProveedor} boton="Registrar pago"><input type="hidden" name="proveedor_id" value={id} />
        <label>Valor<input name="monto" inputMode="numeric" required placeholder={p.saldo > 0 ? `Debes ${cop(p.saldo)}` : '0'} /></label>
        <CamposDePago hoy={hoy} {...m} />
        <label>Nota<input name="nota" maxLength={120} placeholder="Opcional" /></label></FormAccion>
      <p className="muted">Queda como egreso en el Libro diario y cubre primero las compras más antiguas. No lo anotes otra vez allá.</p></section>}
    <section className="caja"><h2>Movimientos</h2>
      {cuenta.length === 0 ? <Vacio>Todavía no hay compras ni pagos con este proveedor.</Vacio> : <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Fecha</th><th>Qué fue</th><th className="n">Compra</th><th className="n">Pago</th><th className="n">Se le debía</th></tr></thead>
        <tbody>{cuenta.map(x => <tr key={x.id}><td className="nw" data-label="Fecha">{fecha(x.fecha)}</td>
          <td className="t-tit">{x.f ? <>{x.corte ? DESTINO.saldo_inicial : <Link href={`/proveedores/compra/${x.id}`}>{x.numero_compra ? numeroCompra(x.numero_compra) : 'Factura'}{x.numero ? ` · factura ${x.numero}` : ''}</Link>} <Chip>{estadoFactura(x, hoy)}</Chip>{!x.corte && <div className="muted">{DESTINO[x.destino]}{x.pendiente > 0 && x.fecha_vencimiento ? ` · vence el ${fecha(x.fecha_vencimiento)}` : ''}</div>}</>
            : <>{paga && x.empresa_id === ctx.empresa.id ? <Link href={`/libro/movimiento/${x.id}`}>{x.concepto}</Link> : x.concepto}<div className="muted">{x.cuenta} · pagó {x.pago}</div></>}</td>
          <td className="n" data-label="Compra">{x.f ? cop(x.monto) : ''}</td><td className="n pos" data-label="Pago">{x.f ? '' : cop(x.monto)}</td><td className="n" data-label="Se le debía"><b>{x.saldo < 0 ? '—' : cop(x.saldo)}</b></td></tr>)}</tbody></table></div>}
    </section>
  </>;
}
