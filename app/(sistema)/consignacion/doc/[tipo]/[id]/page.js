import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { contexto } from '@/lib/sesion';
import { cop, fecha, fechaHora } from '@/lib/formato';
import { documento, empresasConsignacion, esEmpleadoDelDoc, ESTADO_FISICO, ESTADOS_DOC, puedeVerDoc } from '@/lib/consignacion';
import Acciones from '@/components/ui/Acciones';
import Comprobantes from '@/components/ui/Comprobantes';
import FormAccion from '@/components/formularios/FormAccion';
import { anularConciliacion, anularDevolucion, anularVenta, aprobarVenta, autorizarConciliacion, empleadoRetirarVenta, rechazarVenta, recibirDevolucion, tiendaRetirarVenta } from '@/servidor/consignacion';

const uuid = v => /^[0-9a-f-]{36}$/i.test(v ?? '');
const PESTANA = { rv: 'ventas', dev: 'devoluciones', aj: 'conciliaciones' };
const ORIGEN = { tienda: 'reportado por la tienda', empresa: 'registrado por nosotros', conciliacion: 'faltantes cobrados en una conciliación' };

// Reporte de venta, devolución o conciliación: el documento imprimible y, para la empresa, lo que se puede hacer con él.
export default async function Documento({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { tipo, id } = await params;
  if (!uuid(id)) notFound();
  const d = await documento(tipo, id);
  if (!d || !puedeVerDoc(ctx, d)) notFound();
  const deLaEmpresa = empresasConsignacion(ctx).includes(d.empresa_id);
  const opera = ctx.empresasCon('consignacion').includes(d.empresa_id);
  const autoriza = ctx.empresasCon('consignacion_autorizar').includes(d.empresa_id);
  const esEmpleado = !deLaEmpresa && d.tienda_usuario !== ctx.usuario.id && esEmpleadoDelDoc(ctx, d);   // empleado de la tienda: solo sus reportes y devoluciones
  const esTienda = !deLaEmpresa;
  const [estado, tono] = ESTADOS_DOC[tipo][d.estado];
  const N = d.nombres;
  // El aviso de "guardado" solo mientras nadie más ha tocado el documento (o se tocó en el mismo envío)
  const creado = new Date(d.reportado_en ?? d.registrado_en ?? d.creado_en);
  const tocado = [d.revisado_en, d.recibido_en, d.autorizado_en, d.anulado_en].filter(Boolean).map(x => new Date(x));
  const recienCreado = tocado.every(x => x - creado < 5000);

  const totalVenta = l => l.cantidad * l.precio_venta - l.descuento + l.impuesto;
  const sum = f => d.lineas.reduce((s, l) => s + f(l), 0);
  const und = sum(l => l.cantidad ?? 0);

  const historia = {
    rv: [[`Reportado (${ORIGEN[d.origen]})`, d.reportado_en, N.reportado_por], d.revisado_en && [d.estado === 'rechazado' ? 'Rechazado' : 'Aprobado (salió del inventario de la tienda)', d.revisado_en, N.revisado_por, d.motivo_rechazo && `Motivo: ${d.motivo_rechazo}`]],
    dev: [['Registrada', d.registrado_en, N.registrado_por], d.recibido_en && ['Recibida (salió del inventario de la tienda)', d.recibido_en, N.recibido_por, d.recepcion_nota]],
    aj: [['Conteo registrado', d.creado_en, N.creado_por, d.contado_por && `Contó: ${d.contado_por}`], d.autorizado_en && ['Autorizada (diferencias ajustadas)', d.autorizado_en, N.autorizado_por]],
  }[tipo].concat([d.anulado_en && ['Anulado', d.anulado_en, N.anulado_por, `Motivo: ${d.motivo_anulacion}`]]).filter(Boolean);

  const id1 = <input type="hidden" name="id" value={d.id} />;
  const motivo = (label = 'Motivo') => <label className="ancho">{label}<input name="motivo" required maxLength={300} /></label>;
  const acciones = [];
  if (tipo === 'rv') {
    if (d.estado === 'reportado' && autoriza) {
      acciones.push(<FormAccion key="ap" action={aprobarVenta} boton="✓ Aprobar venta" limpiar={false} confirmar={`¿Aprobar ${d.doc}? ${und} und. salen del inventario de la tienda.`}>{id1}</FormAccion>);
      acciones.push(<FormAccion key="re" action={rechazarVenta} boton="Rechazar" limpiar={false}>{id1}{motivo('Motivo del rechazo')}</FormAccion>);
    }
    if (d.estado === 'aprobado' && autoriza) acciones.push(<FormAccion key="an" action={anularVenta} boton="Anular venta" limpiar={false} confirmar={`¿Anular ${d.doc}? Las unidades vuelven al inventario de la tienda.`}>{id1}{motivo()}</FormAccion>);
    if (d.estado === 'reportado' && esTienda) acciones.push(<FormAccion key="rt" action={esEmpleado ? empleadoRetirarVenta : tiendaRetirarVenta} boton="Retirar este reporte" limpiar={false} confirmar="¿Retirar el reporte? Las unidades vuelven a quedar libres.">{id1}</FormAccion>);
  }
  if (tipo === 'dev') {
    if (d.estado === 'registrada' && opera) acciones.push(<FormAccion key="rc" action={recibirDevolucion} boton="✓ La recibimos" limpiar={false} confirmar={`¿Recibieron ${und} und.? Salen del inventario de la tienda y lo que está en buen estado vuelve a la bodega.`}>{id1}
      <label className="ancho">Novedades al recibir (opcional)<input name="recepcion_nota" maxLength={300} /></label></FormAccion>);
    if ((d.estado === 'registrada' && (opera || autoriza || esTienda)) || (d.estado === 'recibida' && autoriza))
      acciones.push(<FormAccion key="an" action={anularDevolucion} boton="Anular devolución" limpiar={false}>{id1}{motivo()}</FormAccion>);
  }
  if (tipo === 'aj') {
    if (d.estado === 'abierta' && autoriza) acciones.push(<FormAccion key="au" action={autorizarConciliacion} boton="✓ Autorizar ajustes" limpiar={false} confirmar={`¿Autorizar ${d.doc}? Las diferencias se ajustan en el kardex.`}>{id1}</FormAccion>);
    if ((d.estado === 'abierta' && opera) || (d.estado === 'autorizada' && autoriza)) acciones.push(<FormAccion key="an" action={anularConciliacion} boton="Anular conciliación" limpiar={false}>{id1}{motivo()}</FormAccion>);
  }

  return (
    <>
      <div className="no-imprimir" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <Link href={deLaEmpresa ? `/consignacion?tab=${PESTANA[tipo]}` : esEmpleado ? '/mi-tienda' : '/mi-consignacion'} className="btn-sec btn-link">← Volver</Link>
        <span className={`chip ${tono}`}>{estado}</span>
        <Acciones />
      </div>
      {ctx.sp.nuevo && recienCreado && <p className="aviso ok no-imprimir">{{ rv: d.origen === 'tienda' ? `Reporte ${d.doc} enviado: queda por aprobar y las unidades quedan comprometidas.` : `Reporte ${d.doc} guardado.`,
        dev: d.estado === 'recibida' ? `Devolución ${d.doc} registrada y recibida.` : `Devolución ${d.doc} registrada: sale del inventario de la tienda cuando la recibamos.`,
        aj: `Conteo ${d.doc} guardado.` }[tipo]}</p>}
      {d.estado === 'rechazado' && <p className="aviso error">Rechazado: {d.motivo_rechazo}</p>}
      {tipo === 'rv' && !esEmpleado && [...new Set(d.lineas.map(l => l.liquidacion_id).filter(Boolean))].map(l => (
        <p key={l} className="aviso no-imprimir">Esta venta ya está liquidada: <Link href={`/consignacion/doc/liq/${l}`}>ver la liquidación</Link>.</p>))}
      {d.ventaCobro && <p className="aviso">Los faltantes que se cobran quedaron en el reporte de venta <Link href={`/consignacion/doc/rv/${d.ventaCobro.id}`}>{d.ventaCobro.doc}</Link>.</p>}

      <article className="recibo documento">
        <header>
          <div><b className="recibo-emp">{d.empresa}</b>{d.nit && <div className="muted">NIT {d.nit}</div>}
            {(d.direccion || d.ciudad_empresa) && <div className="muted">{[d.direccion, d.ciudad_empresa].filter(Boolean).join(', ')}</div>}</div>
          <div className="recibo-num"><span className="muted">{d.titulo}</span><b>N° {d.doc}</b><span>Fecha: {fecha(d.fecha)}</span></div>
        </header>
        {['anulado', 'anulada', 'rechazado'].includes(d.estado) && <p className="marca-doc">{d.estado.toUpperCase()} · {d.motivo_anulacion ?? d.motivo_rechazo}</p>}
        <dl>
          <dt>Consignatario</dt><dd>{d.consignatario} ({d.cod_consignatario}){d.nit_consignatario ? ` · NIT ${d.nit_consignatario}` : ''}</dd>
          {(d.dir_consignatario || d.ciudad) && <><dt>Dirección</dt><dd>{[d.dir_consignatario, d.ciudad].filter(Boolean).join(', ')}</dd></>}
          {tipo === 'dev' && <><dt>Motivo</dt><dd>{d.motivo}</dd></>}
          {tipo === 'aj' && d.contado_por && <><dt>Contó</dt><dd>{d.contado_por}</dd></>}
        </dl>

        {tipo === 'rv' && <table>
          <thead><tr><th>Producto</th><th className="n">Cant.</th><th className="n">Precio venta</th><th className="n">Desc.</th><th className="n">Imp.</th><th className="n">Total venta</th><th className="n">Precio pactado</th><th className="n">{esEmpleado ? 'Costo' : 'Nos debe'}</th></tr></thead>
          <tbody>{d.lineas.map(l => (
            <tr key={l.id}><td>{l.codigo} · {l.descripcion} <span className="muted">({l.entrega})</span>{l.seriales && <div className="muted">Seriales: {l.seriales.join(', ')}</div>}</td>
              <td className="n">{l.cantidad}</td><td className="n">{cop(l.precio_venta)}</td><td className="n">{l.descuento ? cop(l.descuento) : '—'}</td><td className="n">{l.impuesto ? cop(l.impuesto) : '—'}</td>
              <td className="n">{cop(totalVenta(l))}</td><td className="n">{cop(l.precio_pactado)}</td><td className="n">{cop(l.cantidad * l.precio_pactado)}</td></tr>))}</tbody>
          <tfoot><tr><td>Total</td><td className="n">{und}</td><td /><td className="n">{cop(sum(l => l.descuento))}</td><td className="n">{cop(sum(l => l.impuesto))}</td>
            <td className="n">{cop(sum(totalVenta))}</td><td /><td className="n">{cop(sum(l => l.cantidad * l.precio_pactado))}</td></tr></tfoot>
        </table>}

        {tipo === 'dev' && <table>
          <thead><tr><th>Producto</th><th className="n">Cant.</th><th>Estado físico</th><th>Nota</th></tr></thead>
          <tbody>{d.lineas.map(l => (
            <tr key={l.id}><td>{l.codigo} · {l.descripcion} <span className="muted">({l.entrega})</span>{l.seriales && <div className="muted">Seriales: {l.seriales.join(', ')}</div>}</td>
              <td className="n">{l.cantidad}</td><td>{ESTADO_FISICO[l.estado_fisico]}</td><td>{l.nota ?? ''}</td></tr>))}</tbody>
          <tfoot><tr><td>Total</td><td className="n">{und}</td><td /><td /></tr></tfoot>
        </table>}

        {tipo === 'aj' && <table>
          <thead><tr><th>Producto</th><th className="n">Sistema</th><th className="n">Contado</th><th className="n">Diferencia</th><th>Tratamiento</th><th>Nota</th></tr></thead>
          <tbody>{d.lineas.map(l => (
            <tr key={l.id}><td>{l.codigo} · {l.descripcion} <span className="muted">({l.entrega})</span>{l.seriales && <div className="muted">Faltan: {l.seriales.join(', ')}</div>}</td>
              <td className="n">{l.esperado}</td><td className="n">{l.fisico}</td><td className={`n ${l.diferencia < 0 ? 'neg' : l.diferencia > 0 ? 'pos' : ''}`}>{l.diferencia > 0 ? '+' : ''}{l.diferencia}</td>
              <td>{l.diferencia === 0 ? 'Cuadra' : l.diferencia > 0 ? 'Sobrante: se ajusta' : l.tratamiento === 'cobro' ? 'Faltante: se cobra' : 'Faltante: se asume'}</td><td>{l.nota ?? ''}</td></tr>))}</tbody>
        </table>}

        {d.observaciones && <p><b>Observaciones:</b> {d.observaciones}</p>}
        <div className="firmas">
          <div><span>{{ rv: 'Reporta', dev: 'Devuelve', aj: 'Contó' }[tipo]}</span><b>{tipo === 'aj' ? d.contado_por ?? '' : ''}</b><small>{tipo === 'aj' ? d.empresa : d.consignatario}</small></div>
          <div><span>{{ rv: 'Revisó', dev: 'Recibe', aj: 'Autorizó' }[tipo]}</span><b>{(tipo === 'rv' ? N.revisado_por : tipo === 'dev' ? N.recibido_por : N.autorizado_por) ?? ''}</b><small>{tipo === 'aj' ? `${d.consignatario} / ${d.empresa}` : d.empresa}</small></div>
        </div>
      </article>

      <div className="dos no-imprimir" style={{ marginTop: 16 }}>
        <section className="caja">
          <h2>Historia</h2>
          <ul className="historia">{historia.map(([t, cuando, quien, nota]) => (
            <li key={t}><b>{t}</b> · {fechaHora(cuando)}{quien ? ` · ${quien}` : ''}{nota && <div className="muted">{nota}</div>}</li>))}</ul>
        </section>
        {acciones.length > 0 && <section className="caja"><h2>Acciones</h2>{acciones}</section>}
      </div>
      {tipo === 'dev' && (
        <section className="caja no-imprimir">
          <h2>Fotos de la mercancía devuelta</h2>
          {deLaEmpresa ? <Comprobantes destino="consig_devolucion" id={d.id} lista={d.adjuntos} puedeQuitar={opera} />
            : d.adjuntos.length ? d.adjuntos.map(a => <div key={a.id}><a href={`/api/comprobante/${a.id}`} target="_blank" rel="noreferrer"><Icono n="clip" /> {a.nombre}</a></div>) : <p className="muted">Sin fotos.</p>}
        </section>)}
    </>
  );
}
