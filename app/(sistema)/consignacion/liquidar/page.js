import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { fechaValida } from '@/lib/entrada';
import { calcularLiquidacion, numeroDoc, ventasPorLiquidar } from '@/lib/consignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { crearLiquidacion } from '@/servidor/consignacion';

// Liquidar: las ventas aprobadas sin liquidar hasta una fecha de corte, con lo que la tienda debe pagar.
export default async function Liquidar({ searchParams }) {
  const ctx = await requerir(searchParams, 'consignacion');
  const tiendas = await sql(`select c.*, (select count(*)::int from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id
      where v.consignatario_id = c.id and v.estado = 'aprobado' and vl.liquidacion_id is null) pendientes
    from consignatarios c where c.empresa_id = any($1) order by c.nombre`, [ctx.empresasCon('consignacion')]);
  const c = tiendas.find(x => x.id === ctx.sp.c) ?? null;
  const corte = fechaValida(ctx.sp.corte) && ctx.sp.corte <= hoy() ? ctx.sp.corte : hoy();
  const lineas = c ? await ventasPorLiquidar(c.id, corte) : [];
  const t = c && calcularLiquidacion(lineas, c);
  const conPendientes = tiendas.filter(x => x.pendientes > 0);
  return (
    <>
      <Encabezado titulo="Liquidar ventas en consignación" sub="Lo que la tienda nos debe por las ventas aprobadas. Cada venta se liquida una sola vez." />
      <p><Link href="/consignacion?tab=cartera" className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <h2>Consignatario</h2>
        {conPendientes.length === 0 ? <Vacio>No hay ventas aprobadas por liquidar.</Vacio> : (
          <div className="filtros">{conPendientes.map(x => <Link key={x.id} href={`/consignacion/liquidar?c=${x.id}`} className={c?.id === x.id ? 'activo' : ''}>{x.codigo} · {x.nombre} ({x.pendientes})</Link>)}</div>)}
      </section>
      {c && (
        <section className="caja">
          <h2>{c.nombre} <small>{c.modelo === 'comision' ? `comisión ${Number(c.comision_pct)}%` : 'precio pactado'} · IVA {Number(c.iva_pct)}% · retención {Number(c.retencion_pct)}% · plazo {c.plazo_dias} días</small></h2>
          <form className="filtros" method="get">
            <input type="hidden" name="c" value={c.id} />
            <label>Ventas hasta<input type="date" name="corte" defaultValue={corte} max={hoy()} /></label>
            <button className="btn-sec">Ver</button>
          </form>
          {lineas.length === 0 ? <Vacio>No hay ventas aprobadas hasta el {fecha(corte)}.</Vacio> : (<>
            <div className="tabla-cont"><table>
              <thead><tr><th>Reporte</th><th>Fecha</th><th>Producto</th><th className="n">Cant.</th><th className="n">Venta</th><th className="n">Pactado</th></tr></thead>
              <tbody>{lineas.map(l => (
                <tr key={l.id}><td><Link href={`/consignacion/doc/rv/${l.venta_id}`}>{numeroDoc('RV', l.rv_numero)}</Link></td><td>{fecha(l.fecha)}</td>
                  <td>{l.codigo} · {l.descripcion}{l.seriales && <div className="muted">{l.seriales.join(', ')}</div>}</td><td className="n">{l.cantidad}</td>
                  <td className="n">{cop(l.cantidad * l.precio_venta - l.descuento)}</td><td className="n">{cop(l.cantidad * l.precio_pactado)}</td></tr>))}</tbody>
            </table></div>
            <dl className="datos">
              <dt>Unidades</dt><dd>{t.unidades}</dd>
              <dt>Venta de la tienda</dt><dd>{cop(t.venta_bruta)}</dd>
              {c.modelo === 'comision' ? <><dt>Comisión ({Number(c.comision_pct)}%)</dt><dd>− {cop(t.comision)}</dd></> : <><dt>Valor pactado</dt><dd>{cop(t.valor_pactado)}</dd></>}
              <dt>Subtotal</dt><dd>{cop(t.subtotal)}</dd>
              {t.iva > 0 && <><dt>IVA ({Number(c.iva_pct)}%)</dt><dd>+ {cop(t.iva)}</dd></>}
              {t.retencion > 0 && <><dt>Retención ({Number(c.retencion_pct)}%)</dt><dd>− {cop(t.retencion)}</dd></>}
              <dt><b>Total a pagar</b></dt><dd><b>{cop(t.total)}</b></dd>
            </dl>
            <FormAccion action={crearLiquidacion} boton="Emitir liquidación" limpiar={false} confirmar={`¿Emitir la liquidación por ${cop(t.total)}? Estas ventas quedan liquidadas.`}>
              <input type="hidden" name="consignatario_id" value={c.id} />
              <input type="hidden" name="corte" value={corte} />
              {lineas.map(l => <input key={l.id} type="hidden" name="linea" value={l.id} />)}
              <label>Fecha de la liquidación<input type="date" name="fecha" defaultValue={hoy()} max={hoy()} required /></label>
              <label className="ancho">Observaciones<input name="observaciones" maxLength={500} /></label>
            </FormAccion>
          </>)}
        </section>)}
    </>
  );
}
