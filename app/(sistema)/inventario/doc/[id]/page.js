import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, fechaHora, num } from '@/lib/formato';
import { empresasInventario, puedeVerInventario } from '@/lib/inventario';
import { numeroInv } from '@/lib/inventarioMov';
import { numeroCompra } from '@/lib/proveedores';
import { lineasVenta } from '@/lib/ventasProductos';
import { Encabezado } from '@/components/ui/Comunes';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import { anularDocumentoInventario } from '@/servidor/inventario';

const NOMBRE = { entrada: 'Entrada de mercancía', traslado: 'Traslado entre empresas', ajuste: 'Daño o pérdida', venta: 'Productos vendidos', devolucion: 'Devolución de un cliente' };

export default async function Documento({ params, searchParams }) {
  const ctx = await contexto(searchParams), { id } = await params;
  if (!puedeVerInventario(ctx)) redirect('/sin-permiso');
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await uno(`select d.*, e.nombre empresa, x.nombre destino, c.producto compra, (select nombre from miembros where user_id = d.creado_por limit 1) creo, (select nombre from miembros where user_id = d.anulado_por limit 1) anulo
    from inv_documentos d join empresas e on e.id = d.empresa_id left join empresas x on x.id = d.destino_id left join compras c on c.id = d.compra_id where d.id = $1`, [id]);
  const veo = empresasInventario(ctx);
  if (!d || !(veo.includes(d.empresa_id) || veo.includes(d.destino_id))) notFound();
  const costos = ctx.empresasCon('inventario_costos').includes(d.empresa_id), mias = ctx.empresasCon('inventario');
  const lineas = d.tipo === 'venta' ? (await lineasVenta(id)).map((l, k) => ({ ...l, id: k, producto: l.producto_id, costo_unitario: l.costo_total === null ? null : l.costo_total / l.cantidad, valor: l.costo_total ?? 0 })) : await sql(`select m.id, m.cantidad, m.costo_unitario, m.valor, m.seriales, p.id producto, p.codigo, p.descripcion from inv_movimientos m join productos p on p.id = m.producto_id
    where m.documento_id = $1 and m.tipo not in ('anulacion', 'traslado_entra') order by m.id`, [id]);
  const deVenta = d.venta_id ? await uno('select numero from ventas where id = $1', [d.venta_id]) : null;
  const compra = d.tipo === 'entrada' ? await uno('select id, numero_compra from facturas_proveedor where documento_id = $1', [id]) : null;
  const devolucion = d.tipo === 'devolucion' ? await uno('select id from venta_devoluciones where documento_id = $1', [id]) : null;
  const anula = !compra && !devolucion && !d.anulado_en && !deVenta?.numero && mias.includes(d.empresa_id) && (!d.destino_id || mias.includes(d.destino_id));
  return <>
    <Encabezado titulo={`${NOMBRE[d.tipo]} ${numeroInv(d)}`} sub={`${d.destino ? `De ${d.empresa} a ${d.destino}` : `Bodega de ${d.empresa}`} · ${fechaHora(d.creado_en)}`}><Acciones /></Encabezado>
    <p className="no-imprimir"><Link className="btn-sec btn-link" href="/inventario">← Inventario</Link> <Link className="btn-sec btn-link" href={devolucion ? `/ventas/devolucion/${devolucion.id}` : d.tipo === 'venta' ? `/ventas/productos?dia=${d.fecha}` : `/inventario/nuevo?tipo=${d.tipo}`}>{devolucion ? 'Ver la devolución' : 'Registrar otro'}</Link></p>
    {ctx.sp.nuevo && !d.anulado_en && <p className="aviso ok">Listo: las existencias ya están al día.</p>}
    {d.anulado_en && <p className="aviso error">Anulado por {d.anulo ?? '—'} el {fechaHora(d.anulado_en)}: {d.motivo_anulacion}</p>}
    <section className="caja"><h2>Productos</h2>
      <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Producto</th><th>Código</th><th className="n">Cantidad</th>{costos && <><th className="n">Costo por unidad</th><th className="n">Valor</th></>}</tr></thead>
        <tbody>{lineas.map(l => <tr key={l.id}><td className="t-tit">{l.producto ? <Link href={`/inventario/${l.producto}`}>{l.descripcion}</Link> : l.descripcion}{l.seriales && <div className="muted">{l.seriales.join(', ')}</div>}{l.descontado === false && <div className="muted">No se descontó de la bodega</div>}</td><td data-label="Código">{l.codigo}</td><td className="n" data-label="Cantidad">{num(Math.abs(l.cantidad))}</td>
          {costos && <><td className="n" data-label="Costo por unidad">{l.costo_unitario === null ? <span className="neg">Falta</span> : cop(l.costo_unitario)}</td><td className="n" data-label="Valor">{cop(Math.abs(l.valor))}</td></>}</tr>)}</tbody>
        <tfoot><tr><td>Total</td><td /><td className="n">{num(lineas.reduce((s, l) => s + Math.abs(l.cantidad), 0))}</td>{costos && <><td /><td className="n">{cop(lineas.reduce((s, l) => s + Math.abs(l.valor), 0))}</td></>}</tr></tfoot></table></div>
      <dl className="datos">
        {d.motivo && <><dt>Motivo</dt><dd>{d.motivo}</dd></>}{d.proveedor && <><dt>Proveedor</dt><dd>{d.proveedor}</dd></>}{compra && <><dt>Compra</dt><dd>{ctx.empresasCon('proveedores').includes(d.empresa_id) ? <Link href={`/proveedores/compra/${compra.id}`}>{numeroCompra(compra.numero_compra)}</Link> : numeroCompra(compra.numero_compra)}</dd></>}{d.factura && <><dt>{d.compra_id ? 'N° de pedido' : 'Factura'}</dt><dd>{d.factura}</dd></>}{d.compra && <><dt>Compra</dt><dd>{d.compra}</dd></>}
        {d.tipo === 'venta' && <><dt>Día de la venta</dt><dd>{fecha(d.fecha)}</dd></>}{d.nota && <><dt>Nota</dt><dd>{d.nota}</dd></>}<dt>Registró</dt><dd>{d.creo ?? '—'}</dd></dl>
    </section>
    {anula && <section className="caja no-imprimir"><h2>Anular <small>devuelve las existencias a como estaban; el documento queda en la historia</small></h2>
      <FormAccion action={anularDocumentoInventario} boton="Anular documento" confirmar={`¿Anular ${numeroInv(d)}?`}><input type="hidden" name="id" value={d.id} /><label className="ancho">¿Por qué?<input name="motivo" required maxLength={300} /></label></FormAccion></section>}
  </>;
}
