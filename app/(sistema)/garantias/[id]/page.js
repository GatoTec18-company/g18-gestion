import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { hoy } from '@/lib/fechas';
import { fecha, fechaHora } from '@/lib/formato';
import { ATRASADA, atiendeGarantias, ESTADOS, numeroGarantia, RESULTADOS } from '@/lib/garantias';
import { contexto } from '@/lib/sesion';
import { puedeDevolver } from '@/lib/devoluciones';
import { numeroVenta } from '@/lib/ventasProductos';
import { enlaceWhatsApp } from '@/lib/whatsapp';
import Acciones from '@/components/ui/Acciones';
import { PasoGarantia } from '@/components/formularios/FormGarantia';

const SIGUE = { recibida: 'proveedor', proveedor: 'lista', lista: 'entregada', entregada: 'entregada' };

// Una garantía: comprobante para el cliente y en qué va
export default async function Garantia({ params, searchParams }) {
  const ctx = await contexto(searchParams), { id } = await params, h = hoy();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const g = await uno(`select g.*, e.nombre empresa, e.nit, e.telefono tel_empresa, e.direccion, e.ciudad, t.nombre cliente, t.documento, t.telefono, v.numero venta_numero, v.numero_factura, v.registrado_por, v.revision, ${ATRASADA('$2')} atrasada
    from garantias g join empresas e on e.id = g.empresa_id left join terceros t on t.id = g.cliente_id left join ventas v on v.id = g.venta_id where g.id = $1`, [id, h]);
  if (!g || !atiendeGarantias(ctx).includes(g.empresa_id)) notFound();
  const pasos = await sql('select p.*, (select nombre from miembros where user_id = p.usuario_id limit 1) quien from garantia_pasos p where p.garantia_id = $1 order by p.id desc', [id]);
  const n = numeroGarantia(g.numero), en = k => ctx.empresasCon(k).includes(g.empresa_id), de = g.venta_id && (g.venta_numero ? numeroVenta(g.venta_numero) : g.numero_factura ?? 'original');
  const veVenta = g.venta_id && (en('ventas_ver_todas') || en('revision') || en('cartera') || g.registrado_por === ctx.usuario.id);
  const mensaje = { recibida: `recibimos tu ${g.producto} por garantía el ${fecha(g.fecha)}. Ya lo estamos revisando.`, proveedor: `tu ${g.producto} está en revisión con el proveedor.`,
    lista: `tu ${g.producto} ya está listo. ${RESULTADOS[g.resultado] ?? ''}. Puedes pasar a recogerlo.`, entregada: `ya te entregamos tu ${g.producto}. Gracias por tu paciencia.` }[g.estado];
  const texto = `Hola${g.cliente ? ` ${g.cliente.split(' ')[0]}` : ''}, te escribimos de *${g.empresa}*. Garantía ${n}: ${mensaje}${g.prometida && ['recibida', 'proveedor'].includes(g.estado) && g.prometida >= h ? ` Fecha estimada: ${fecha(g.prometida)}.` : ''}`;
  return <>
    <div className="no-imprimir barra-recibo"><Link href="/garantias" className="btn-sec btn-link">← Garantías</Link>
      <a className="btn btn-link btn-wa" href={enlaceWhatsApp(g.telefono, texto)} target="_blank" rel="noopener noreferrer">Avisar por WhatsApp</a><Acciones /></div>
    {ctx.sp.nueva && <p className="aviso ok no-imprimir">Garantía {n} recibida. Imprime el comprobante o mándaselo al cliente.</p>}
    <article className="recibo">
      <header><div><b className="recibo-emp">{g.empresa}</b>{g.nit && <div className="muted">NIT {g.nit}</div>}{(g.direccion || g.ciudad) && <div className="muted">{[g.direccion, g.ciudad].filter(Boolean).join(', ')}</div>}{g.tel_empresa && <div className="muted">Tel. {g.tel_empresa}</div>}</div>
        <div className="recibo-num"><span className="muted">Garantía</span><b>{n}</b><span>{fecha(g.fecha)}</span></div></header>
      <dl><dt>Cliente</dt><dd>{g.cliente ?? '—'}{g.documento ? ` · CC/NIT ${g.documento}` : ''}{g.telefono && <><br />{g.telefono}</>}</dd><dt>Producto</dt><dd>{g.producto}</dd>{g.serial && <><dt>Serial</dt><dd>{g.serial}</dd></>}
        {g.comprado_en && <><dt>Comprado</dt><dd>{fecha(g.comprado_en)}{de && ` · venta ${de}`}</dd></>}<dt>Qué le pasa</dt><dd>{g.falla}</dd>{g.entrega_con && <><dt>Se recibió con</dt><dd>{g.entrega_con}</dd></>}{g.prometida && <><dt>Fecha estimada</dt><dd>{fecha(g.prometida)}</dd></>}
        {g.resultado && <><dt>Resultado</dt><dd>{RESULTADOS[g.resultado]}</dd></>}</dl>
      <p className="muted recibo-pie">Presenta este comprobante para recoger tu producto.</p>
    </article>
    <section className="caja no-imprimir recibo-extra"><h2>En qué va <span className={`chip ${ESTADOS[g.estado][1]}`}>{ESTADOS[g.estado][0]}</span>{g.atrasada && <> <span className="chip rojo">Atrasada</span></>}</h2>
      {g.proveedor && <p className="muted">Enviada a {g.proveedor}</p>}
      <PasoGarantia key={`${g.estado}${g.movido_en}`} g={{ id: g.id, estado: g.estado, proveedor: g.proveedor, resultado: g.resultado, prometida: g.prometida }} estados={Object.entries(ESTADOS).map(([k, [t]]) => [k, t])} resultados={Object.entries(RESULTADOS)} sugerido={SIGUE[g.estado]} hoy={h} />
      {veVenta && <p><Link href={`/ventas/${g.venta_id}`}>Ver la venta {de}</Link>{g.revision === 'aprobada' && g.estado !== 'entregada' && puedeDevolver(ctx, g) && <> · <Link href={`/ventas/${g.venta_id}/devolver`}>Cambiarle el producto o devolverle la plata</Link></>}</p>}
      <h3>Historia</h3><ul className="actividad historia">{pasos.map(p => <li key={p.id}><span className="tx">{ESTADOS[p.estado][0]}{p.nota && <>: {p.nota}</>}<small>{p.quien ?? '—'} · {fechaHora(p.creado_en)}</small></span></li>)}</ul>
      <p className="muted">Esto no mueve la bodega ni la plata. Si le cambias el producto o le devuelves la plata, regístralo desde su venta.</p>
    </section>
  </>;
}
