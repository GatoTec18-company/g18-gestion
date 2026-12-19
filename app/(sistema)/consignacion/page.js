import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { datosConsignacion } from '@/lib/consignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import UnidadesConsignacion from '@/components/formularios/UnidadesConsignacion';
import { HistorialUnidad, PagosConsignacion } from '@/components/ui/Consignacion';
import { cambiarItem, editarItem, enviarMercancia, guardarConsignatario, rechazarPago, verificarPago } from '@/servidor/consignacion';

// Mercancía que dejamos en consignación en otras tiendas: qué tienen, qué vendieron, qué deben y qué pagaron.
export default async function Consignacion({ searchParams }) {
  const ctx = await requerir(searchParams, 'consignacion');
  const { sp } = ctx;
  const hoy = hoyCol();
  const ids = ctx.empresasCon('consignacion');
  const [tiendas, usuarios, cuentas] = await Promise.all([
    sql(`select c.*, split_part(e.nombre, ' ', 1) empresa,
           coalesce((select sum(costo) from consignacion_items i where i.consignatario_id = c.id and i.estado = 'en_tienda'), 0) en_tienda,
           coalesce((select count(*) from consignacion_items i where i.consignatario_id = c.id and i.estado = 'en_tienda'), 0)::int n_en_tienda,
           coalesce((select sum(costo) from consignacion_items i where i.consignatario_id = c.id and i.estado = 'vendido'), 0) por_pagar,
           coalesce((select sum(monto) from consignacion_pagos p where p.consignatario_id = c.id and p.estado = 'por_verificar'), 0) por_verificar
         from consignatarios c join empresas e on e.id = c.empresa_id where c.empresa_id = any($1) order by c.activo desc, c.nombre`, [ids]),
    ctx.puede('configuracion') ? sql(`select distinct on (u.id) u.id, m.nombre from usuarios u join miembros m on m.user_id = u.id and m.activo order by u.id, m.nombre`) : [],
    sql(`select id, empresa_id, nombre from cuentas where empresa_id = any($1) and activa order by (tipo = 'banco') desc, nombre`, [ctx.empresasCon('libro')]),
  ]);
  const t = tiendas.find(x => x.id === sp.t) ?? tiendas.find(x => x.activo) ?? null;
  const d = t ? await datosConsignacion(t.id) : null;
  const ver = sp.ver === 'todas' ? 'todas' : 'activas';
  const lista = d ? (ver === 'todas' ? d.items : d.items.filter(i => ['en_tienda', 'vendido', 'pago_reportado'].includes(i.estado))) : [];
  // Dónde puede entrar la plata al verificar: cuentas de la empresa dueña (si la persona maneja su Libro diario)
  const destinos = t ? cuentas.filter(c => c.empresa_id === t.empresa_id).map(c => [`cuenta:${c.id}`, `Entró a ${c.nombre} (queda en el Libro diario)`]) : [];
  const porVerificar = d ? d.pagos.filter(p => p.estado === 'por_verificar') : [];

  // Acciones e historial de cada unidad
  const extras = Object.fromEntries((d?.items ?? []).map(i => [i.id, (
    <details key={i.id} className="mini-det">
      <summary>Ver</summary>
      <HistorialUnidad eventos={d.historial[i.id] ?? []} />
      {['en_tienda', 'vendido', 'devuelto'].includes(i.estado) && (
        <FormAccion action={editarItem} boton="Guardar cambios" className="formulario" limpiar={false}>
          <input type="hidden" name="id" value={i.id} />
          <label className="ancho">Producto<input name="producto" defaultValue={i.producto} required /></label>
          <label>Referencia / serial<input name="referencia" defaultValue={i.referencia ?? ''} /></label>
          <label>Se la dejamos en<input name="costo" inputMode="numeric" defaultValue={i.costo} required /></label>
          <label>Nuestro precio de venta<input name="precio_venta" inputMode="numeric" defaultValue={i.precio_venta ?? ''} /></label>
          <label className="ancho">Nota<input name="nota" defaultValue={i.nota ?? ''} /></label>
        </FormAccion>)}
      <div className="fila-botones">
        {i.estado === 'en_tienda' && <>
          <FormAccion action={cambiarItem} boton="Marcar vendida" className="mini" limpiar={false}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="accion" value="vendido" /></FormAccion>
          <FormAccion action={cambiarItem} boton="Nos la devolvieron" className="mini" limpiar={false} confirmar="¿La tienda nos devolvió esta unidad?"><input type="hidden" name="id" value={i.id} /><input type="hidden" name="accion" value="devuelto" /></FormAccion>
        </>}
        {['vendido', 'devuelto'].includes(i.estado) && (
          <FormAccion action={cambiarItem} boton={i.estado === 'vendido' ? 'Deshacer venta' : 'Volvió a la tienda'} className="mini" limpiar={false}>
            <input type="hidden" name="id" value={i.id} /><input type="hidden" name="accion" value="en_tienda" /></FormAccion>)}
      </div>
    </details>)]));

  return (
    <>
      <Encabezado titulo="Consignación" sub="Mercancía que dejamos en otras tiendas: qué tienen, qué vendieron y qué nos han pagado" />

      {tiendas.length > 1 && (
        <div className="filtros" style={{ marginBottom: 12 }}>
          {tiendas.map(x => <Link key={x.id} href={`/consignacion?t=${x.id}`} className={t?.id === x.id ? 'activo' : ''}>
            {x.nombre}{x.por_verificar > 0 ? ' 🔔' : ''}{!x.activo ? ' (inactiva)' : ''}</Link>)}
        </div>)}

      {!t ? <section className="caja"><Vacio>Todavía no hay tiendas en consignación. Créala abajo.</Vacio></section> : <>
        <section className="kpis">
          <div className="kpi"><div className="et">En {t.nombre}</div><div className="va">{d.totales.nEnTienda} und.</div>
            <div className="de">Nos deben {cop(d.totales.enTienda)} cuando las vendan{d.totales.valorVentaEnTienda ? ` · a nuestro precio ${cop(d.totales.valorVentaEnTienda)}` : ''}</div></div>
          <div className="kpi"><div className="et">Vendidas · por pagar</div><div className={`va ${d.totales.porPagar > 0 ? 'neg' : ''}`}>{cop(d.totales.porPagar)}</div>
            <div className="de">{d.totales.nPorPagar} und.</div></div>
          <div className="kpi"><div className="et">Pagos por verificar</div><div className="va">{cop(d.totales.porVerificar)}</div>
            <div className="de">{porVerificar.length} {porVerificar.length === 1 ? 'pago' : 'pagos'}</div></div>
          <div className="kpi"><div className="et">Pagado</div><div className="va">{cop(d.totales.pagado)}</div>
            <div className="de">{d.totales.nPagado} und.{d.totales.nDevuelto ? ` · ${d.totales.nDevuelto} devueltas` : ''}</div></div>
        </section>

        {porVerificar.length > 0 && (
          <section className="caja">
            <h2>Pagos por verificar <small>revisa que la plata sí llegó</small></h2>
            {porVerificar.map(p => (
              <div key={p.id} className="tarjeta-venta" style={{ marginBottom: 10 }}>
                <div className="tv-cab"><div><b>{cop(p.monto)}</b> · {p.medio}{p.referencia ? ` · ref. ${p.referencia}` : ''}
                  <div className="muted">Del {fecha(p.fecha)} · reportó {p.reportado_nombre ?? 'la tienda'} · {p.unidades} und.: {p.detalle}</div>
                  {p.nota && <div className="muted">{p.nota}</div>}
                  {p.comprobante_id && <div><a href={`/api/comprobante/${p.comprobante_id}`} target="_blank" rel="noreferrer">📎 Ver comprobante</a></div>}</div></div>
                <div className="dos">
                  <FormAccion action={verificarPago} boton="✓ Sí llegó: verificar" className="formulario" limpiar={false}>
                    <input type="hidden" name="id" value={p.id} />
                    <label className="ancho">¿Dónde entró la plata?<select name="destino" defaultValue={destinos[0]?.[0] ?? 'fuera'}>
                      {destinos.map(([v, x]) => <option key={v} value={v}>{x}</option>)}
                      <option value="fuera">No registrar en el Libro diario (ya está o se anota aparte)</option></select></label>
                  </FormAccion>
                  <FormAccion action={rechazarPago} boton="No llegó: rechazar" className="formulario" limpiar={false}>
                    <input type="hidden" name="id" value={p.id} />
                    <label className="ancho">Motivo<input name="motivo" required maxLength={200} placeholder="Ej. no aparece la transferencia" /></label>
                  </FormAccion>
                </div>
              </div>))}
          </section>)}

        <section className="caja">
          <h2>Unidades en {t.nombre} <small>marca varias para registrar un pago que te hicieron en persona</small></h2>
          <div className="filtros">
            <Link href={`/consignacion?t=${t.id}`} className={ver === 'activas' ? 'activo' : ''}>Pendientes</Link>
            <Link href={`/consignacion?t=${t.id}&ver=todas`} className={ver === 'todas' ? 'activo' : ''}>Todas (con pagadas y devueltas)</Link>
          </div>
          {lista.length === 0 ? <Vacio>No hay unidades en esta vista.</Vacio>
            : <UnidadesConsignacion items={lista} modo="nosotros" extras={extras} consignatarioId={t.id} destinos={destinos} hoy={hoy} />}
        </section>

        <section className="caja">
            <h2>Dejar mercancía en {t.nombre}</h2>
            <FormAccion action={enviarMercancia} boton="Enviar en consignación">
              <input type="hidden" name="consignatario_id" value={t.id} />
              <label className="ancho">Producto<input name="producto" required maxLength={160} placeholder="Ej. iPhone 13 128GB negro" /></label>
              <label>Se la dejamos en (por unidad)<input name="costo" inputMode="numeric" required placeholder="Lo que nos paga la tienda" /></label>
              <label>Nuestro precio de venta<input name="precio_venta" inputMode="numeric" placeholder="Guía para la tienda" /></label>
              <label>Fecha<input type="date" name="fecha" defaultValue={hoy} /></label>
              <label>Cantidad (si no tienen serial)<input name="cantidad" inputMode="numeric" defaultValue="1" /></label>
              <label className="ancho">Seriales / IMEI / referencias (una por renglón)
                <textarea name="referencias" rows={3} placeholder={'Una unidad por renglón. Si escribes 3, se crean 3 unidades.'} /></label>
              <label className="ancho">Nota (opcional)<input name="nota" maxLength={200} /></label>
            </FormAccion>
            <p className="muted">Cada unidad queda con su historial: cuándo se dejó, cuándo se vendió y con qué pago se cobró.</p>
        </section>
        <section className="caja">
          <h2>Pagos de {t.nombre}</h2>
          <PagosConsignacion pagos={d.pagos} />
        </section>
      </>}

      <section className="caja">
        <h2>Tiendas en consignación</h2>
        {tiendas.map(x => (
          <FormAccion key={x.id} action={guardarConsignatario} boton="Guardar" className="mini" limpiar={false}>
            <input type="hidden" name="id" value={x.id} />
            <input name="nombre" defaultValue={x.nombre} required style={{ width: 160 }} />
            <input name="telefono" defaultValue={x.telefono ?? ''} placeholder="Teléfono" style={{ width: 120 }} />
            <span className="muted">de {x.empresa}</span>
            {ctx.puede('configuracion') && <select name="usuario_id" defaultValue={x.usuario_id ?? ''} title="Usuario con el que la tienda entra a su panel" style={{ width: 190 }}>
              <option value="">Sin acceso a la app</option>
              {usuarios.map(u => <option key={u.id} value={u.id}>Entra como: {u.nombre}</option>)}</select>}
            <label className="mini"><input type="checkbox" name="activo" defaultChecked={x.activo} style={{ width: 'auto' }} /> activa</label>
          </FormAccion>))}
        <h3 className="subt">Agregar tienda</h3>
        <FormAccion action={guardarConsignatario} boton="Agregar" className="mini">
          <input name="nombre" placeholder="Nombre de la tienda" required style={{ width: 180 }} />
          <input name="telefono" placeholder="Teléfono" style={{ width: 120 }} />
          {ctx.empresasCon('consignacion').length > 1 && <select name="empresa_id" defaultValue={ctx.empresa.id} title="Empresa dueña de la mercancía">
            {ctx.empresas.filter(e => ids.includes(e.id)).map(e => <option key={e.id} value={e.id}>Mercancía de {e.nombre}</option>)}</select>}
        </FormAccion>
        {ctx.puede('configuracion') && <p className="muted">Para que la tienda entre a ver su mercancía: créale un usuario en Configuración → Usuarios (rol Colaborador, sin permisos)
          y elígelo en <b>“Entra como”</b>. Al entrar le aparece <b>Mi consignación</b>: ve lo que tiene, marca lo que vende y nos reporta los pagos.</p>}
      </section>
    </>
  );
}
