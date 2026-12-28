import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha, fechaHora, num } from '@/lib/formato';
import { fechaValida } from '@/lib/entrada';
import { bodega } from '@/lib/inventario';
import { masDias } from '@/lib/tablero';
import { anotaVendidos, numeroVenta, vendidosDelDia, veTodosVendidos, veVendidos } from '@/lib/ventasProductos';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import LineasInventario from '@/components/formularios/LineasInventario';
import { anotarVendidos, anularVendidos } from '@/servidor/inventario';

const uuid = v => /^[0-9a-f-]{36}$/i.test(v ?? '');

export default async function ProductosVendidos({ searchParams }) {
  const ctx = await contexto(searchParams);
  if (!veVendidos(ctx)) redirect('/sin-permiso');
  const { sp } = ctx, e = ctx.empresa.id, hoy = hoyCol(), anota = anotaVendidos(ctx), todos = veTodosVendidos(ctx), maneja = ctx.puede('inventario'), costos = ctx.puede('inventario_costos');
  const venta = uuid(sp.venta) ? await uno(`select v.id, v.fecha, v.total, v.producto, v.revision, v.empresa_id, t.nombre cliente, exists (select 1 from inv_documentos d where d.venta_id = v.id and d.anulado_en is null) anotada
    from ventas v left join terceros t on t.id = v.cliente_id where v.id = $1 and v.empresa_id = $2 and ($3 or v.registrado_por = $4)`, [sp.venta, e, todos, ctx.usuario.id]) : null;
  const sirve = venta && !venta.anotada && venta.revision !== 'rechazada';
  const dia = venta?.fecha ?? (fechaValida(sp.dia) && sp.dia <= hoy ? sp.dia : hoy);
  const [docs, catalogo, [libro]] = await Promise.all([vendidosDelDia(e, dia, todos ? null : ctx.usuario.id), anota ? bodega(e) : [],
    ctx.puede('libro') ? sql(`select sum(m.monto)::float8 total from movimientos m where m.empresa_id = $1 and m.fecha = $2 and m.tipo = 'ingreso' and m.clase = 'operacion' and m.concepto like 'Ventas del día%'`, [e, dia]) : [{ total: null }]]);
  const vivos = docs.filter(d => !d.anulado_en), lineas = vivos.flatMap(d => d.lineas), sum = (l, f) => l.reduce((s, x) => s + f(x), 0);
  const vendido = sum(lineas, l => l.cantidad * l.precio), delDia = sum(vivos, d => sum(d.lineas, l => l.cantidad * l.precio) * (d.venta_id ? d.venta_contado / d.venta_total : 1)), conCosto = lineas.filter(l => l.costo_total !== null);
  const productos = catalogo.filter(p => p.activo).map(p => ({ id: p.id, codigo: p.codigo, descripcion: p.descripcion, serial: p.maneja_serial, hay: p.existencias, contado: !!p.contado_en, seriales: p.seriales ?? [], precio: p.precio_ref }));
  const ir = d => `/ventas/productos?dia=${d}`;
  return <>
    <Encabezado titulo="Productos vendidos" sub={`${ctx.empresa.nombre} · ${dia === hoy ? 'hoy, ' : ''}${fecha(dia)}${todos ? '' : ' · lo que anotaste tú'}`}>
      <div className="filtros no-imprimir"><Link href={ir(masDias(dia, -1))} aria-label="Día anterior">←</Link>{dia !== hoy && <><Link href={ir(masDias(dia, 1))} aria-label="Día siguiente">→</Link><Link href={ir(hoy)}>Hoy</Link></>}</div>
    </Encabezado>
    <div className="kpis">
      <div className="kpi"><div className="et">Unidades vendidas</div><div className="va">{num(sum(lineas, l => l.cantidad))}</div><div className="de">{vivos.length === 1 ? '1 lista' : `${vivos.length} listas`}</div></div>
      <div className="kpi"><div className="et">Valor de los productos</div><div className="va">{cop(vendido)}</div><div className="de">Según el precio anotado</div></div>
      {ctx.puede('libro') && <div className="kpi"><div className="et">Total del día en el Libro</div><div className="va">{libro.total === null ? '—' : cop(libro.total)}</div><div className="de">{libro.total === null ? <Link href={`/libro?mes=${dia.slice(0, 7)}&dia=${dia}`}>Falta anotarlo</Link> : delDia > libro.total ? `Los productos suman ${cop(delDia - libro.total)} más` : delDia < libro.total ? `${cop(libro.total - delDia)} sin producto anotado` : 'Cuadra con los productos'}</div></div>}
      {costos && <div className="kpi"><div className="et">Costo de lo vendido</div><div className="va">{conCosto.length ? cop(sum(conCosto, l => l.costo_total)) : '—'}</div><div className="de">{conCosto.length < lineas.length ? `${lineas.length - conCosto.length} sin costo` : 'De los productos anotados'}</div></div>}
    </div>
    {anota && <section className="caja">
      <h2>{sirve ? 'Productos de esta venta' : '¿Qué se vendió?'}</h2>
      {uuid(sp.venta) && !sirve && <p className="aviso">{!venta ? 'Esa venta no está en esta empresa.' : venta.anotada ? 'Listo: esa venta ya tiene sus productos anotados. Están abajo.' : 'Esa venta fue rechazada.'}</p>}
      {sirve && <p><b>{venta.producto ?? 'Venta por confirmar'}</b>{venta.cliente ? ` · ${venta.cliente}` : ''} · {cop(venta.total)} · <Link href={ir(dia)}>No es esta venta</Link></p>}
      {productos.length === 0 ? <Vacio>Todavía no hay productos en el catálogo. Se crean en Inventario.</Vacio> :
        <FormAccion key={`${e}${dia}${sirve ? venta.id : ''}`} action={anotarVendidos} boton="Guardar lo vendido">
          {sirve ? <input type="hidden" name="venta_id" value={venta.id} /> : <input type="hidden" name="fecha" value={dia} />}
          <LineasInventario productos={productos} tipo="venta" totalCompra={sirve ? Number(venta.total) : null} />
          <label className="ancho">Nota<input name="nota" maxLength={300} placeholder="Opcional" /></label>
        </FormAccion>}
      {!sirve && ctx.puede('ventas_registrar') && <p className="muted">Esta lista es para anotar varias ventas juntas. <b>Lo que ya registraste en <Link href="/ventas/nueva">Vender</Link> no lo anotes otra vez aquí</b>: ya aparece abajo.</p>}
      <p className="muted">Descuenta los productos de la bodega de {ctx.empresa.nombre}. No registra plata: {sirve ? 'el pago sigue en esa venta' : 'el total del día se sigue anotando en el Libro diario'}. Los pedidos bajo encargo y las ventas de las tiendas no van aquí.</p>
    </section>}
    <section className="caja"><h2>Anotado este día</h2>
      {docs.length === 0 ? <Vacio>No hay productos anotados este día.</Vacio> : docs.map(d => <div key={d.id} className="vendido">
        <h3>{d.doc} {d.anulado_en && <span className="chip rojo">Anulado</span>}{d.venta_numero ? <Link className="chip azul" href={`/ventas/${d.venta_id}`}>Venta {numeroVenta(d.venta_numero)}</Link> : d.venta_id && <span className="chip azul">Venta por confirmar{d.venta_producto ? `: ${d.venta_producto}` : ''}</span>} <small className="muted">{d.creo ?? '—'} · {fechaHora(d.creado_en)}</small></h3>
        <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Producto</th><th className="n">Cantidad</th><th className="n">Precio</th><th className="n">Total</th>{costos && <th className="n">Costo</th>}</tr></thead>
          <tbody>{d.lineas.map((l, i) => <tr key={i}><td className="t-tit">{l.descripcion} {l.codigo && <span className="muted">· {l.codigo}</span>}{l.seriales && <div className="muted">{l.seriales.join(', ')}</div>}{!l.descontado && <div className="muted">{l.producto_id ? 'No se descontó de la bodega' : 'No está en el catálogo'}</div>}</td>
            <td className="n" data-label="Cantidad">{num(l.cantidad)}</td><td className="n" data-label="Precio">{cop(l.precio)}</td><td className="n" data-label="Total">{cop(l.cantidad * l.precio)}</td>{costos && <td className="n" data-label="Costo">{l.costo_total === null ? <span className="neg">Falta</span> : cop(l.costo_total)}</td>}</tr>)}</tbody></table></div>
        {d.nota && <p className="muted">{d.nota}</p>}{d.anulado_en && <p className="muted">Motivo: {d.motivo_anulacion}</p>}
        {!d.anulado_en && !d.venta_numero && (maneja || (anota && d.creado_por === ctx.usuario.id && fechaHora(d.creado_en).startsWith(fecha(hoy)))) && <details className="mini-det no-imprimir"><summary>Anular</summary>
          <FormAccion action={anularVendidos} boton="Anular" confirmar={`¿Anular ${d.doc}? Lo que se descontó vuelve a la bodega.`}><input type="hidden" name="id" value={d.id} /><label className="ancho">¿Por qué?<input name="motivo" required maxLength={300} /></label></FormAccion></details>}
      </div>)}
    </section>
  </>;
}
