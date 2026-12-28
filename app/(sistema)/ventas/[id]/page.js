import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { hoy } from '@/lib/fechas';
import { cop, fecha, fechaHora, num } from '@/lib/formato';
import { contexto } from '@/lib/sesion';
import { devolucionesDeVenta, puedeDevolver } from '@/lib/devoluciones';
import { ATRASADA, atiendeGarantias, ESTADOS, numeroGarantia } from '@/lib/garantias';
import { FORMA_PAGO, LINEAS, numeroVenta } from '@/lib/ventasProductos';
import { enlaceWhatsApp } from '@/lib/whatsapp';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import { anularVenta } from '@/servidor/ventas';

// Una venta con su recibo: para imprimir, guardar en PDF o mandar por WhatsApp
export default async function Venta({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const v = await uno(`select v.*, (v.creado_en at time zone 'America/Bogota')::date dia_creada, e.nombre empresa, e.nit, e.telefono tel_empresa, e.direccion, e.ciudad, e.pie_recibo, t.nombre cliente, t.documento, t.telefono, em.nombre vendedor,
      (select nombre from miembros where user_id = v.registrado_por limit 1) registro, (select nombre from miembros where user_id = v.anulada_por limit 1) anulo, d.id lista,
      (select ${LINEAS} from inv_documentos d where d.venta_id = v.id order by d.anulado_en is not null, d.creado_en desc limit 1) lineas
    from ventas v join empresas e on e.id = v.empresa_id left join terceros t on t.id = v.cliente_id left join empleados em on em.id = v.vendedor_id
    left join inv_documentos d on d.venta_id = v.id and d.anulado_en is null where v.id = $1`, [id]);
  const puede = k => v && ctx.empresasCon(k).includes(v.empresa_id);
  if (!v || !(puede('ventas_ver_todas') || puede('revision') || puede('cartera') || (puede('ventas_registrar') && v.registrado_por === ctx.usuario.id))) notFound();
  const pagos = await sql(`select vp.forma, vp.monto, vp.referencia, c.nombre cuenta, ef.nombre entidad, exists (select 1 from cobros where venta_pago_id = vp.id) cobrado from venta_pagos vp
    left join cuentas c on c.id = vp.cuenta_id left join entidades_financiacion ef on ef.id = vp.entidad_id where vp.venta_id = $1 order by vp.entidad_id nulls first, vp.monto desc`, [id]);
  const [devs, garantias] = await Promise.all([devolucionesDeVenta(id), sql(`select g.id, g.numero, g.producto, g.estado, ${ATRASADA('$2')} atrasada from garantias g where g.venta_id = $1 order by g.numero`, [id, hoy()])]);
  const propias = devs.filter(d => d.venta_id === id), origen = devs.find(d => d.cambio_id === id), devuelto = propias.reduce((s, d) => s + d.total, 0);
  const lineas = v.lineas ?? [{ descripcion: v.producto ?? 'Venta', cantidad: 1, precio: Number(v.total) }];
  const numero = v.numero ? numeroVenta(v.numero) : v.numero_factura ?? '—', cayo = v.revision === 'rechazada';
  const medio = p => (p.entidad ?? `${FORMA_PAGO[p.forma]}${p.forma !== 'efectivo' && p.cuenta ? ` (${p.cuenta})` : ''}`);
  const costos = puede('inventario_costos') && v.lista && v.lineas, costo = costos && v.lineas.every(l => l.costo_total > 0) ? v.lineas.reduce((s, l) => s + l.costo_total, 0) : null;
  const devuelve = v.revision === 'aprobada' && v.lista && puedeDevolver(ctx, v) && devuelto < v.total, garantiza = !cayo && atiendeGarantias(ctx).includes(v.empresa_id);
  const anula = v.numero && !cayo && !devs.length && !pagos.some(p => p.cobrado) && (puede('revision') || (puede('ventas_registrar') && v.registrado_por === ctx.usuario.id && v.dia_creada === hoy() && (v.al_contado || v.revision === 'pendiente')));
  const texto = [`*${v.empresa}* — Recibo de venta ${numero}`, `Fecha: ${fecha(v.fecha)}`, v.cliente && `Cliente: ${v.cliente}`, '',
    ...lineas.map(l => `${num(l.cantidad)} × ${l.descripcion}${l.seriales ? ` (serial ${l.seriales.join(', ')})` : ''}: ${cop(l.cantidad * l.precio)}`), '', `*Total: ${cop(v.total)}*`,
    `Pago: ${pagos.map(p => `${medio(p)}${pagos.length > 1 ? ` ${cop(p.monto)}` : ''}`).join(' + ')}`, v.observaciones, v.pie_recibo || '¡Gracias por su compra!', v.tel_empresa && `Tel. ${v.tel_empresa}`]
    .filter(x => x !== null && x !== undefined && x !== false).join('\n');
  return <>
    <div className="no-imprimir barra-recibo">
      <Link href="/ventas" className="btn-sec btn-link">← Ventas</Link>
      {puede('ventas_registrar') && <Link href="/ventas/nueva" className="btn btn-link">Vender otra vez</Link>}
      {!cayo && <a className="btn btn-link btn-wa" href={enlaceWhatsApp(v.telefono, texto)} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>}
      <Acciones />
      {devuelve && <Link href={`/ventas/${v.id}/devolver`} className="btn-sec btn-link">Cambio o devolución</Link>}
      {garantiza && <Link href={`/garantias/nueva?venta=${v.id}`} className="btn-sec btn-link">Recibir garantía</Link>}
    </div>
    {origen && <p className="aviso no-imprimir">Esta venta salió del cambio <Link href={`/ventas/devolucion/${origen.id}`}>{origen.doc}</Link> de la venta {origen.venta_numero ? numeroVenta(origen.venta_numero) : origen.numero_factura}.</p>}
    {propias.map(d => <p key={d.id} className="aviso no-imprimir"><Link href={`/ventas/devolucion/${d.id}`}>{d.cambio_id ? 'Cambio' : 'Devolución'} {d.doc}</Link> del {fecha(d.fecha)}: devolvió {d.productos} por {cop(d.total)}{d.cambio_id ? ` y se llevó la venta ${numeroVenta(d.cambio_numero)}` : ''}.</p>)}
    {garantias.map(g => <p key={g.id} className="aviso no-imprimir"><Link href={`/garantias/${g.id}`}>Garantía {numeroGarantia(g.numero)}</Link> de {g.producto}: {ESTADOS[g.estado][0].toLowerCase()}{g.atrasada ? ' (atrasada)' : ''}.</p>)}
    {ctx.sp.nueva && !cayo && <p className="aviso ok no-imprimir">Venta {numero} guardada.{v.lineas?.some(l => !l.descontado) && ' Lo que no está contado en la bodega se vendió, pero no se descontó.'}{!v.al_contado && v.revision === 'pendiente' && ' Falta que el administrador la confirme.'}</p>}
    {cayo && <p className="aviso error">{v.anulada_en ? `Venta anulada por ${v.anulo ?? '—'} el ${fechaHora(v.anulada_en)}` : 'Venta rechazada'}{v.nota_revision ? `: ${v.nota_revision}` : '.'}</p>}
    <article className="recibo">
      <header><div><b className="recibo-emp">{v.empresa}</b>{v.nit && <div className="muted">NIT {v.nit}</div>}
        {(v.direccion || v.ciudad) && <div className="muted">{[v.direccion, v.ciudad].filter(Boolean).join(', ')}</div>}{v.tel_empresa && <div className="muted">Tel. {v.tel_empresa}</div>}</div>
        <div className="recibo-num"><span className="muted">Recibo de venta</span><b>{v.numero ? '' : 'N° '}{numero}</b><span>{fecha(v.fecha)}</span></div></header>
      <dl>{v.cliente && <><dt>Cliente</dt><dd>{v.cliente}{v.documento ? ` · CC/NIT ${v.documento}` : ''}</dd></>}{v.vendedor && <><dt>Atendió</dt><dd>{v.vendedor}</dd></>}
        {v.numero && v.numero_factura && <><dt>Factura</dt><dd>{v.numero_factura}</dd></>}</dl>
      <ul className="recibo-lineas">{lineas.map((l, i) => <li key={i}><span>{l.descripcion}{l.seriales && <small>Serial: {l.seriales.join(', ')}</small>}<small>{num(l.cantidad)} × {cop(l.precio)}</small></span><b>{cop(l.cantidad * l.precio)}</b></li>)}</ul>
      <div className="recibo-monto"><span>Total</span><b>{cop(v.total)}</b></div>
      <dl>{pagos.map((p, i) => <div key={i} style={{ display: 'contents' }}><dt>{medio(p)}</dt><dd className="n">{cop(p.monto)}</dd></div>)}</dl>
      {v.observaciones && <p>{v.observaciones}</p>}
      <p className="muted recibo-pie">{v.pie_recibo || 'Gracias por su compra.'}<br />Este recibo no es una factura electrónica.</p>
    </article>
    <section className="caja no-imprimir recibo-extra"><p className="muted">Registró {v.registro ?? '—'} el {fechaHora(v.creado_en)}{!v.al_contado && (puede('cartera') || puede('revision')) && <> · <Link href="/cartera">Seguimiento del pago</Link></>}</p>
      {costos && <p>{costo === null ? 'Falta el costo de algún producto: todavía no se sabe la ganancia.' : <>Costó {cop(costo)} · ganancia <b className={v.total - costo < 0 ? 'neg' : 'pos'}>{cop(v.total - costo)}</b> <span className="muted">(solo tú lo ves; no sale en el recibo)</span></>}</p>}
      {anula && <details className="mini-det"><summary>Anular esta venta</summary>
        <FormAccion action={anularVenta} boton="Anular venta" confirmar={`¿Anular la venta ${numero}? Los productos vuelven a la bodega y la venta queda en la lista como anulada.`}><input type="hidden" name="id" value={v.id} /><label className="ancho">¿Por qué?<input name="motivo" required maxLength={300} /></label></FormAccion></details>}
    </section>
  </>;
}
