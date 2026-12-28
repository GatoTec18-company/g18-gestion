import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import AvisarCliente from '@/components/ui/AvisarCliente';
import Comprobantes from '@/components/ui/Comprobantes';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { Chip, Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import MedioAbono from '@/components/formularios/MedioAbono';
import { abonarPedido, actualizarPedido, anularAbono, guardarItem, pagarProveedorPedido, reactivarPedido } from '@/servidor/pedidos';
import CancelarPedido from '@/components/formularios/CancelarPedido';
import { MOTIVOS_CANCELACION } from '@/lib/cancelacion';

const COMPRA = { pedido: 'pedido hecho', enviado: 'enviado', entregado: 'llegó a la tienda', cancelado: 'cancelado' };
const ESTADOS = [['por_pedir', 'Por pedir'], ['pedido', 'Pedido'], ['en_camino', 'En camino'], ['recibido_en_tienda', 'Recibido en tienda'], ['entregado', 'Entregado'], ['cancelado', 'Cancelado']];

export default async function Pedido({ params, searchParams }) {
  const { id } = await params;
  const ctx = await requerir(searchParams, 'pedidos');
  const verCostos = ctx.puede('pedidos_costos');
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const e = ctx.empresa.id;  // la plata (abonos y pagos) se registra en la empresa activa
  const p = await uno(`select v.*, p.proveedor_id, p.abonado_previo, p.orden_proveedor, p.motivo_cancelacion, p.nota_cancelacion, p.cancelado_en,
      p.abonos_cancelacion, p.devuelto, (select nombre from miembros where user_id = p.cancelado_por limit 1) cancelado_por_nombre
    from v_pedidos v join pedidos p on p.id = v.id where v.id = $1 and v.empresa_id = any($2)`, [id, ctx.empresasCon('pedidos')]);
  if (!p) notFound();
  const [items, historial, proveedores, proveedoresActiva, cuentas, bolsillos, adjuntos, compras, entidades] = await Promise.all([
    sql('select id, descripcion, cantidad, precio_venta from pedido_items where pedido_id = $1 order by descripcion', [id]),
    sql(`select a.fecha, 'Abono del cliente' || case when a.comision > 0 then ' (+ comisión $' || replace(to_char(a.comision, 'FM999,999,999'), ',', '.') || ' a cargo del cliente)' else '' end concepto,
                a.monto, 'entra' sentido,
                coalesce(c.nombre, ef.nombre || case when a.recibido_en is not null then ' · ✓ llegó el ' || to_char(a.recibido_en, 'DD/MM')
                  else coalesce(' · llega ~' || to_char(a.fecha_estimada_pago, 'DD/MM'), ' · por llegar') end) cuenta, m.nombre quien, a.creado_en, a.id abono_id, null::uuid mov_id
         from pedido_abonos a left join cuentas c on c.id = a.cuenta_id left join entidades_financiacion ef on ef.id = a.entidad_id left join lateral (select nombre from miembros where user_id = a.registrado_por limit 1) m on true
         where a.pedido_id = $1
         union all
         select mv.fecha, mv.concepto, mv.monto, 'sale', c.nombre, m.nombre, mv.creado_en, null, mv.id from movimientos mv
         join cuentas c on c.id = mv.cuenta_id left join lateral (select nombre from miembros where user_id = mv.creado_por limit 1) m on true
         where (mv.pedido_id = $1 and mv.tipo = 'egreso' and $2) or mv.id = (select devolucion_movimiento_id from pedidos where id = $1)
         order by 1, 7`, [id, verCostos]),
    sql('select id, nombre from terceros where empresa_id = $1 and es_proveedor and not proveedor_archivado order by nombre', [p.empresa_id]),
    sql('select id, nombre from terceros where empresa_id = $1 and es_proveedor and not proveedor_archivado order by nombre', [e]),
    sql('select id, nombre, tipo from cuentas where empresa_id = $1 and activa order by tipo, nombre', [e]),
    verCostos || ctx.puede('libro') ? sql('select id, codigo, nombre from bolsillos where empresa_id = $1 order by orden', [e]) : [],
    sql('select id, nombre, tipo from comprobantes where pedido_id = $1 order by creado_en', [id]),
    sql(`select tienda, numero_pedido, estado, total, entrega_estimada, movimiento_id, pago_aparte from compras where pedido_id = $1 order by fecha`, [id]),
    sql('select id, nombre, comision from entidades_financiacion where empresa_id = $1 and activa order by nombre', [e]),
  ]);
  const hoyCol = hoy();
  const efectivo = cuentas.find(c => c.tipo === 'efectivo')?.id;
  const banco = cuentas.find(c => c.tipo === 'banco')?.id;
  const cancelado = p.estado === 'cancelado';
  const compraActiva = compras.find(c => c.estado !== 'cancelado')?.tienda;
  const DESTINO_ABONOS = { devuelto: `se le devolvieron ${cop(p.devuelto)}`, saldo_favor: `los ${cop(p.abonado)} abonados quedaron como saldo a favor del cliente`,
    retenido: `la tienda se quedó con los ${cop(p.abonado)} abonados`, sin_abonos: 'no había abonos' };

  return (
    <>
      <Encabezado titulo={`${p.numero} · ${p.producto ?? ''}`} sub={`${p.cliente ?? 'Sin cliente'}${p.telefono ? ' · ' + p.telefono : ''} · pedido el ${fecha(p.fecha_pedido)}`}>
        <Chip>{p.alerta}</Chip>
        <Link href="/pedidos" className="btn-sec btn-link">Volver</Link>
      </Encabezado>

      <section className="kpis">
        <div className="kpi"><div className="et">Valor</div><div className="va">{cop(p.valor)}</div></div>
        <div className="kpi"><div className="et">Abonado</div><div className="va">{cop(p.abonado)}</div>
          {p.abonado_previo > 0 && <div className="de">{cop(p.abonado_previo)} de antes del sistema</div>}</div>
        <div className="kpi"><div className="et">Saldo del cliente</div><div className={`va ${p.saldo > 0 ? 'neg' : ''}`}>{cop(p.saldo)}</div></div>
        {verCostos && <>
          <div className="kpi"><div className="et">Pagado al proveedor</div><div className="va">{cop(p.costo_pagado)}</div></div>
          <div className="kpi"><div className="et">Utilidad</div><div className="va">{p.utilidad === null ? '—' : cop(p.utilidad)}</div>
            <div className="de">{p.utilidad === null ? 'Falta valor o pago al proveedor' : 'Valor − pagado al proveedor'}</div></div>
        </>}
      </section>

      {cancelado && (
        <section className="caja aviso-cancelado">
          <h2>Pedido cancelado {p.cancelado_en && <small>el {fecha(p.cancelado_en)}{p.cancelado_por_nombre ? ` por ${p.cancelado_por_nombre}` : ''}</small>}</h2>
          <p style={{ margin: '0 0 6px' }}><b>Motivo:</b> {MOTIVOS_CANCELACION[p.motivo_cancelacion] ?? 'sin motivo registrado'}{p.nota_cancelacion ? ` · ${p.nota_cancelacion}` : ''}</p>
          {p.abonos_cancelacion && <p style={{ margin: '0 0 10px' }}><b>Abonos:</b> {DESTINO_ABONOS[p.abonos_cancelacion]}.</p>}
          <FormAccion action={reactivarPedido} boton="Reactivar pedido" className="mini" limpiar={false}
            confirmar={`¿Reactivar el pedido? Vuelve a quedar abierto como “Por pedir”.${p.abonos_cancelacion === 'devuelto' ? ' La devolución registrada se borra del Libro diario.' : ''}`}>
            <input type="hidden" name="pedido_id" value={p.id} />
          </FormAccion>
        </section>)}

      {!cancelado && <div className="dos">
        <section className="caja">
          <h2>Estado y entrega</h2>
          <FormAccion action={actualizarPedido} boton="Guardar cambios" limpiar={false}>
            <input type="hidden" name="pedido_id" value={p.id} />
            <label>Estado<select name="estado" defaultValue={p.estado}>{ESTADOS.filter(([v]) => v !== 'cancelado').map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
            <label>Entrega estimada<input type="date" name="fecha_estimada" defaultValue={p.fecha_estimada ?? ''} /></label>
            <label>Entregado el (si aplica)<input type="date" name="fecha_entrega_real" defaultValue={p.fecha_entrega_real ?? ''} /></label>
            <label>Proveedor<select name="proveedor_id" defaultValue={p.proveedor_id ?? ''}>
              <option value="">—</option>{proveedores.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
            {ctx.puede('compras') ? <label>N° de orden en la tienda (opcional)<input name="orden_proveedor" defaultValue={p.orden_proveedor ?? ''} placeholder="Ej. 112-6591727-8606631" /></label>
              : <input type="hidden" name="orden_proveedor" value={p.orden_proveedor ?? ''} />}
            <label className="ancho">Observaciones<input name="observaciones" defaultValue={p.observaciones ?? ''} /></label>
          </FormAccion>
          {compras.length > 0 ? compras.map(c => (
            <p key={c.numero_pedido ?? c.tienda} className="muted" style={{ marginTop: 10 }}>
              <Icono n="carrito" /> Comprado en <b>{c.tienda}</b>{c.numero_pedido ? ` · orden ${c.numero_pedido}` : ''} · {COMPRA[c.estado]}
              {c.entrega_estimada && c.estado !== 'entregado' ? ` · llega a la tienda el ${fecha(c.entrega_estimada)}` : ''}
              {verCostos && c.total ? ` · costó ${cop(c.total)}` : ''}
              {verCostos && (c.movimiento_id || c.pago_aparte ? ' · pago registrado' : ' · falta registrar el pago en Compras')}
            </p>)) : <p className="muted" style={{ marginTop: 10 }}>Todavía no está ligado a una compra. Cuando se compre, se enlaza desde <b>Compras</b> y el pedido avanza solo con los correos de Amazon.</p>}
        </section>

        <section className="caja">
          <h2>Productos</h2>
          {items.map(it => (
            <FormAccion key={it.id} action={guardarItem} boton="Guardar" className="mini" limpiar={false}>
              <input type="hidden" name="pedido_id" value={p.id} /><input type="hidden" name="item_id" value={it.id} />
              <input name="descripcion" defaultValue={it.descripcion} style={{ width: 220 }} aria-label="Descripción" />
              <input name="cantidad" defaultValue={it.cantidad} style={{ width: 60 }} aria-label="Cantidad" />
              <input name="precio_venta" defaultValue={it.precio_venta ?? ''} placeholder="Valor" aria-label="Valor" />
            </FormAccion>
          ))}
          <details style={{ marginTop: 10 }}><summary>+ Agregar otro producto</summary>
            <FormAccion action={guardarItem} boton="Agregar" className="mini">
              <input type="hidden" name="pedido_id" value={p.id} />
              <input name="descripcion" placeholder="Descripción" style={{ width: 220 }} required />
              <input name="cantidad" defaultValue="1" style={{ width: 60 }} />
              <input name="precio_venta" placeholder="Valor" />
            </FormAccion>
          </details>
        </section>
      </div>}

      {!cancelado && <div className="dos">
        <section className="caja">
          <h2>Registrar abono del cliente</h2>
          <FormAccion action={abonarPedido} boton="Registrar abono">
            <input type="hidden" name="pedido_id" value={p.id} />
            <label>Fecha<input type="date" name="fecha" defaultValue={hoyCol} required /></label>
            <MedioAbono cuentas={cuentas} entidades={entidades} montoInicial={p.saldo > 0 ? p.saldo : ''} cuentaInicial={efectivo} />
          </FormAccion>
          <p className="muted">Medio de {ctx.empresa.nombre}. Es un registro de control del pedido. Con efectivo o bancos, la plata entra a la caja con el total del día en el Libro diario. Con Addi, Sumas Pay, tarjeta o cooperativa, la comisión se le cobra al cliente encima.</p>
        </section>
        {verCostos && (
          <section className="caja">
            <h2>Registrar pago al proveedor</h2>
            <FormAccion action={pagarProveedorPedido} boton="Registrar pago">
              <input type="hidden" name="pedido_id" value={p.id} />
              <label>Fecha<input type="date" name="fecha" defaultValue={hoyCol} required /></label>
              <label>Monto<input name="monto" inputMode="numeric" required /></label>
              <label>Sale de<select name="cuenta_id" defaultValue={banco}>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
              <label>Bolsillo<select name="bolsillo_id" defaultValue={bolsillos[0]?.id}>{bolsillos.map(b => <option key={b.id} value={b.id}>{b.codigo} · {b.nombre}</option>)}</select></label>
              <label>Proveedor<select name="proveedor_id" defaultValue={proveedoresActiva.some(x => x.id === p.proveedor_id) ? p.proveedor_id : ''}>
                <option value="">—</option>{proveedoresActiva.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
            </FormAccion>
            <p className="muted">Sale de la caja de <b>{ctx.empresa.nombre}</b>: queda en el Libro diario como egreso “Pedidos de clientes”, ligado a este pedido.</p>
          </section>
        )}
      </div>}

      {!cancelado && p.estado !== 'entregado' && (
        <details className="caja cancelar-pedido">
          <summary><b><Icono n="cerrar" /> Cancelar pedido</b> <span className="muted">· no se consiguió el producto, el cliente se arrepintió…</span></summary>
          <CancelarPedido pedido={p.id} abonado={Number(p.abonado) || 0} puedeDevolver={ctx.puede('libro')} cuentas={cuentas} bolsillos={bolsillos}
            cuentaInicial={efectivo} hoy={hoyCol} compraActiva={compraActiva} />
          <p className="muted">La devolución sale de la caja de <b>{ctx.empresa.nombre}</b> y queda en el Libro diario como “Devoluciones a clientes”. Si te equivocas, puedes reactivar el pedido.</p>
        </details>)}

      <section className="caja">
        <h2>Avisar al cliente por WhatsApp</h2>
        <AvisarCliente p={p} empresa={ctx.empresas.find(x => x.id === p.empresa_id)?.nombre ?? ''} />
      </section>

      <section className="caja">
        <h2>Comprobantes <small>recibos de abonos, factura del proveedor, guía de envío</small></h2>
        <Comprobantes destino="pedido" id={id} lista={adjuntos} />
      </section>

      <section className="caja">
        <h2>Historial de este pedido</h2>
        {historial.length === 0 ? <Vacio>{p.abonado_previo > 0 ? `El abono de ${cop(p.abonado_previo)} se registró antes, en la hoja.` : 'Todavía no hay abonos ni pagos.'}</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Fecha</th><th>Concepto</th><th>Medio / cuenta</th><th>Registró</th><th className="n">Entra</th><th className="n">Sale</th><th /></tr></thead>
            <tbody>{historial.map((m, i) => (
              <tr key={i}><td data-label="Fecha">{fecha(m.fecha)}</td><td className="t-tit">{m.concepto}</td><td>{m.cuenta ?? '—'}</td><td data-label="Registró">{m.quien ?? '—'}</td>
                <td className="n pos t-mon">{m.sentido === 'entra' ? `+${cop(m.monto)}` : ''}</td><td className="n t-mon">{m.sentido === 'sale' ? `−${cop(m.monto)}` : ''}</td>
                <td className="t-acc">{m.abono_id ? (<div className="fila-botones">
                  <Link href={`/pedidos/${p.id}/recibo/${m.abono_id}`} className="btn-sec btn-link mini-btn"><Icono n="recibo" /> Recibo</Link>
                  <FormAccion action={anularAbono} boton="Anular" className="mini" limpiar={false} confirmar="¿Anular este abono?">
                    <input type="hidden" name="abono_id" value={m.abono_id} />
                  </FormAccion></div>) : m.mov_id ? <Link href={`/libro/movimiento/${m.mov_id}`} className="muted">corregir</Link> : null}</td></tr>))}
            </tbody>
          </table></div>)}
      </section>
    </>
  );
}
