import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, num } from '@/lib/formato';
import { cartera, ESTADOS_DOC, ESTADOS_ENTREGA, ESTADOS_RC, estadoLiq, lineasLibres, numeroDoc, tiendaDelUsuario } from '@/lib/consignacion';
import { hoy } from '@/lib/fechas';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { tiendaConfirmarRecepcion } from '@/servidor/consignacion';

// Portal de la tienda consignataria: la mercancía que tiene de nosotros y sus entregas. Nunca ve nuestro costo.
export default async function MiConsignacion({ searchParams }) {
  const ctx = await contexto(searchParams);
  const t = await tiendaDelUsuario(ctx.usuario.id);
  if (!t) return (<>
    <Encabezado titulo="Mi consignación" />
    <section className="caja"><p>Tu usuario no está ligado a ninguna tienda en consignación. Pídele al administrador que te lo habilite.</p></section>
  </>);
  const [lineas, entregas, docs, [k], liqs] = await Promise.all([
    lineasLibres(t.id),
    sql(`select e.id, e.numero, e.fecha, e.estado, e.recepcion_nota,
           (select sum(cantidad)::int from consig_entrega_lineas l where l.entrega_id = e.id) unidades,
           (select sum(cantidad * precio_pactado) from consig_entrega_lineas l where l.entrega_id = e.id) total
         from consig_entregas e where e.consignatario_id = $1 and e.estado <> 'borrador' order by e.fecha desc, e.numero desc`, [t.id]),
    sql(`select 'rv' tipo, case when v.reportado_por is distinct from $2 and v.origen = 'tienda' then (select nombre from miembros where user_id = v.reportado_por limit 1) end quien, v.id, v.numero, v.fecha, v.estado, v.motivo_rechazo nota, (select sum(cantidad)::int from consig_venta_lineas x where x.venta_id = v.id) unidades,
           (select sum(cantidad * precio_pactado) from consig_venta_lineas x where x.venta_id = v.id) valor from consig_ventas v where v.consignatario_id = $1
         union all select 'dev', null, d.id, d.numero, d.fecha, d.estado, d.motivo, (select sum(cantidad)::int from consig_devolucion_lineas x where x.devolucion_id = d.id), null
           from consig_devoluciones d where d.consignatario_id = $1
         union all select 'rc', null, r.id, r.numero, r.fecha, r.estado, r.motivo_rechazo, null, r.monto from consig_recaudos r where r.consignatario_id = $1
         union all select 'aj', null, a.id, a.numero, a.fecha, a.estado, null, (select count(*)::int from consig_conciliacion_lineas x where x.conciliacion_id = a.id and x.diferencia <> 0), null
           from consig_conciliaciones a where a.consignatario_id = $1 and a.estado <> 'abierta'
         union all select 'cie', null, k.id, k.numero, k.hasta, k.estado, k.salvedad, null, null from consig_cierres k where k.consignatario_id = $1
         order by fecha desc, numero desc limit 200`, [t.id, ctx.usuario.id]),
    cartera([t.empresa_id], t.id),
    sql(`select * from v_consig_liquidaciones where consignatario_id = $1 and estado = 'emitida' order by fecha desc, numero desc limit 50`, [t.id]),
  ]);
  const libres = lineas.filter(l => l.libre > 0);
  const PRE = { rv: 'RV', dev: 'DEV', aj: 'AJ', rc: 'RC', cie: 'CIE' }, NOMBRE = { rv: 'Reporte de venta', dev: 'Devolución', aj: 'Conciliación', rc: 'Pago', cie: 'Acta de cierre' };
  const ESTADOS = { ...ESTADOS_DOC, rc: ESTADOS_RC, cie: { cerrado: ['Período cerrado', 'verde'], reabierto: ['Reabierto', 'gris'] } };
  const h = hoy();
  const disponibles = lineas;
  const und = lineas.reduce((s, l) => s + l.disponible, 0);
  const valor = lineas.reduce((s, l) => s + l.disponible * l.precio_pactado, 0);
  const porRecibir = entregas.filter(e => e.estado === 'autorizada');

  return (
    <>
      <Encabezado titulo="Mi consignación" sub={`${t.nombre} · mercancía que te dejamos en consignación`} />
      <section className="kpis">
        <div className="kpi"><div className="et">En tu tienda</div><div className="va">{num(und)} und.</div><div className="de">{disponibles.length} {disponibles.length === 1 ? 'línea' : 'líneas'} de producto</div></div>
        <div className="kpi"><div className="et">Valor pactado</div><div className="va">{cop(valor)}</div><div className="de">Lo que nos pagas si vendes todo</div></div>
        <div className="kpi"><div className="et">Saldo por pagar</div><div className={`va ${k.saldo > 0 ? 'neg' : ''}`}>{cop(k.saldo)}</div>
          <div className="de">{k.vencido > 0 ? `${cop(k.vencido)} vencido · ` : ''}{k.und_por_liquidar ? `${cop(k.por_liquidar)} en ventas aún sin liquidar` : 'de tus liquidaciones'}</div></div>
        <div className="kpi"><div className="et">Por confirmar</div><div className={`va ${porRecibir.length ? 'neg' : ''}`}>{porRecibir.length}</div>
          <div className="de">{porRecibir.length === 1 ? 'entrega por recibir' : 'entregas por recibir'}</div></div>
      </section>

      {porRecibir.length > 0 && (
        <section className="caja">
          <h2>Confirma lo que recibiste <small>revisa que llegó todo antes de confirmar</small></h2>
          {porRecibir.map(e => (
            <div key={e.id} className="tarjeta-venta" style={{ marginBottom: 10 }}>
              <div className="tv-cab"><div><b>{numeroDoc('ENT', e.numero)}</b> · {fecha(e.fecha)} · {e.unidades} und. · {cop(e.total)} pactado
                <div><Link prefetch={false} href={`/consignacion/entregas/${e.id}/imprimir`}>Ver el detalle de la entrega</Link></div></div></div>
              <FormAccion action={tiendaConfirmarRecepcion} boton="✓ Confirmo que la recibí" limpiar={false}>
                <input type="hidden" name="id" value={e.id} />
                <label>Quién recibe<input name="recibe_nombre" maxLength={120} /></label>
                <label className="ancho">Novedades (si falta algo o llegó dañado)<input name="recepcion_nota" maxLength={500} /></label>
              </FormAccion>
            </div>))}
        </section>)}

      <section className="caja">
        <h2>Tu mercancía disponible</h2>
        {disponibles.length === 0 ? <Vacio>No tienes mercancía disponible.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Producto</th><th>Entrega</th><th className="n">En tu tienda</th><th className="n">Reportadas sin aprobar</th><th className="n">Nos pagas por unidad</th><th className="n">Precio sugerido</th><th>Seriales libres</th></tr></thead>
            <tbody>{disponibles.map(l => (
              <tr key={l.linea_id}><td className="t-tit">{l.codigo} · {l.descripcion}</td><td data-label="Entrega">{l.doc}</td><td className="n" data-label="En tu tienda"><b>{l.disponible}</b></td><td className="n" data-label="Reportadas sin aprobar">{l.venta_pendiente + l.devolucion_pendiente || '—'}</td>
                <td className="n" data-label="Nos pagas por unidad">{cop(l.precio_pactado)}</td><td className="n" data-label="Precio sugerido">{cop(l.precio_sugerido)}</td><td className="t-linea muted" data-label="Seriales libres">{l.seriales_libres?.join(', ') ?? ''}</td></tr>))}</tbody>
          </table></div>)}
        <p className="muted"><b>Nos pagas por unidad</b> es el precio pactado de cada unidad que vendas. <b>Precio sugerido</b> es el precio de venta que te recomendamos.</p>
      </section>

      {libres.length > 0 && (
        <section className="caja">
          <h2>¿Vendiste o vas a devolver algo?</h2>
          <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link prefetch={false} className="btn btn-link" href="/mi-consignacion/registrar/rv"><Icono n="recibo" /> Reportar ventas</Link>
            <Link prefetch={false} className="btn-sec btn-link" href="/mi-consignacion/registrar/dev"><Icono n="volver" /> Devolvernos mercancía</Link>
          </p>
          <p className="muted">Lo que reportes queda comprometido hasta que lo revisemos: no lo puedes volver a reportar ni devolver.</p>
        </section>)}

      <section className="caja">
        <h2>Tus liquidaciones <small>lo que nos debes por tus ventas aprobadas</small></h2>
        <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link prefetch={false} className="btn btn-link" href="/mi-consignacion/pagar"><Icono n="billete" /> Reportar un pago</Link>
          <Link prefetch={false} className="btn-sec btn-link" href={`/consignacion/cuenta/${t.id}`}>Estado de cuenta</Link></p>
        {k.a_favor > 0 && <p className="aviso ok">Tienes {cop(k.a_favor)} a favor: se aplican a tu próxima liquidación.</p>}
        {liqs.length === 0 ? <Vacio>Todavía no hay liquidaciones.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>N°</th><th>Fecha</th><th className="n">Total</th><th className="n">Saldo</th><th>Vence</th><th>Estado</th></tr></thead>
            <tbody>{liqs.map(l => { const [e, tono] = estadoLiq(l, h); return (
              <tr key={l.id}><td className="t-tit"><Link prefetch={false} href={`/consignacion/doc/liq/${l.id}`}>{numeroDoc('LIQ', l.numero)}</Link></td><td data-label="Fecha">{fecha(l.fecha)}</td>
                <td className="n" data-label="Total">{cop(l.total)}</td><td className="n" data-label="Saldo">{cop(l.saldo)}</td><td data-label="Vence">{fecha(l.vence)}</td><td className="t-mon"><span className={`chip ${tono}`}>{e}</span></td></tr>); })}</tbody>
          </table></div>)}
      </section>

      <section className="caja">
        <h2>Tus reportes, pagos, devoluciones, conciliaciones y cierres</h2>
        {docs.length === 0 ? <Vacio>Todavía no hay documentos.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>N°</th><th>Tipo</th><th>Fecha</th><th className="n">Unidades</th><th className="n">Valor pactado</th><th>Estado</th><th>Nota</th></tr></thead>
            <tbody>{docs.map(x => (
              <tr key={x.id}><td className="t-tit"><Link prefetch={false} href={`/consignacion/doc/${x.tipo}/${x.id}`}>{numeroDoc(PRE[x.tipo], x.numero)}</Link></td><td data-label="Tipo">{NOMBRE[x.tipo]}{x.quien && <div className="muted">por {x.quien}</div>}</td><td data-label="Fecha">{fecha(x.fecha)}</td>
                <td className="n" data-label="Unidades">{x.tipo === 'rc' || x.tipo === 'cie' ? '—' : `${x.unidades ?? 0}${x.tipo === 'aj' ? ' dif.' : ''}`}</td><td className="n" data-label="Valor pactado">{x.valor ? cop(x.valor) : '—'}</td>
                <td className="t-mon"><span className={`chip ${ESTADOS[x.tipo][x.estado][1]}`}>{ESTADOS[x.tipo][x.estado][0]}</span></td>
                <td className="t-linea muted" data-label="Nota">{x.estado === 'rechazado' ? `Rechazado: ${x.nota}` : x.tipo === 'dev' || x.tipo === 'cie' ? x.nota ?? '' : ''}</td></tr>))}</tbody>
          </table></div>)}
      </section>

      <section className="caja">
        <h2>Tus entregas</h2>
        {entregas.length === 0 ? <Vacio>Todavía no hay entregas.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>N°</th><th>Fecha</th><th className="n">Unidades</th><th className="n">Total pactado</th><th>Estado</th><th>Documentos</th></tr></thead>
            <tbody>{entregas.map(e => (
              <tr key={e.id}><td className="t-tit">{numeroDoc('ENT', e.numero)}</td><td data-label="Fecha">{fecha(e.fecha)}</td><td className="n" data-label="Unidades">{e.unidades}</td><td className="n" data-label="Total pactado">{cop(e.total)}</td>
                <td className="t-mon"><span className={`chip ${ESTADOS_ENTREGA[e.estado][1]}`}>{ESTADOS_ENTREGA[e.estado][0]}</span></td>
                <td className="t-linea" data-label="Documentos"><Link prefetch={false} href={`/consignacion/entregas/${e.id}/imprimir`}>Comprobante</Link>
                  {e.estado === 'recibida' && <> · <Link prefetch={false} href={`/consignacion/entregas/${e.id}/imprimir?doc=acta`}>Acta</Link></>}</td></tr>))}</tbody>
          </table></div>)}
      </section>
    </>
  );
}
