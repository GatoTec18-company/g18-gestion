import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, fechaHora } from '@/lib/formato';
import { empresasConsignacion, ESTADOS_RC, MEDIOS_RC, numeroDoc } from '@/lib/consignacion';
import Acciones from '@/components/ui/Acciones';
import Comprobantes from '@/components/ui/Comprobantes';
import FormAccion from '@/components/formularios/FormAccion';
import { anularRecaudo, rechazarRecaudo, verificarRecaudo } from '@/servidor/consignacion';

const nombre = async uid => (uid ? (await uno('select nombre from miembros where user_id = $1 limit 1', [uid]))?.nombre : null);

// Recibo de un pago de la tienda: cómo pagó, a qué liquidaciones se aplicó y su verificación.
export default async function Recaudo({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await uno(`select r.*, c.nombre consignatario, c.codigo cod, c.usuario_id tienda, tr.documento nit_c, em.nombre empresa, em.nit,
      m.cuenta_id, cu.nombre cuenta
    from v_consig_recaudos r join consignatarios c on c.id = r.consignatario_id left join terceros tr on tr.id = c.tercero_id
    join empresas em on em.id = r.empresa_id left join movimientos m on m.id = r.movimiento_id left join cuentas cu on cu.id = m.cuenta_id where r.id = $1`, [id]);
  const deLaEmpresa = r && empresasConsignacion(ctx).includes(r.empresa_id);
  if (!r || !(deLaEmpresa || r.tienda === ctx.usuario.id)) notFound();
  const autoriza = ctx.empresasCon('consignacion_autorizar').includes(r.empresa_id);
  const opera = ctx.empresasCon('consignacion').includes(r.empresa_id);
  const libro = ctx.empresasCon('libro').includes(r.empresa_id);
  const [aplicado, adjuntos, cuentas, reporto, verifico, anulo] = await Promise.all([
    sql(`select a.monto, l.id, l.numero, l.fecha from consig_aplicaciones a join consig_liquidaciones l on l.id = a.liquidacion_id where a.recaudo_id = $1 order by l.fecha`, [r.id]),
    sql('select id, nombre, tipo, tamano, subido_por, creado_en from comprobantes where consig_recaudo_id = $1 order by creado_en', [r.id]),
    autoriza && libro && r.estado === 'reportado' ? sql('select id, nombre from cuentas where empresa_id = $1 and activa order by nombre', [r.empresa_id]) : [],
    nombre(r.reportado_por), nombre(r.verificado_por), nombre(r.anulado_por),
  ]);
  const doc = numeroDoc('RC', r.numero);
  const [est, tono] = ESTADOS_RC[r.estado];
  const id1 = <input type="hidden" name="id" value={r.id} />;
  return (
    <>
      <div className="no-imprimir" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <Link href={deLaEmpresa ? '/consignacion?tab=recaudos' : '/mi-consignacion'} className="btn-sec btn-link">← Volver</Link>
        <span className={`chip ${tono}`}>{est}</span>
        <Link href={`/consignacion/cuenta/${r.consignatario_id}`} className="btn-sec btn-link">Estado de cuenta</Link>
        <Acciones />
      </div>
      {ctx.sp.nuevo && (r.estado === 'reportado' || (r.verificado_en && r.verificado_en - r.reportado_en < 5000)) &&
        <p className="aviso ok no-imprimir">{r.estado === 'reportado' ? `Pago ${doc} reportado: queda por verificar.` : `Pago ${doc} registrado y verificado.`}</p>}
      {r.estado === 'rechazado' && <p className="aviso error">Rechazado: {r.motivo_rechazo}</p>}
      <article className="recibo documento">
        <header>
          <div><b className="recibo-emp">{r.empresa}</b>{r.nit && <div className="muted">NIT {r.nit}</div>}</div>
          <div className="recibo-num"><span className="muted">Recibo de pago · consignación</span><b>N° {doc}</b><span>Fecha: {fecha(r.fecha)}</span></div>
        </header>
        {['anulado', 'rechazado'].includes(r.estado) && <p className="marca-doc">{r.estado.toUpperCase()} · {r.motivo_anulacion ?? r.motivo_rechazo}</p>}
        <dl>
          <dt>Recibimos de</dt><dd>{r.consignatario} ({r.cod}){r.nit_c ? ` · NIT ${r.nit_c}` : ''}</dd>
          <dt>Valor</dt><dd><b>{cop(r.monto)}</b></dd>
          <dt>Medio</dt><dd>{MEDIOS_RC[r.medio]}{r.referencia ? ` · ${r.referencia}` : ''}</dd>
          {r.nota && <><dt>Nota</dt><dd>{r.nota}</dd></>}
          {r.cuenta && <><dt>Entró a</dt><dd>{r.cuenta} (Libro diario)</dd></>}
        </dl>
        {aplicado.length > 0 && <table>
          <thead><tr><th>Aplicado a</th><th>Fecha</th><th className="n">Valor</th></tr></thead>
          <tbody>{aplicado.map(a => <tr key={a.id}><td><Link href={`/consignacion/doc/liq/${a.id}`}>{numeroDoc('LIQ', a.numero)}</Link></td><td>{fecha(a.fecha)}</td><td className="n">{cop(a.monto)}</td></tr>)}</tbody>
        </table>}
        {r.estado === 'verificado' && r.sin_aplicar > 0 && <p><b>Saldo a favor de la tienda:</b> {cop(r.sin_aplicar)} (se aplica a la próxima liquidación).</p>}
        <div className="firmas">
          <div><span>Paga</span><b /><small>{r.consignatario}</small></div>
          <div><span>Verificó</span><b>{verifico ?? ''}</b><small>{r.empresa}</small></div>
        </div>
      </article>
      <div className="dos no-imprimir" style={{ marginTop: 16 }}>
        <section className="caja"><h2>Historia</h2><ul className="historia">
          <li><b>Reportado ({r.origen === 'tienda' ? 'por la tienda' : 'por nosotros'})</b> · {fechaHora(r.reportado_en)}{reporto ? ` · ${reporto}` : ''}</li>
          {r.verificado_en && <li><b>{r.estado === 'rechazado' ? 'Rechazado' : 'Verificado'}</b> · {fechaHora(r.verificado_en)}{verifico ? ` · ${verifico}` : ''}</li>}
          {r.anulado_en && <li><b>Anulado</b> · {fechaHora(r.anulado_en)}{anulo ? ` · ${anulo}` : ''}<div className="muted">Motivo: {r.motivo_anulacion}</div></li>}
        </ul></section>
        <section className="caja"><h2>Acciones</h2>
          {r.estado === 'reportado' && autoriza && <>
            <FormAccion action={verificarRecaudo} boton="✓ Verificar pago" limpiar={false} confirmar={`¿Confirmas que llegaron ${cop(r.monto)}?`}>{id1}
              <label className="ancho">¿Registrar la entrada en el Libro diario?
                <select name="destino" defaultValue="">
                  <option value="">No, solo verificar</option>
                  {cuentas.map(c => <option key={c.id} value={`cuenta:${c.id}`}>Sí, entró a {c.nombre}</option>)}
                </select></label>
            </FormAccion>
            {!libro && <p className="muted">Para registrar la entrada en el Libro diario necesitas ese permiso.</p>}
            <FormAccion action={rechazarRecaudo} boton="Rechazar" limpiar={false}>{id1}<label className="ancho">Motivo del rechazo<input name="motivo" required maxLength={300} /></label></FormAccion>
          </>}
          {r.estado === 'reportado' && !deLaEmpresa && <FormAccion action={anularRecaudo} boton="Retirar este pago" limpiar={false} confirmar="¿Retirar el reporte de pago?">{id1}<input type="hidden" name="retirar" value="1" /></FormAccion>}
          {((r.estado === 'reportado' && opera && !autoriza) || (r.estado === 'verificado' && autoriza)) &&
            <FormAccion action={anularRecaudo} boton="Anular pago" limpiar={false} confirmar={r.movimiento_id ? '¿Anular el pago? También se borra su entrada del Libro diario.' : '¿Anular el pago?'}>{id1}<label className="ancho">Motivo<input name="motivo" required maxLength={300} /></label></FormAccion>}
          {!['reportado', 'verificado'].includes(r.estado) && <p className="muted">Sin acciones.</p>}
        </section>
      </div>
      <section className="caja no-imprimir">
        <h2>Comprobante del pago</h2>
        {deLaEmpresa ? <Comprobantes destino="consig_recaudo" id={r.id} lista={adjuntos} puedeQuitar={opera && r.estado === 'reportado'} />
          : adjuntos.length ? adjuntos.map(a => <div key={a.id}><a href={`/api/comprobante/${a.id}`} target="_blank" rel="noreferrer"><Icono n="clip" /> {a.nombre}</a></div>) : <p className="muted">Sin comprobante.</p>}
      </section>
    </>
  );
}
