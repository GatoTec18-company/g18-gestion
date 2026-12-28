import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, nombreMes, num } from '@/lib/formato';
import { cartera, empresasConsignacion, enlaceDoc, ESTADOS_DOC, ESTADOS_ENTREGA, ESTADOS_RC, estadoLiq, inventarioPorLinea, MEDIOS_RC, numeroDoc, TIPOS_DOC } from '@/lib/consignacion';
import { hoy } from '@/lib/fechas';
import { leerFiltros, tablero } from '@/lib/consignacionReportes';
import FiltrosConsignacion from '@/components/ui/FiltrosConsignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import { agregarEmpleadoTienda, guardarConsignatario, quitarEmpleadoTienda, guardarProducto } from '@/servidor/consignacion';

const PESTANAS = [['tablero', 'Tablero'], ['resumen', 'Inventario'], ['entregas', 'Entregas'], ['ventas', 'Ventas'], ['devoluciones', 'Devoluciones'], ['conciliaciones', 'Conciliaciones'],
  ['cartera', 'Cartera'], ['liquidaciones', 'Liquidaciones'], ['recaudos', 'Pagos'], ['cierres', 'Cierres'],
  ['productos', 'Productos'], ['consignatarios', 'Consignatarios'], ['movimientos', 'Movimientos']];
// $ 1,2 M / $ 350 mil, para las etiquetas de las barras
const corto = v => v >= 1e6 ? `$${(v / 1e6).toFixed(1).replace('.', ',')} M` : `$${Math.round(v / 1e3)} mil`;
const DOC_TAB = { ventas: 'rv', devoluciones: 'dev', conciliaciones: 'aj' };
const Estado = ({ e }) => <span className={`chip ${ESTADOS_ENTREGA[e][1]}`}>{ESTADOS_ENTREGA[e][0]}</span>;
const TIPO_MOV = { entrega: 'Entrega', venta: 'Venta', devolucion: 'Devolución', ajuste: 'Ajuste', reversion: 'Reversión' };

// Mercancía en consignación: lo que tienen las tiendas, las entregas, el catálogo y los movimientos.
export default async function Consignacion({ searchParams }) {
  const ctx = await contexto(searchParams);
  const ids = empresasConsignacion(ctx);
  if (!ids.length) {
    if ((await sql('select 1 from consignatarios where usuario_id = $1 and activo', [ctx.usuario.id])).length) redirect('/mi-consignacion');
    redirect('/sin-permiso');
  }
  const { sp } = ctx;
  const tab = PESTANAS.some(([k]) => k === sp.tab) ? sp.tab : 'tablero';
  const opera = ctx.empresasCon('consignacion');
  const variasEmpresas = ids.length > 1;
  const empresaCorta = id => ctx.empresas.find(e => e.id === id)?.nombre.split(' ')[0] ?? '';

  const tiendas = await sql(`select c.*, t.documento, t.correo, t.direccion,
      coalesce(i.disponible, 0)::int disponible, coalesce(i.valor_pactado, 0) valor_pactado, coalesce(i.valor_costo, 0) valor_costo,
      (select count(*)::int from consig_entregas e where e.consignatario_id = c.id and e.estado = 'borrador') borradores,
      (select count(*)::int from consig_entregas e where e.consignatario_id = c.id and e.estado = 'autorizada') sin_recibir,
      (select max(fecha) from consig_entregas e where e.consignatario_id = c.id and e.estado in ('autorizada', 'recibida')) ultima,
      (select count(*)::int from consig_ventas v where v.consignatario_id = c.id and v.estado = 'reportado') ventas_pend,
      (select count(*)::int from consig_devoluciones d where d.consignatario_id = c.id and d.estado = 'registrada') dev_pend,
      (select count(*)::int from consig_conciliaciones a where a.consignatario_id = c.id and a.estado = 'abierta') aj_pend,
      coalesce((select sum(venta_pendiente) from v_consig_lineas l where l.consignatario_id = c.id), 0)::int comprometido
    from consignatarios c left join terceros t on t.id = c.tercero_id
    left join (select consignatario_id, sum(disponible) disponible, sum(valor_pactado) valor_pactado, sum(valor_costo) valor_costo
               from v_consig_inventario group by consignatario_id) i on i.consignatario_id = c.id
    where c.empresa_id = any($1) order by c.activo desc, c.nombre`, [ids]);
  const sel = tiendas.find(t => t.id === sp.c) ?? null;
  const filtroTiendas = (base) => tiendas.length > 1 && (
    <div className="filtros">
      <Link href={`/consignacion?tab=${base}`} className={!sel ? 'activo' : ''}>Todos</Link>
      {tiendas.map(t => <Link key={t.id} href={`/consignacion?tab=${base}&c=${t.id}`} className={sel?.id === t.id ? 'activo' : ''}>{t.codigo} · {t.nombre}</Link>)}
    </div>);

  let cuerpo;
  if (tab === 'tablero') {
    const f = leerFiltros(sp, ids);
    const d = await tablero(f);
    const { periodo: p, actual: a, dinero: m, pendientes: pe } = d;
    const maxMes = Math.max(1, ...d.porMes.map(x => x.ingreso));
    const maxT = Math.max(1, ...d.porTienda.map(x => x.ingreso));
    const maxP = Math.max(1, ...d.porProducto.map(x => x.unidades));
    const margen = p.ingreso - p.costo;
    const porRevisar = pe.ventas + pe.devoluciones + pe.conteos + pe.pagos + pe.ent_borrador + pe.ent_sin_recibir;
    const qs = new URLSearchParams(Object.entries({ desde: f.desde, hasta: f.hasta, e: f.empresa, c: f.c }).filter(([, v]) => v)).toString();
    cuerpo = <>
      <section className="caja">
        <FiltrosConsignacion f={f} ocultos={{ tab: 'tablero' }} empresas={variasEmpresas ? ctx.empresas.filter(e => ids.includes(e.id)) : []} tiendas={tiendas} />
        <p className="no-imprimir"><Link className="btn-sec btn-link" href={`/consignacion/reportes?${qs}`}><Icono n="barras" /> Ver los 10 reportes</Link></p>
      </section>
      <section className="kpis">
        <div className="kpi"><div className="et">Entregado en el período</div><div className="va">{num(p.und_entregadas)} und.</div><div className="de">{cop(p.valor_entregado)} a precio pactado · {num(p.und_devueltas)} und. devueltas</div></div>
        <div className="kpi"><div className="et">Vendido (aprobado)</div><div className="va">{num(p.und_vendidas)} und.</div><div className="de">{cop(p.venta_bruta)} vendieron las tiendas</div></div>
        <div className="kpi"><div className="et">Nos corresponde</div><div className="va">{cop(p.ingreso)}</div>
          <div className="de">margen {cop(margen)}{p.ingreso ? ` · ${Math.round(margen / p.ingreso * 100)} %` : ''} sobre el costo</div></div>
        <div className="kpi"><div className="et">Pagos recibidos</div><div className="va pos">{cop(p.recaudado)}</div><div className="de">verificados en el período</div></div>
      </section>
      <section className="kpis">
        <div className="kpi"><div className="et">Por vender hoy</div><div className="va">{num(a.und)} und.</div><div className="de">{cop(a.valor_pactado)} pactado · en {a.tiendas} de {m.activos} consignatarios activos</div></div>
        <div className="kpi"><div className="et">Por liquidar</div><div className="va">{cop(m.por_liquidar)}</div><div className="de">ventas aprobadas sin liquidar</div></div>
        <div className="kpi"><div className="et">Cartera por cobrar</div><div className="va">{cop(m.cartera)}</div>
          <div className={`de ${m.vencido > 0 ? 'neg' : ''}`}>{m.liq_pendientes} liquidaci{m.liq_pendientes === 1 ? 'ón' : 'ones'} · {cop(m.vencido)} vencido</div></div>
        <div className="kpi"><div className="et">Por revisar</div><div className={`va ${porRevisar ? 'neg' : ''}`}>{porRevisar}</div>
          <div className="de">{pe.ventas} ventas · {pe.devoluciones} devol. · {pe.conteos} conteos · {pe.ent_borrador + pe.ent_sin_recibir} entregas · {pe.pagos} pagos{m.por_verificar > 0 ? ` (${cop(m.por_verificar)})` : ''}</div></div>
      </section>
      <section className="caja">
        <h2>Ventas por mes <small>lo que nos corresponde de las ventas aprobadas</small></h2>
        {d.porMes.every(x => !x.ingreso) ? <Vacio>Sin ventas aprobadas en el período.</Vacio> : (
          <div className="barras alto">
            {d.porMes.map(x => (
              <div className="col" key={x.mes} title={`${nombreMes(x.mes)}: ${cop(x.ingreso)} · ${x.unidades} und. · tiendas vendieron ${cop(x.bruta)}`}>
                <span className="d">{x.ingreso ? corto(x.ingreso) : ''}</span>
                <div className={`b ${x.ingreso ? '' : 'cero'}`} style={{ height: `${(x.ingreso / maxMes) * 80}%` }} />
                <span className="d">{nombreMes(x.mes).slice(0, 3)} {x.mes.slice(2, 4)}</span>
              </div>))}
          </div>)}
      </section>
      <div className="dos-col">
        <section className="caja">
          <h2>Por consignatario</h2>
          {d.porTienda.length === 0 ? <Vacio>Sin ventas en el período.</Vacio> : (
            <div className="barras-h">{d.porTienda.map(x => (
              <div key={x.id} className="barra-h">
                <span className="et">{x.codigo} · {x.nombre}</span>
                <div className="pista"><div style={{ width: `${(x.ingreso / maxT) * 100}%`, background: 'var(--marca-2)' }} /></div>
                <span className="n">{cop(x.ingreso)}</span><span className="muted n">{x.unidades} und.</span>
              </div>))}</div>)}
        </section>
        <section className="caja">
          <h2>Productos más vendidos</h2>
          {d.porProducto.length === 0 ? <Vacio>Sin ventas en el período.</Vacio> : (
            <div className="barras-h">{d.porProducto.map(x => (
              <div key={`${x.codigo} ${x.descripcion}`} className="barra-h">
                <span className="et">{x.descripcion}</span>
                <div className="pista"><div style={{ width: `${(x.unidades / maxP) * 100}%`, background: 'var(--marca)' }} /></div>
                <span className="n">{x.unidades} und.</span><span className="muted n">{cop(x.ingreso)}</span>
              </div>))}</div>)}
        </section>
      </div>
    </>;
  }
  if (tab === 'resumen') {
    const tot = k => tiendas.reduce((s, t) => s + Number(t[k]), 0);
    const lineas = sel ? (await inventarioPorLinea(sel.id)).filter(l => l.disponible > 0) : [];
    cuerpo = <>
      <section className="kpis">
        <div className="kpi"><div className="et">Unidades en tiendas</div><div className="va">{num(tot('disponible'))}</div>
          <div className="de">en {tiendas.filter(t => t.disponible > 0).length} de {tiendas.filter(t => t.activo).length} consignatarios activos</div></div>
        <div className="kpi"><div className="et">Valor pactado por vender</div><div className="va">{cop(tot('valor_pactado'))}</div>
          <div className="de">Lo que nos pagarían si venden todo</div></div>
        <div className="kpi"><div className="et">Valor a costo</div><div className="va">{cop(tot('valor_costo'))}</div><div className="de">Nuestro costo de esa mercancía</div></div>
        <div className="kpi"><div className="et">Entregas pendientes</div><div className={`va ${tot('borradores') + tot('sin_recibir') ? 'neg' : ''}`}>{tot('borradores') + tot('sin_recibir')}</div>
          <div className="de">{tot('borradores')} por autorizar · {tot('sin_recibir')} sin confirmar recepción</div></div>
        <div className="kpi"><div className="et">Por revisar</div><div className={`va ${tot('ventas_pend') + tot('dev_pend') + tot('aj_pend') ? 'neg' : ''}`}>{tot('ventas_pend') + tot('dev_pend') + tot('aj_pend')}</div>
          <div className="de">{tot('ventas_pend')} ventas · {tot('dev_pend')} devoluciones · {tot('aj_pend')} conteos · {tot('comprometido')} und. comprometidas</div></div>
      </section>
      <section className="caja">
        <h2>Inventario consignado por consignatario <small>calculado del kardex: nadie lo edita a mano</small></h2>
        <Acciones excel="/api/exportar?tipo=consig_inventario" />
        {tiendas.length === 0 ? <Vacio>Todavía no hay consignatarios. Créalos en la pestaña Consignatarios.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Código</th><th>Consignatario</th>{variasEmpresas && <th>Mercancía de</th>}<th>Ciudad</th><th className="n">Unidades</th>
              <th className="n">Valor pactado</th><th className="n">Valor a costo</th><th>Última entrega</th><th>Pendientes</th></tr></thead>
            <tbody>{tiendas.map(t => (
              <tr key={t.id} className={sel?.id === t.id ? 'sel' : ''}>
                <td className="t-tit">{t.codigo}</td><td data-label="Consignatario"><Link href={`/consignacion?c=${t.id}`}>{t.nombre}</Link>{!t.activo && <span className="chip gris"> inactivo</span>}</td>
                {variasEmpresas && <td data-label="Mercancía de">{empresaCorta(t.empresa_id)}</td>}<td data-label="Ciudad">{t.ciudad ?? '—'}</td>
                <td className="n" data-label="Unidades">{num(t.disponible)}</td><td className="n" data-label="Valor pactado">{cop(t.valor_pactado)}</td><td className="n" data-label="Valor a costo">{cop(t.valor_costo)}</td>
                <td data-label="Última entrega">{t.ultima ? fecha(t.ultima) : '—'}</td>
                <td className="t-linea" data-label="Pendientes">{t.borradores > 0 && <span className="chip gris">{t.borradores} borrador</span>} {t.sin_recibir > 0 && <span className="chip ambar">{t.sin_recibir} sin recibir</span>}
                  {t.ventas_pend > 0 && <> <Link className="chip ambar" href={`/consignacion?tab=ventas&c=${t.id}&estado=reportado`}>{t.ventas_pend} venta por aprobar</Link></>}
                  {t.dev_pend > 0 && <> <Link className="chip ambar" href={`/consignacion?tab=devoluciones&c=${t.id}&estado=registrada`}>{t.dev_pend} devolución por recibir</Link></>}
                  {t.aj_pend > 0 && <> <Link className="chip ambar" href={`/consignacion?tab=conciliaciones&c=${t.id}&estado=abierta`}>{t.aj_pend} conteo por autorizar</Link></>}</td>
              </tr>))}</tbody>
          </table></div>)}
      </section>
      {sel && (
        <section className="caja">
          <h2>Disponible en {sel.nombre} <small>cada línea sale de una entrega, con su precio pactado</small></h2>
          {lineas.length === 0 ? <Vacio>No tiene mercancía disponible.</Vacio> : (
            <div className="tabla-cont"><table className="tarjetas">
              <thead><tr><th>Producto</th><th>Entrega</th><th className="n">Entregado</th><th className="n">Disponible</th><th className="n">Precio pactado</th>
                <th className="n">Precio sugerido</th><th className="n">Valor pactado</th><th>Seriales</th></tr></thead>
              <tbody>{lineas.map(l => (
                <tr key={l.id}><td className="t-tit">{l.codigo} · {l.descripcion}</td><td data-label="Entrega"><Link href={`/consignacion/entregas/${l.entrega_id}`}>{numeroDoc('ENT', l.numero)}</Link> · {fecha(l.fecha)}</td>
                  <td className="n" data-label="Entregado">{l.cantidad}</td><td className="n" data-label="Disponible"><b>{l.disponible}</b></td><td className="n" data-label="Precio pactado">{cop(l.precio_pactado)}</td><td className="n" data-label="Precio sugerido">{cop(l.precio_sugerido)}</td>
                  <td className="n" data-label="Valor pactado">{cop(l.disponible * l.precio_pactado)}</td><td className="t-linea muted" data-label="Seriales">{l.seriales?.join(', ') ?? ''}</td></tr>))}</tbody>
            </table></div>)}
        </section>)}
    </>;
  }

  if (tab === 'entregas') {
    const estado = Object.keys(ESTADOS_ENTREGA).includes(sp.estado) ? sp.estado : null;
    const entregas = await sql(`select e.id, e.numero, e.fecha, e.estado, e.empresa_id, c.nombre, c.codigo,
        (select sum(cantidad)::int from consig_entrega_lineas l where l.entrega_id = e.id) unidades,
        (select sum(cantidad * precio_pactado) from consig_entrega_lineas l where l.entrega_id = e.id) total
      from consig_entregas e join consignatarios c on c.id = e.consignatario_id
      where e.empresa_id = any($1) and ($2::uuid is null or e.consignatario_id = $2) and ($3::text is null or e.estado = $3)
      order by e.fecha desc, e.numero desc limit 300`, [ids, sel?.id ?? null, estado]);
    const enlace = est => `/consignacion?tab=entregas${sel ? `&c=${sel.id}` : ''}${est ? `&estado=${est}` : ''}`;
    cuerpo = <section className="caja">
      <h2>Entregas en consignación <small>borrador → autorizada → recibida por la tienda</small></h2>
      {opera.length > 0 && <p><Link className="btn btn-link" href={`/consignacion/entregas/nueva${sel ? `?c=${sel.id}` : ''}`}>+ Nueva entrega</Link></p>}
      {filtroTiendas('entregas')}
      <div className="filtros">
        <Link href={enlace(null)} className={!estado ? 'activo' : ''}>Todas</Link>
        {Object.entries(ESTADOS_ENTREGA).map(([k, [t]]) => <Link key={k} href={enlace(k)} className={estado === k ? 'activo' : ''}>{t.split(' ·')[0]}</Link>)}
      </div>
      {entregas.length === 0 ? <Vacio>No hay entregas en esta vista.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>N°</th><th>Fecha</th><th>Consignatario</th>{variasEmpresas && <th>Empresa</th>}<th className="n">Unidades</th><th className="n">Total pactado</th><th>Estado</th></tr></thead>
          <tbody>{entregas.map(e => (
            <tr key={e.id}><td className="t-tit"><Link href={`/consignacion/entregas/${e.id}`}><b>{numeroDoc('ENT', e.numero)}</b></Link></td><td data-label="Fecha">{fecha(e.fecha)}</td>
              <td data-label="Consignatario">{e.codigo} · {e.nombre}</td>{variasEmpresas && <td data-label="Empresa">{empresaCorta(e.empresa_id)}</td>}<td className="n" data-label="Unidades">{e.unidades ?? 0}</td>
              <td className="n" data-label="Total pactado">{cop(e.total)}</td><td className="t-mon"><Estado e={e.estado} /></td></tr>))}</tbody>
        </table></div>)}
    </section>;
  }

  if (DOC_TAB[tab]) {
    const tipo = DOC_TAB[tab], T = TIPOS_DOC[tipo], E = ESTADOS_DOC[tipo];
    const estado = Object.keys(E).includes(sp.estado) ? sp.estado : null;
    const resumen = { rv: `(select sum(cantidad)::int from consig_venta_lineas x where x.venta_id = d.id) unidades,
                           (select sum(cantidad * precio_pactado) from consig_venta_lineas x where x.venta_id = d.id) valor, d.origen detalle`,
                      dev: `(select sum(cantidad)::int from consig_devolucion_lineas x where x.devolucion_id = d.id) unidades, null::numeric valor, d.motivo detalle`,
                      aj: `(select count(*)::int from consig_conciliacion_lineas x where x.conciliacion_id = d.id and x.diferencia <> 0) unidades, null::numeric valor, d.contado_por detalle` }[tipo];
    const docs = await sql(`select d.id, d.numero, d.fecha, d.estado, d.empresa_id, c.nombre, c.codigo, ${resumen}
      from ${T.tabla} d join consignatarios c on c.id = d.consignatario_id
      where d.empresa_id = any($1) and ($2::uuid is null or d.consignatario_id = $2) and ($3::text is null or d.estado = $3)
      order by d.fecha desc, d.numero desc limit 300`, [ids, sel?.id ?? null, estado]);
    const enlace = est => `/consignacion?tab=${tab}${sel ? `&c=${sel.id}` : ''}${est ? `&estado=${est}` : ''}`;
    const nuevo = { rv: '+ Registrar venta', dev: '+ Registrar devolución', aj: '+ Nuevo conteo' }[tipo];
    const ayuda = { rv: 'la tienda reporta → nosotros aprobamos o rechazamos; lo aprobado queda por liquidar',
                    dev: 'la tienda o nosotros la registramos → sale del inventario cuando la recibimos',
                    aj: 'conteo físico contra el sistema → las diferencias se ajustan cuando se autorizan' }[tipo];
    const colUnd = { rv: 'Unidades', dev: 'Unidades', aj: 'Diferencias' }[tipo];
    const colDet = { rv: 'Origen', dev: 'Motivo', aj: 'Contó' }[tipo];
    cuerpo = <section className="caja">
      <h2>{T.titulo.replace('Reporte de ventas', 'Reportes de venta').replace('Devolución de mercancía', 'Devoluciones').replace('Conciliación de inventario', 'Conciliaciones')} <small>{ayuda}</small></h2>
      <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{opera.length > 0 && <Link className="btn btn-link" href={`/consignacion/registrar/${tipo}${sel ? `?c=${sel.id}` : ''}`}>{nuevo}</Link>}
        {tipo === 'rv' && <a className="btn-sec btn-link" href="/api/exportar?tipo=consig_ventas"><Icono n="descargar" /> Excel de ventas</a>}</p>
      {filtroTiendas(tab)}
      <div className="filtros">
        <Link href={enlace(null)} className={!estado ? 'activo' : ''}>Todos</Link>
        {Object.entries(E).map(([k, [t]]) => <Link key={k} href={enlace(k)} className={estado === k ? 'activo' : ''}>{t.split(' ·')[0]}</Link>)}
      </div>
      {docs.length === 0 ? <Vacio>No hay documentos en esta vista.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>N°</th><th>Fecha</th><th>Consignatario</th>{variasEmpresas && <th>Empresa</th>}<th className="n">{colUnd}</th>{tipo === 'rv' && <th className="n">Valor pactado</th>}<th>{colDet}</th><th>Estado</th></tr></thead>
          <tbody>{docs.map(x => (
            <tr key={x.id}><td className="t-tit"><Link href={`/consignacion/doc/${tipo}/${x.id}`}><b>{numeroDoc(T.prefijo, x.numero)}</b></Link></td><td data-label="Fecha">{fecha(x.fecha)}</td>
              <td data-label="Consignatario">{x.codigo} · {x.nombre}</td>{variasEmpresas && <td data-label="Empresa">{empresaCorta(x.empresa_id)}</td>}<td className="n" data-label="Unidades">{x.unidades ?? 0}</td>
              {tipo === 'rv' && <td className="n" data-label="Valor pactado">{cop(x.valor)}</td>}<td className="muted" data-label="Detalle">{tipo === 'rv' ? { tienda: 'La tienda', empresa: 'Nosotros', conciliacion: 'Conciliación' }[x.detalle] : x.detalle ?? '—'}</td>
              <td className="t-mon"><span className={`chip ${E[x.estado][1]}`}>{E[x.estado][0]}</span></td></tr>))}</tbody>
        </table></div>)}
    </section>;
  }

  if (tab === 'cartera') {
    const k = (await cartera(ids)).filter(x => x.saldo > 0 || x.por_liquidar > 0 || x.a_favor > 0 || x.por_verificar > 0 || x.activo);
    const s = f => k.reduce((a, x) => a + Number(x[f]), 0);
    cuerpo = <>
      <section className="kpis">
        <div className="kpi"><div className="et">Nos deben (liquidado)</div><div className="va">{cop(s('saldo'))}</div><div className="de">{cop(s('vencido'))} vencido</div></div>
        <div className="kpi"><div className="et">Por liquidar</div><div className="va">{cop(s('por_liquidar'))}</div><div className="de">{s('und_por_liquidar')} und. vendidas y aprobadas, a precio pactado</div></div>
        <div className="kpi"><div className="et">Pagos por verificar</div><div className={`va ${s('por_verificar') ? 'neg' : ''}`}>{cop(s('por_verificar'))}</div><div className="de">reportados por las tiendas</div></div>
        <div className="kpi"><div className="et">Saldos a favor</div><div className="va">{cop(s('a_favor'))}</div><div className="de">pagos verificados sin liquidación que cubrir</div></div>
      </section>
      <section className="caja">
        <h2>Cartera por consignatario</h2>
        <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {opera.length > 0 && <><Link className="btn btn-link" href="/consignacion/liquidar">Liquidar ventas</Link><Link className="btn-sec btn-link" href="/consignacion/pago">+ Registrar pago</Link></>}
          <a className="btn-sec btn-link" href="/api/exportar?tipo=consig_cartera"><Icono n="descargar" /> Excel de cartera</a></p>
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>Consignatario</th>{variasEmpresas && <th>Empresa</th>}<th className="n">Por liquidar</th><th className="n">Saldo liquidado</th><th className="n">Vencido</th><th className="n">A favor</th><th className="n">Por verificar</th><th /></tr></thead>
          <tbody>{k.map(x => (
            <tr key={x.id}><td className="t-tit">{x.codigo} · {x.nombre}</td>{variasEmpresas && <td data-label="Empresa">{empresaCorta(x.empresa_id)}</td>}
              <td className="n" data-label="Por liquidar">{x.por_liquidar > 0 ? <Link href={`/consignacion/liquidar?c=${x.id}`}>{cop(x.por_liquidar)}</Link> : '—'}</td>
              <td className="n" data-label="Saldo liquidado"><b>{x.saldo > 0 ? cop(x.saldo) : '—'}</b></td><td className={`n ${x.vencido > 0 ? 'neg' : ''}`} data-label="Vencido">{x.vencido > 0 ? cop(x.vencido) : '—'}</td>
              <td className="n" data-label="A favor">{x.a_favor > 0 ? cop(x.a_favor) : '—'}</td><td className="n" data-label="Por verificar">{x.por_verificar > 0 ? cop(x.por_verificar) : '—'}</td>
              <td className="t-acc"><Link href={`/consignacion/cuenta/${x.id}`}>Estado de cuenta</Link></td></tr>))}</tbody>
        </table></div>
      </section>
    </>;
  }

  if (tab === 'liquidaciones' || tab === 'recaudos') {
    const liq = tab === 'liquidaciones';
    const estado = sp.estado ?? null;
    const docs = liq
      ? await sql(`select l.*, c.codigo, c.nombre from v_consig_liquidaciones l join consignatarios c on c.id = l.consignatario_id
          where l.empresa_id = any($1) and ($2::uuid is null or l.consignatario_id = $2) order by l.fecha desc, l.numero desc limit 300`, [ids, sel?.id ?? null])
      : await sql(`select r.*, c.codigo, c.nombre from v_consig_recaudos r join consignatarios c on c.id = r.consignatario_id
          where r.empresa_id = any($1) and ($2::uuid is null or r.consignatario_id = $2) and ($3::text is null or r.estado = $3) order by r.fecha desc, r.numero desc limit 300`, [ids, sel?.id ?? null, estado]);
    const h = hoy();
    const lista = liq && estado ? docs.filter(d => estadoLiq(d, h)[0] === estado) : docs;
    const enlace = e => `/consignacion?tab=${tab}${sel ? `&c=${sel.id}` : ''}${e ? `&estado=${encodeURIComponent(e)}` : ''}`;
    const filtros = liq ? ['Por pagar', 'Abonada', 'Vencida', 'Pagada', 'Anulada'].map(e => [e, e]) : Object.entries(ESTADOS_RC).map(([k2, [t]]) => [k2, t.split(' ·')[0]]);
    cuerpo = <section className="caja">
      <h2>{liq ? 'Liquidaciones' : 'Pagos de los consignatarios'} <small>{liq ? 'lo que cada tienda debe por sus ventas aprobadas' : 'la tienda reporta → verificamos → se aplica a sus liquidaciones'}</small></h2>
      {opera.length > 0 && <p><Link className="btn btn-link" href={liq ? '/consignacion/liquidar' : '/consignacion/pago'}>{liq ? 'Liquidar ventas' : '+ Registrar pago'}</Link></p>}
      {filtroTiendas(tab)}
      <div className="filtros"><Link href={enlace(null)} className={!estado ? 'activo' : ''}>Todos</Link>
        {filtros.map(([k2, t]) => <Link key={k2} href={enlace(k2)} className={estado === k2 ? 'activo' : ''}>{t}</Link>)}</div>
      {lista.length === 0 ? <Vacio>No hay documentos en esta vista.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          {liq ? <>
            <thead><tr><th>N°</th><th>Fecha</th><th>Consignatario</th><th className="n">Und.</th><th className="n">Total</th><th className="n">Saldo</th><th>Vence</th><th>Estado</th></tr></thead>
            <tbody>{lista.map(x => { const [t, tono] = estadoLiq(x, h); return (
              <tr key={x.id}><td className="t-tit"><Link href={`/consignacion/doc/liq/${x.id}`}><b>{numeroDoc('LIQ', x.numero)}</b></Link></td><td data-label="Fecha">{fecha(x.fecha)}</td><td data-label="Consignatario">{x.codigo} · {x.nombre}</td>
                <td className="n" data-label="Und.">{x.unidades}</td><td className="n" data-label="Total">{cop(x.total)}</td><td className="n" data-label="Saldo">{x.estado === 'emitida' ? cop(x.saldo) : '—'}</td><td data-label="Vence">{fecha(x.vence)}</td>
                <td className="t-mon"><span className={`chip ${tono}`}>{t}</span></td></tr>); })}</tbody></>
          : <>
            <thead><tr><th>N°</th><th>Fecha</th><th>Consignatario</th><th className="n">Valor</th><th>Medio</th><th>Origen</th><th>Libro diario</th><th>Estado</th></tr></thead>
            <tbody>{lista.map(x => (
              <tr key={x.id}><td className="t-tit"><Link href={`/consignacion/doc/rc/${x.id}`}><b>{numeroDoc('RC', x.numero)}</b></Link></td><td data-label="Fecha">{fecha(x.fecha)}</td><td data-label="Consignatario">{x.codigo} · {x.nombre}</td>
                <td className="n" data-label="Valor">{cop(x.monto)}</td><td data-label="Medio">{MEDIOS_RC[x.medio]}</td><td data-label="Origen">{x.origen === 'tienda' ? 'La tienda' : 'Nosotros'}</td><td data-label="Libro diario">{x.movimiento_id ? '✓' : '—'}</td>
                <td className="t-mon"><span className={`chip ${ESTADOS_RC[x.estado][1]}`}>{ESTADOS_RC[x.estado][0]}</span></td></tr>))}</tbody></>}
        </table></div>)}
    </section>;
  }

  if (tab === 'cierres') {
    const autorizaAlgo = ctx.empresasCon('consignacion_autorizar').length > 0;
    const docs = await sql(`select k.*, c.codigo, c.nombre from consig_cierres k join consignatarios c on c.id = k.consignatario_id
      where k.empresa_id = any($1) and ($2::uuid is null or k.consignatario_id = $2) order by k.hasta desc, k.numero desc limit 300`, [ids, sel?.id ?? null]);
    const sinCierre = tiendas.filter(t => t.activo && !docs.some(d => d.consignatario_id === t.id && d.estado === 'cerrado'));
    cuerpo = <section className="caja">
      <h2>Cierres por período <small>congelan todo lo de un consignatario hasta la fecha de corte</small></h2>
      {autorizaAlgo && <p><Link className="btn btn-link" href={`/consignacion/cerrar${sel ? `?c=${sel.id}` : ''}`}>Cerrar un período</Link></p>}
      {filtroTiendas('cierres')}
      {sinCierre.length > 0 && !sel && <p className="muted">Sin ningún cierre: {sinCierre.map(t => t.nombre).join(', ')}.</p>}
      {docs.length === 0 ? <Vacio>Todavía no hay cierres.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>N°</th><th>Consignatario</th><th>Período</th><th className="n">Queda en tienda</th><th className="n">Saldo al corte</th><th>Salvedad</th><th>Estado</th></tr></thead>
          <tbody>{docs.map(x => (
            <tr key={x.id}><td className="t-tit"><Link href={`/consignacion/doc/cie/${x.id}`}><b>{numeroDoc('CIE', x.numero)}</b></Link></td><td data-label="Consignatario">{x.codigo} · {x.nombre}</td>
              <td data-label="Período">{x.desde ? fecha(x.desde) : 'inicio'} → {fecha(x.hasta)}</td><td className="n" data-label="Queda en tienda">{num(x.resumen.unidades_finales)} und.</td>
              <td className="n" data-label="Saldo al corte">{cop(x.resumen.saldo)}</td><td className="muted" data-label="Salvedad">{x.salvedad ?? ''}</td>
              <td className="t-mon"><span className={`chip ${x.estado === 'cerrado' ? 'verde' : 'gris'}`}>{x.estado === 'cerrado' ? 'Cerrado' : 'Reabierto'}</span></td></tr>))}</tbody>
        </table></div>)}
    </section>;
  }

  if (tab === 'productos') {
    const productos = await sql(`select p.*, coalesce((select sum(disponible) from v_consig_inventario i where i.producto_id = p.id), 0)::int en_tiendas
      from productos p where p.empresa_id = any($1) order by p.activo desc, p.descripcion`, [ids]);
    cuerpo = <>
      <section className="caja">
        <h2>Catálogo de productos <small>{variasEmpresas ? 'sirven para cualquier tienda, sin importar en qué empresa se crearon' : 'lo que se puede entregar en consignación'}</small></h2>
        {productos.length === 0 ? <Vacio>Todavía no hay productos.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Código</th><th>Descripción</th>{variasEmpresas && <th>Empresa</th>}<th className="n">Costo</th><th className="n">Precio de venta</th>
              <th>Serial</th><th className="n">En tiendas</th><th /></tr></thead>
            <tbody>{productos.map(p => (
              <tr key={p.id}><td data-label="Código">{p.codigo}</td><td className="t-tit">{p.descripcion}{p.referencia ? <span className="muted"> · {p.referencia}</span> : ''}{!p.activo && <span className="chip gris"> inactivo</span>}</td>
                {variasEmpresas && <td data-label="Empresa">{empresaCorta(p.empresa_id)}</td>}<td className="n" data-label="Costo">{cop(p.costo_ref)}</td><td className="n" data-label="Precio de venta">{cop(p.precio_ref)}</td>
                <td data-label="Serial">{p.maneja_serial ? 'Sí' : 'No'}</td><td className="n" data-label="En tiendas">{p.en_tiendas}</td>
                <td className="t-acc">{opera.includes(p.empresa_id) && <details className="mini-det"><summary>Editar</summary>
                  <FormAccion action={guardarProducto} boton="Guardar" limpiar={false}>
                    <input type="hidden" name="id" value={p.id} />
                    <label>Código<input name="codigo" defaultValue={p.codigo} required maxLength={30} /></label>
                    <label className="ancho">Descripción<input name="descripcion" defaultValue={p.descripcion} required maxLength={160} /></label>
                    <label>Referencia<input name="referencia" defaultValue={p.referencia ?? ''} maxLength={120} /></label>
                    <label>Costo<input name="costo_ref" inputMode="numeric" defaultValue={p.costo_ref ?? ''} /></label>
                    <label>Precio de venta<input name="precio_ref" inputMode="numeric" defaultValue={p.precio_ref ?? ''} /></label>
                    <label className="mini"><input type="checkbox" name="maneja_serial" defaultChecked={p.maneja_serial} style={{ width: 'auto' }} /> Maneja serial / IMEI</label>
                    <label className="mini"><input type="checkbox" name="activo" defaultChecked={p.activo} style={{ width: 'auto' }} /> Activo</label>
                  </FormAccion></details>}</td>
              </tr>))}</tbody>
          </table></div>)}
      </section>
      {opera.length > 0 && <section className="caja">
        <h2>Nuevo producto</h2>
        <FormAccion action={guardarProducto} boton="Crear producto">
          {opera.length > 1 && <label>Empresa<select name="empresa_id" defaultValue={ctx.empresa.id}>
            {ctx.empresas.filter(e => opera.includes(e.id)).map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select></label>}
          <label>Código<input name="codigo" maxLength={30} placeholder="Vacío = automático (P-0001)" /></label>
          <label className="ancho">Descripción<input name="descripcion" required maxLength={160} placeholder="Ej. iPhone 13 128GB" /></label>
          <label>Referencia<input name="referencia" maxLength={120} placeholder="Marca, modelo, color" /></label>
          <label>Costo<input name="costo_ref" inputMode="numeric" placeholder="Nuestro costo" /></label>
          <label>Precio de venta<input name="precio_ref" inputMode="numeric" placeholder="Precio sugerido" /></label>
          <label className="mini"><input type="checkbox" name="maneja_serial" style={{ width: 'auto' }} /> Maneja serial / IMEI (cada unidad con el suyo)</label>
        </FormAccion>
      </section>}
    </>;
  }

  if (tab === 'consignatarios') {
    const usuarios = ctx.puede('configuracion') ? await sql(`select distinct on (u.id) u.id, m.nombre from usuarios u join miembros m on m.user_id = u.id and m.activo order by u.id, m.nombre`) : [];
    const empleados = await sql(`select x.id, x.consignatario_id, x.usuario_id, coalesce(m.nombre, u.email) nombre from consig_empleados x join usuarios u on u.id = x.usuario_id
      left join lateral (select nombre from miembros where user_id = x.usuario_id limit 1) m on true where x.activo and x.consignatario_id = any($1) order by 4`, [tiendas.map(t => t.id)]);
    const ocupados = new Set([...empleados.map(x => x.usuario_id), ...tiendas.map(t => t.usuario_id)]);
    const campos = (t = {}) => <>
      <label>Código<input name="codigo" defaultValue={t.codigo ?? ''} maxLength={20} placeholder="Vacío = automático" /></label>
      <label className="ancho">Razón social / nombre<input name="nombre" defaultValue={t.nombre ?? ''} required maxLength={120} /></label>
      <label>NIT / cédula<input name="documento" defaultValue={t.documento ?? ''} required maxLength={30} /></label>
      <label>Ciudad<input name="ciudad" defaultValue={t.ciudad ?? ''} maxLength={80} /></label>
      <label className="ancho">Dirección<input name="direccion" defaultValue={t.direccion ?? ''} maxLength={200} /></label>
      <label>Teléfono<input name="telefono" defaultValue={t.telefono ?? ''} maxLength={40} /></label>
      <label>Correo<input name="correo" type="email" defaultValue={t.correo ?? ''} maxLength={120} /></label>
      <label>Contacto responsable<input name="contacto" defaultValue={t.contacto ?? ''} maxLength={120} /></label>
      <label>Modelo comercial<select name="modelo" defaultValue={t.modelo ?? 'precio'}>
        <option value="precio">Precio pactado por unidad</option><option value="comision">Comisión sobre la venta</option></select></label>
      <label>Comisión %<input name="comision_pct" inputMode="decimal" defaultValue={t.comision_pct ?? ''} placeholder="Solo si es por comisión" /></label>
      <label>IVA %<input name="iva_pct" inputMode="decimal" defaultValue={t.iva_pct ?? 0} /></label>
      <label>Retenciones %<input name="retencion_pct" inputMode="decimal" defaultValue={t.retencion_pct ?? 0} /></label>
      <label>Plazo para liquidar (días)<input name="plazo_dias" inputMode="numeric" defaultValue={t.plazo_dias ?? 30} /></label>
      <label className="ancho">Condiciones comerciales<textarea name="condiciones" rows={2} defaultValue={t.condiciones ?? ''} maxLength={500} /></label>
      {ctx.puede('configuracion') && <label>Usuario del portal<select name="usuario_id" defaultValue={t.usuario_id ?? ''}>
        <option value="">Sin acceso a la app</option>{usuarios.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></label>}
    </>;
    cuerpo = <>
      {sp.emp && <p className="aviso ok">{sp.emp === 'quitado' ? 'Empleado quitado: ya no ve la tienda.' : 'Empleado agregado: al entrar a la app ve “Mi tienda”.'}</p>}
      <section className="caja">
        <h2>Consignatarios <small>tiendas que reciben nuestra mercancía</small></h2>
        {tiendas.length === 0 ? <Vacio>Todavía no hay consignatarios.</Vacio> : tiendas.map(t => (
          <details key={t.id} className="tarjeta-venta" style={{ marginBottom: 8 }}>
            <summary><b>{t.codigo} · {t.nombre}</b> <span className="muted">{[t.documento && `NIT ${t.documento}`, t.ciudad, t.contacto, variasEmpresas && `mercancía de ${empresaCorta(t.empresa_id)}`].filter(Boolean).join(' · ')}</span>
              {' '}{t.activo ? <span className="chip verde">activo</span> : <span className="chip gris">inactivo</span>}
              {' '}<span className="chip azul">{t.modelo === 'comision' ? `comisión ${num(t.comision_pct)}%` : 'precio pactado'}</span>
              {t.usuario_id && <> <span className="chip azul">con portal</span></>}</summary>
            {opera.includes(t.empresa_id) ? (
              <FormAccion action={guardarConsignatario} boton="Guardar" limpiar={false}>
                <input type="hidden" name="id" value={t.id} />{campos(t)}
                <label className="mini"><input type="checkbox" name="activo" defaultChecked={t.activo} style={{ width: 'auto' }} /> Activo</label>
              </FormAccion>) : <p className="muted">{t.condiciones ?? 'Sin condiciones anotadas.'}</p>}
            {opera.includes(t.empresa_id) && ctx.empresasCon('configuracion').includes(t.empresa_id) && <>
              <h3 className="subt">Empleados de la tienda</h3>
              {empleados.filter(x => x.consignatario_id === t.id).map(x => (
                <FormAccion key={x.id} action={quitarEmpleadoTienda} boton="Quitar" className="mini" limpiar={false} confirmar={`¿Quitar a ${x.nombre} de ${t.nombre}? Deja de ver la mercancía.`}>
                  <input type="hidden" name="id" value={x.id} /><span><Icono n="personas" /> {x.nombre}</span></FormAccion>))}
              <FormAccion action={agregarEmpleadoTienda} boton="Agregar empleado" className="mini" limpiar={false}>
                <input type="hidden" name="consignatario_id" value={t.id} />
                <select name="usuario_id" defaultValue="" required><option value="" disabled>Elige su usuario…</option>
                  {usuarios.filter(u => !ocupados.has(u.id)).map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></FormAccion>
              <p className="muted">Ve los productos de la tienda con su costo y precio de venta, reporta ventas y registra devoluciones. No ve lo que la tienda debe ni sus pagos.
                Primero créale un usuario en Configuración → Usuarios (rol Colaborador, sin permisos).</p>
            </>}
          </details>))}
      </section>
      {opera.length > 0 && <section className="caja">
        <h2>Nuevo consignatario</h2>
        <FormAccion action={guardarConsignatario} boton="Crear consignatario">
          {opera.length > 1 && <label>Mercancía de<select name="empresa_id" defaultValue={ctx.empresa.id}>
            {ctx.empresas.filter(e => opera.includes(e.id)).map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select></label>}
          {campos()}
        </FormAccion>
        <p className="muted">El NIT, teléfono, correo y dirección se guardan en el cliente (tercero) de la empresa: si ya existe con ese NIT, se reutiliza.
          {ctx.puede('configuracion') && ' Para que la tienda entre a su portal, créale un usuario (rol Colaborador, sin permisos) y elígelo en “Usuario del portal”.'}</p>
      </section>}
    </>;
  }

  if (tab === 'movimientos') {
    const movs = await sql(`select k.*, p.codigo, p.descripcion, c.nombre tienda, (select nombre from miembros where user_id = k.usuario_id limit 1) quien
      from consig_kardex k join productos p on p.id = k.producto_id join consignatarios c on c.id = k.consignatario_id
      where k.empresa_id = any($1) and ($2::uuid is null or k.consignatario_id = $2) order by k.creado_en desc, k.id desc limit 500`, [ids, sel?.id ?? null]);
    cuerpo = <section className="caja">
      <h2>Movimientos (kardex) <small>cada entrada y salida de mercancía consignada; no se edita ni se borra</small></h2>
      {filtroTiendas('movimientos')}
      {movs.length === 0 ? <Vacio>No hay movimientos.</Vacio> : (
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>Fecha</th><th>Tipo</th><th>Documento</th><th>Consignatario</th><th>Producto</th><th className="n">Cantidad</th><th>Quién</th><th>Nota</th></tr></thead>
          <tbody>{movs.map(m => (
            <tr key={m.id}><td data-label="Fecha">{fecha(m.fecha)}</td><td data-label="Tipo">{TIPO_MOV[m.tipo]}</td><td data-label="Documento"><Link href={enlaceDoc(m.documento, m.doc_id)}>{m.documento}</Link></td>
              <td data-label="Consignatario">{m.tienda}</td><td className="t-tit">{m.codigo} · {m.descripcion}</td><td className={`n ${m.cantidad < 0 ? 'neg' : 'pos'}`} data-label="Cantidad">{m.cantidad > 0 ? '+' : ''}{m.cantidad}</td>
              <td data-label="Quién">{m.quien ?? '—'}</td><td className="t-linea muted" data-label="Nota">{m.nota ?? ''}</td></tr>))}</tbody>
        </table></div>)}
    </section>;
  }

  return (
    <>
      <Encabezado titulo="Consignación" sub="Mercancía en otras tiendas: entregas, inventario consignado y movimientos" />
      <div className="filtros" style={{ marginBottom: 12 }}>
        {PESTANAS.map(([k, t]) => <Link key={k} href={`/consignacion?tab=${k}${sel && k !== 'productos' && k !== 'consignatarios' ? `&c=${sel.id}` : ''}`} className={tab === k ? 'activo' : ''}>{t}</Link>)}
      </div>
      {cuerpo}
    </>
  );
}
