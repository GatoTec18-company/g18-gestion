import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fechaHora, num } from '@/lib/formato';
import { AVISA, costoPromedio, empresasInventario, enlaceMov, ESTADO_BODEGA, puedeVerInventario, TIPOS_MOV } from '@/lib/inventario';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import CamposProducto from '@/components/formularios/CamposProducto';
import { corregirCosto, guardarProductoInventario } from '@/servidor/inventario';

export default async function Producto({ params, searchParams }) {
  const ctx = await contexto(searchParams), { id } = await params;
  if (!puedeVerInventario(ctx)) redirect('/sin-permiso');
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const e = ctx.empresa.id, costos = ctx.puede('inventario_costos'), maneja = ctx.puede('inventario');
  const p = await uno(`select p.*, coalesce(i.existencias, 0) existencias, coalesce(i.valor, 0) valor, coalesce(i.falta_costo, false) falta_costo, i.minimo, i.contado_en, coalesce(${AVISA}, false) avisa,
    coalesce((select sum(disponible) from v_consig_inventario v where v.producto_id = p.id and v.empresa_id = $2), 0)::int en_tiendas
    from productos p left join inventario i on i.producto_id = p.id and i.empresa_id = $2 where p.id = $1`, [id, e]);
  if (!p) notFound();
  const [seriales, movs, otras] = await Promise.all([
    sql('select serial, costo, creado_en from inv_seriales where empresa_id = $1 and producto_id = $2 and disponible order by serial', [e, id]),
    sql(`select m.*, (select nombre from miembros where user_id = m.usuario_id limit 1) quien from inv_movimientos m where m.empresa_id = $1 and m.producto_id = $2 order by m.id desc limit 200`, [e, id]),
    sql(`select x.nombre, i.existencias from inventario i join empresas x on x.id = i.empresa_id where i.producto_id = $1 and i.empresa_id <> $2 and i.empresa_id = any($3) and i.contado_en is not null`, [id, e, empresasInventario(ctx)]),
  ]);
  const estado = !p.contado_en ? 'sin' : p.existencias === 0 ? 'agotado' : p.avisa ? 'pocas' : 'disponible', costo = costoPromedio(p);
  return <>
    <Encabezado titulo={p.descripcion} sub={`${p.codigo}${p.referencia ? ` · ${p.referencia}` : ''}${p.activo ? '' : ' · inactivo'}`}><Link className="btn-sec btn-link" href="/inventario">← Inventario</Link></Encabezado>
    <section className="kpis">
      <div className="kpi"><div className="et">En la bodega de {ctx.empresa.nombre}</div><div className="va">{estado === 'sin' && p.existencias === 0 ? '—' : num(p.existencias)}</div><div className="de"><span className={`chip ${ESTADO_BODEGA[estado][1]}`}>{ESTADO_BODEGA[estado][0]}</span></div></div>
      {otras.map(o => <div className="kpi" key={o.nombre}><div className="et">En la bodega de {o.nombre}</div><div className="va">{num(o.existencias)}</div></div>)}
      <div className="kpi"><div className="et">En tiendas a consignación</div><div className="va">{num(p.en_tiendas)}</div></div>
      {costos && <div className="kpi"><div className="et">Costo por unidad</div><div className="va">{p.falta_costo ? 'Falta' : cop(costo ?? p.costo_ref)}</div><div className="de">{p.falta_costo ? 'Escríbelo abajo' : costo === null ? 'De referencia: no hay unidades' : `Lo que hay vale ${cop(p.valor)}`}</div></div>}
      <div className="kpi"><div className="et">Precio de venta</div><div className="va">{cop(p.precio_ref)}</div>{costos && p.precio_ref > 0 && (costo ?? p.costo_ref) > 0 && !p.falta_costo && <div className="de">Ganancia por unidad: {cop(p.precio_ref - (costo ?? p.costo_ref))}</div>}</div>
    </section>
    {p.maneja_serial && <section className="caja"><h2>Seriales en la bodega</h2>
      {seriales.length === 0 ? <Vacio>No hay unidades.</Vacio> : <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Serial o IMEI</th>{costos && <th className="n">Costó</th>}<th>Entró</th></tr></thead>
        <tbody>{seriales.map(s => <tr key={s.serial}><td className="t-tit">{s.serial}</td>{costos && <td className="n" data-label="Costó">{s.costo === null ? <span className="neg">Falta</span> : cop(s.costo)}</td>}<td data-label="Entró">{fechaHora(s.creado_en)}</td></tr>)}</tbody></table></div>}
    </section>}
    {maneja && <section className="caja"><h2>Datos del producto <small>el mínimo es solo de {ctx.empresa.nombre}; lo demás vale para las dos empresas</small></h2>
      <FormAccion key={JSON.stringify([p.codigo, p.descripcion, p.referencia, p.costo_ref, p.precio_ref, p.maneja_serial, p.activo, p.minimo])} action={guardarProductoInventario} boton="Guardar cambios" limpiar={false}><input type="hidden" name="id" value={p.id} /><CamposProducto p={{ ...p, costo_ref: costos ? p.costo_ref : null }} costos={costos} /></FormAccion></section>}
    {maneja && costos && p.existencias > 0 && <section className="caja"><h2>Corregir lo que costó <small>cambia el valor de lo que hay ahora; queda en los movimientos</small></h2>
      <FormAccion action={corregirCosto} boton="Corregir costo"><input type="hidden" name="id" value={p.id} />
        {p.maneja_serial && <label>Serial<select name="serial" required defaultValue=""><option value="" disabled>Elige…</option>{seriales.map(s => <option key={s.serial}>{s.serial}</option>)}</select></label>}
        <label>Costo de cada unidad<input name="costo" inputMode="numeric" required /></label><label className="ancho">Motivo<input name="nota" maxLength={200} placeholder="Opcional" /></label></FormAccion></section>}
    <section className="caja"><h2>Historia</h2>
      {movs.length === 0 ? <Vacio>Todavía no se ha contado en esta bodega.</Vacio> : <div className="tabla-cont"><table className="tarjetas">
        <thead><tr><th>Tipo</th><th>Fecha</th><th>Documento</th><th className="n">Cambio</th><th className="n">Quedan</th>{costos && <th className="n">Costo por unidad</th>}<th>Quién</th></tr></thead>
        <tbody>{movs.map(m => <tr key={m.id}><td className="t-tit"><span className={`chip ${TIPOS_MOV[m.tipo][1]}`}>{TIPOS_MOV[m.tipo][0]}</span>{m.seriales && <div className="muted">{m.seriales.join(', ')}</div>}{m.nota && <div className="muted">{m.nota}</div>}</td>
          <td data-label="Fecha">{fechaHora(m.creado_en)}</td><td data-label="Documento">{enlaceMov(m, ctx) ? <Link href={enlaceMov(m, ctx)}>{m.documento}</Link> : m.documento}</td><td className={`n ${m.cantidad > 0 ? 'pos' : m.cantidad < 0 ? 'neg' : ''}`} data-label="Cambio">{m.cantidad > 0 ? '+' : ''}{m.cantidad ? num(m.cantidad) : '—'}</td>
          <td className="n" data-label="Quedan">{num(m.quedan)}</td>{costos && <td className="n" data-label="Costo por unidad">{cop(m.costo_unitario)}</td>}<td data-label="Quién">{m.quien ?? '—'}</td></tr>)}</tbody></table></div>}
    </section>
  </>;
}
