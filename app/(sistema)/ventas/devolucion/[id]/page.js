import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { devolucion, lineasDevueltas, puedeDevolver } from '@/lib/devoluciones';
import { hoy } from '@/lib/fechas';
import { cop, fecha, fechaHora, num } from '@/lib/formato';
import { contexto } from '@/lib/sesion';
import { LINEAS, numeroVenta } from '@/lib/ventasProductos';
import { enlaceWhatsApp } from '@/lib/whatsapp';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import { anularDevolucion } from '@/servidor/devoluciones';

// Comprobante de un cambio o una devolución
export default async function Devolucion({ params, searchParams }) {
  const ctx = await contexto(searchParams), { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await devolucion(id), en = k => r && ctx.empresasCon(k).includes(r.empresa_id);
  if (!r || !(en('ventas_ver_todas') || en('cartera') || r.creado_por === ctx.usuario.id || puedeDevolver(ctx, { empresa_id: r.empresa_id, registrado_por: r.vendio }))) notFound();
  const [lineas, e, nuevas, medio, pagoCambio, x] = await Promise.all([lineasDevueltas(id), uno('select * from empresas where id = $1', [r.empresa_id]),
    r.cambio_id ? uno(`select ${LINEAS} lineas from inv_documentos d where d.venta_id = $1 order by d.creado_en desc limit 1`, [r.cambio_id]) : null,
    r.movimiento_id ? uno('select c.nombre from movimientos m join cuentas c on c.id = m.cuenta_id where m.id = $1', [r.movimiento_id]) : null,
    r.cambio_id ? sql(`select monto::float8 monto from venta_pagos where venta_id = $1 and forma <> 'cambio'`, [r.cambio_id]) : [],
    uno(`select (select nombre from miembros where user_id = $1 limit 1) hizo, (select nombre from miembros where user_id = $2 limit 1) anulo, ($3::timestamptz at time zone 'America/Bogota')::date dia`, [r.creado_por, r.anulada_por, r.creado_en])]);
  const de = r.venta_numero ? numeroVenta(r.venta_numero) : r.numero_factura ?? '', pago = pagoCambio.reduce((s, p) => s + p.monto, 0), titulo = r.cambio_id ? 'Cambio' : 'Devolución';
  const anula = !r.anulada_en && (en('revision') || (en('ventas_registrar') && r.creado_por === ctx.usuario.id && x.dia === hoy())) && (!r.movimiento_id || en('libro'));
  const texto = [`*${e.nombre}* — ${titulo} ${r.doc}`, `Fecha: ${fecha(r.fecha)}`, de && `De la venta ${de}`, '', 'Devolvió:', ...lineas.map(l => `${num(l.cantidad)} × ${l.descripcion}${l.seriales ? ` (serial ${l.seriales.join(', ')})` : ''}: ${cop(l.valor)}`),
    ...(nuevas ? ['', 'Se llevó:', ...nuevas.lineas.map(l => `${num(l.cantidad)} × ${l.descripcion}${l.seriales ? ` (serial ${l.seriales.join(', ')})` : ''}: ${cop(l.cantidad * l.precio)}`)] : []), '',
    pago > 0 && `Pagó de más: ${cop(pago)}`, r.reembolso > 0 && `Se le devolvió: ${cop(r.reembolso)}`, r.descontado > 0 && `Se descontó de lo que faltaba por pagar: ${cop(r.descontado)}`, e.telefono && `Tel. ${e.telefono}`].filter(t => t || t === '').join('\n');
  return <>
    <div className="no-imprimir barra-recibo"><Link href={`/ventas/${r.venta_id}`} className="btn-sec btn-link">← Venta {de}</Link>
      {!r.anulada_en && <a className="btn btn-link btn-wa" href={enlaceWhatsApp(r.telefono, texto)} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>}<Acciones /></div>
    {ctx.sp.nueva && !r.anulada_en && <p className="aviso ok no-imprimir">{titulo} {r.doc} {r.cambio_id ? 'guardado' : 'guardada'}.{lineas.some(l => l.volvio) && ' Lo que llegó bueno ya está en la bodega.'}{lineas.some(l => l.bueno && !l.volvio) && ' Lo que no está contado en la bodega no se sumó.'}{r.reembolso > 0 && ' La plata devuelta quedó en el Libro diario.'}</p>}
    {r.anulada_en && <p className="aviso error">Anulada por {x.anulo ?? '—'} el {fechaHora(r.anulada_en)}: {r.motivo_anulacion}</p>}
    <article className="recibo">
      <header><div><b className="recibo-emp">{e.nombre}</b>{e.nit && <div className="muted">NIT {e.nit}</div>}{(e.direccion || e.ciudad) && <div className="muted">{[e.direccion, e.ciudad].filter(Boolean).join(', ')}</div>}{e.telefono && <div className="muted">Tel. {e.telefono}</div>}</div>
        <div className="recibo-num"><span className="muted">{titulo}</span><b>{r.doc}</b><span>{fecha(r.fecha)}</span></div></header>
      <dl>{r.cliente && <><dt>Cliente</dt><dd>{r.cliente}{r.documento ? ` · CC/NIT ${r.documento}` : ''}</dd></>}<dt>Venta original</dt><dd>{de} · {fecha(r.venta_fecha)}</dd><dt>Motivo</dt><dd>{r.motivo}</dd></dl>
      <b>Devolvió</b>
      <ul className="recibo-lineas">{lineas.map(l => <li key={l.id}><span>{l.descripcion}{l.seriales && <small>Serial: {l.seriales.join(', ')}</small>}<small>{num(l.cantidad)} {l.cantidad === 1 ? 'unidad' : 'unidades'} · {l.bueno ? 'en buen estado' : 'con daño'}</small></span><b>{cop(l.valor)}</b></li>)}</ul>
      {nuevas && <><b>Se llevó</b><ul className="recibo-lineas">{nuevas.lineas.map(l => <li key={l.linea}><span>{l.descripcion}{l.seriales && <small>Serial: {l.seriales.join(', ')}</small>}<small>{num(l.cantidad)} × {cop(l.precio)}</small></span><b>{cop(l.cantidad * l.precio)}</b></li>)}</ul></>}
      <div className="recibo-monto"><span>{pago > 0 ? 'El cliente pagó' : r.reembolso > 0 ? 'Se le devolvió' : r.descontado > 0 ? 'Se descontó de lo que faltaba' : 'Diferencia'}</span><b>{cop(pago || r.reembolso || r.descontado)}</b></div>
      {medio && <p className="muted">Salió de {medio.nombre}.</p>}
      {(e.pie_recibo) && <p className="muted recibo-pie">{e.pie_recibo}</p>}
    </article>
    <section className="caja no-imprimir recibo-extra"><p className="muted">Registró {x.hizo ?? '—'} el {fechaHora(r.creado_en)}{r.cambio_id && <> · <Link href={`/ventas/${r.cambio_id}`}>Venta {numeroVenta(r.cambio_numero)}: lo que se llevó</Link></>}{r.movimiento_id && r.empresa_id === ctx.empresa.id && ctx.puede('libro') && <> · <Link href={`/libro/movimiento/${r.movimiento_id}`}>Ver en el Libro diario</Link></>}</p>
      {!r.anulada_en && lineas.some(l => !l.bueno) && <p className="muted">Lo dañado no volvió a la bodega. Si el proveedor lo cambia por uno bueno, regístralo en Inventario → Llegó mercancía, con costo 0 si no te lo cobró.</p>}
      {anula && <details className="mini-det"><summary>Anular {r.cambio_id ? 'este cambio' : 'esta devolución'}</summary>
        <FormAccion action={anularDevolucion} boton="Anular" confirmar={`¿Anular ${r.doc}? Todo queda como antes: la bodega${r.reembolso > 0 ? ', la plata' : ''}${r.cambio_id ? ' y la venta de lo que se llevó' : ''}.`}><input type="hidden" name="id" value={id} /><label className="ancho">¿Por qué?<input name="motivo" required maxLength={300} /></label></FormAccion></details>}
    </section>
  </>;
}
