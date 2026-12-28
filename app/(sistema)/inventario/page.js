import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, fechaHora, num } from '@/lib/formato';
import { bodega, enlaceMov, ESTADO_BODEGA, puedeVerInventario, TIPOS_MOV } from '@/lib/inventario';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import CamposProducto from '@/components/formularios/CamposProducto';
import ConteoBodega from '@/components/formularios/ConteoBodega';
import CargaExcel from '@/components/formularios/CargaExcel';
import { cargarInventario, guardarConteo, guardarProductoInventario } from '@/servidor/inventario';

const NORM = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const VER = [['todos', 'Todos'], ['alerta', 'Por agotarse o agotados'], ['sin', 'Sin contar'], ['inactivos', 'Inactivos']];

export default async function Inventario({ searchParams }) {
  const ctx = await contexto(searchParams);
  if (!puedeVerInventario(ctx)) redirect('/sin-permiso');
  const e = ctx.empresa.id, maneja = ctx.puede('inventario'), costos = ctx.puede('inventario_costos');
  const tabs = [['productos', 'Productos y existencias'], ...(maneja ? [['contar', 'Contar la bodega'], ['excel', 'Cargar desde Excel']] : []), ['movimientos', 'Movimientos']];
  const tab = tabs.some(([k]) => k === ctx.sp.tab) ? ctx.sp.tab : 'productos';
  const url = o => `/inventario?${new URLSearchParams(Object.entries(o).filter(([, v]) => v))}`;
  let cuerpo;

  if (tab === 'movimientos') {
    const movs = await sql(`select m.*, p.codigo, p.descripcion, (select nombre from miembros where user_id = m.usuario_id limit 1) quien
      from inv_movimientos m join productos p on p.id = m.producto_id where m.empresa_id = $1 order by m.id desc limit 300`, [e]);
    cuerpo = <section className="caja">
      <h2>Movimientos <small>cada cambio de existencias, con quién lo hizo; no se pueden borrar</small></h2>
      {movs.length === 0 ? <Vacio>Todavía no hay movimientos. El primero será tu conteo de la bodega.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>Producto</th><th>Fecha</th><th>Tipo</th><th>Documento</th><th className="n">Cambio</th><th className="n">Quedan</th>{costos && <th className="n">Costo por unidad</th>}<th>Quién</th></tr></thead>
          <tbody>{movs.map(m => (
            <tr key={m.id}><td className="t-tit"><Link href={`/inventario/${m.producto_id}`}>{m.descripcion}</Link>{m.seriales && <div className="muted">{m.seriales.join(', ')}</div>}{m.nota && <div className="muted">{m.nota}</div>}</td>
              <td data-label="Fecha">{fechaHora(m.creado_en)}</td><td data-label="Tipo"><span className={`chip ${TIPOS_MOV[m.tipo][1]}`}>{TIPOS_MOV[m.tipo][0]}</span></td><td data-label="Documento">{enlaceMov(m, ctx) ? <Link href={enlaceMov(m, ctx)}>{m.documento}</Link> : m.documento}</td>
              <td className={`n ${m.cantidad > 0 ? 'pos' : m.cantidad < 0 ? 'neg' : ''}`} data-label="Cambio">{m.cantidad > 0 ? '+' : ''}{m.cantidad ? num(m.cantidad) : '—'}</td><td className="n" data-label="Quedan">{num(m.quedan)}</td>
              {costos && <td className="n" data-label="Costo por unidad">{cop(m.costo_unitario)}</td>}<td data-label="Quién">{m.quien ?? '—'}</td></tr>))}</tbody>
        </table></div>)}
      {movs.length === 300 && <p className="muted">Se muestran los últimos 300. En la ficha de cada producto está su historia.</p>}
    </section>;
  } else if (tab === 'excel') {
    cuerpo = <section className="caja">
      <h2>Cargar desde Excel <small>productos nuevos, precios y cantidades de una sola vez</small></h2>
      <ol className="pasos">
        <li><a href="/api/inventario" download>Descarga la plantilla</a>: ya trae los productos que existen.</li>
        <li>Escribe la cantidad que hay en la bodega de <b>{ctx.empresa.nombre}</b> y agrega abajo los productos que falten. Lo que dejes vacío no se cambia.</li>
        <li>Súbela aquí. Primero te muestro qué va a pasar; nada se guarda hasta que confirmes.</li>
      </ol>
      <CargaExcel action={cargarInventario} costos={costos} />
    </section>;
  } else {
    const todos = await bodega(e), activos = todos.filter(p => p.activo);
    if (tab === 'contar') {
      cuerpo = <section className="caja">
        <h2>Contar la bodega de {ctx.empresa.nombre} <small>puedes guardar por partes</small></h2>
        <p className="muted">Escribe lo que ves en tu local. Lo que dejes vacío no se cambia. No cuentes la mercancía que ya está en tiendas a consignación.</p>
        {activos.length === 0 ? <Vacio>No hay productos. Créalos en &quot;Productos y existencias&quot; o cárgalos desde Excel.</Vacio>
          : <ConteoBodega action={guardarConteo} costos={costos} productos={activos.map(p => ({ id: p.id, codigo: p.codigo, descripcion: p.descripcion, referencia: p.referencia, serial: p.maneja_serial,
            hay: p.existencias, contado: p.contado_en ? fecha(new Date(p.contado_en).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })) : null, seriales: p.seriales ?? [], ...(costos && { costo: p.costo ?? p.costo_ref }) }))} />}
      </section>;
    } else {
      const ver = VER.some(([k]) => k === ctx.sp.ver) ? ctx.sp.ver : 'todos', q = String(ctx.sp.q ?? '').trim().slice(0, 60), b = NORM(q);
      const avisan = activos.filter(p => p.avisa), sin = activos.filter(p => p.estado === 'sin');
      const lista = (ver === 'alerta' ? avisan : ver === 'sin' ? sin : ver === 'inactivos' ? todos.filter(p => !p.activo) : activos)
        .filter(p => !b || NORM(`${p.codigo} ${p.descripcion} ${p.referencia ?? ''} ${(p.seriales ?? []).join(' ')}`).includes(b));
      const faltan = activos.filter(p => p.falta_costo).length;
      cuerpo = <>
        <section className="kpis">
          <div className="kpi"><div className="et">Unidades en la bodega</div><div className="va">{num(activos.reduce((s, p) => s + p.existencias, 0))}</div><div className="de">{activos.filter(p => p.existencias > 0).length} de {activos.length} productos</div></div>
          {costos && <div className="kpi"><div className="et">Valor a costo</div><div className="va">{cop(activos.reduce((s, p) => s + Number(p.valor), 0))}</div><div className="de">{faltan ? <span className="neg">Falta el costo de {faltan} {faltan === 1 ? 'producto' : 'productos'}</span> : 'Lo que te costó lo que hay'}</div></div>}
          <div className="kpi"><div className="et">Por agotarse o agotados</div><div className="va">{avisan.length}</div>{avisan.length > 0 && <div className="de"><Link href={url({ ver: 'alerta' })}>Ver cuáles</Link></div>}</div>
          <div className="kpi"><div className="et">Sin contar</div><div className="va">{sin.length}</div>{sin.length > 0 && maneja && <div className="de"><Link href={url({ tab: 'contar' })}>Contar ahora</Link></div>}</div>
        </section>
        <section className="caja">
          <h2>Productos <small>el catálogo es uno solo; las existencias son las de {ctx.empresa.nombre}</small></h2>
          <div className="filtros">{VER.map(([k, t]) => <Link key={k} href={url({ ver: k === 'todos' ? '' : k, q })} className={ver === k ? 'activo' : ''}>{t}</Link>)}</div>
          <form className="filtros-form" action="/inventario"><input type="hidden" name="ver" value={ver} /><label>Buscar<input name="q" defaultValue={q} placeholder="Nombre, código o serial" /></label><button className="btn-sec">Buscar</button>{q && <Link href={url({ ver })}>Quitar</Link>}</form>
          {lista.length === 0 ? <Vacio>{q ? `Nada coincide con "${q}".` : ver === 'alerta' ? 'Ningún producto agotado ni por agotarse.' : ver === 'sin' ? 'Todos los productos están contados.' : 'No hay productos.'}</Vacio> : (
            <div className="tabla-cont"><table className="tarjetas">
              <thead><tr><th>Producto</th><th>Código</th><th>Estado</th><th className="n">Hay</th><th className="n">Avisar con</th><th className="n">En tiendas</th>{costos && <th className="n">Costo por unidad</th>}<th className="n">Precio de venta</th></tr></thead>
              <tbody>{lista.map(p => (
                <tr key={p.id}><td className="t-tit"><Link href={`/inventario/${p.id}`}><b>{p.descripcion}</b></Link>{p.referencia && <span className="muted"> · {p.referencia}</span>}</td><td data-label="Código">{p.codigo}</td>
                  <td data-label="Estado"><span className={`chip ${ESTADO_BODEGA[p.estado][1]}`}>{ESTADO_BODEGA[p.estado][0]}</span></td><td className="n" data-label="Hay"><b>{p.estado === 'sin' && p.existencias === 0 ? '—' : num(p.existencias)}</b></td>
                  <td className="n" data-label="Avisar con">{p.minimo ?? '—'}</td><td className="n" data-label="En tiendas">{num(p.en_tiendas)}</td>
                  {costos && <td className="n" data-label="Costo por unidad">{p.falta_costo ? <span className="neg">Falta</span> : cop(p.costo ?? p.costo_ref)}</td>}<td className="n" data-label="Precio de venta">{cop(p.precio_ref)}</td></tr>))}</tbody>
            </table></div>)}
        </section>
        {maneja && <section className="caja"><h2>Nuevo producto <small>queda en el catálogo de las dos empresas</small></h2>
          <FormAccion action={guardarProductoInventario} boton="Crear producto"><CamposProducto costos={costos} /></FormAccion></section>}
      </>;
    }
  }
  return <>
    <Encabezado titulo="Inventario" sub={`Bodega de ${ctx.empresa.nombre}`}>{tab === 'productos' && <Acciones excel="/api/exportar?tipo=inventario" />}</Encabezado>
    {maneja && <div className="mover no-imprimir"><Link className="btn btn-link" href="/inventario/nuevo?tipo=entrada">Llegó mercancía</Link>{ctx.empresasCon('inventario').length > 1 && <Link className="btn-sec btn-link" href="/inventario/nuevo?tipo=traslado">Traslado entre empresas</Link>}<Link className="btn-sec btn-link" href="/inventario/nuevo?tipo=ajuste">Daño o pérdida</Link></div>}
    <div className="subnav">{tabs.map(([k, t]) => <Link key={k} href={url({ tab: k === 'productos' ? '' : k })} className={tab === k ? 'activo' : ''}>{t}</Link>)}</div>
    {cuerpo}
  </>;
}
