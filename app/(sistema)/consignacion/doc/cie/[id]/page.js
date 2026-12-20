import Link from 'next/link';
import { notFound } from 'next/navigation';
import { uno } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { fecha, fechaHora } from '@/lib/formato';
import { empresasConsignacion, numeroDoc } from '@/lib/consignacion';
import Acciones from '@/components/ui/Acciones';
import FormAccion from '@/components/formularios/FormAccion';
import ResumenCierre from '@/components/ui/ResumenCierre';
import { reabrirCierre } from '@/servidor/consignacion';

const nombre = async uid => (uid ? (await uno('select nombre from miembros where user_id = $1 limit 1', [uid]))?.nombre : null);

// Acta de cierre de un período de consignación (la ven la empresa y la tienda).
export default async function ActaCierre({ params, searchParams }) {
  const ctx = await contexto(searchParams);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const k = await uno(`select k.*, c.nombre consignatario, c.codigo cod, c.ciudad, c.usuario_id tienda, tr.documento nit_c, tr.direccion dir_c,
      em.nombre empresa, em.nit, em.direccion, em.ciudad ciudad_e
    from consig_cierres k join consignatarios c on c.id = k.consignatario_id left join terceros tr on tr.id = c.tercero_id
    join empresas em on em.id = k.empresa_id where k.id = $1`, [id]);
  const deLaEmpresa = k && empresasConsignacion(ctx).includes(k.empresa_id);
  if (!k || !(deLaEmpresa || k.tienda === ctx.usuario.id)) notFound();
  const [creo, reabrio, posterior] = await Promise.all([nombre(k.creado_por), nombre(k.reabierto_por),
    uno(`select 1 from consig_cierres where consignatario_id = $1 and estado = 'cerrado' and hasta > $2`, [k.consignatario_id, k.hasta])]);
  const doc = numeroDoc('CIE', k.numero);
  const autoriza = ctx.empresasCon('consignacion_autorizar').includes(k.empresa_id);
  return (
    <>
      <div className="no-imprimir" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <Link href={deLaEmpresa ? '/consignacion?tab=cierres' : '/mi-consignacion'} className="btn-sec btn-link">← Volver</Link>
        <span className={`chip ${k.estado === 'cerrado' ? 'verde' : 'gris'}`}>{k.estado === 'cerrado' ? 'Cerrado' : 'Reabierto'}</span>
        <Link href={`/consignacion/cuenta/${k.consignatario_id}`} className="btn-sec btn-link">Estado de cuenta</Link>
        <Acciones />
      </div>
      {ctx.sp.nuevo && k.estado === 'cerrado' && <p className="aviso ok no-imprimir">Período cerrado hasta el {fecha(k.hasta)} ({doc}). Imprime el acta para que la firmen las dos partes.</p>}
      <article className="recibo documento">
        <header>
          <div><b className="recibo-emp">{k.empresa}</b>{k.nit && <div className="muted">NIT {k.nit}</div>}
            {(k.direccion || k.ciudad_e) && <div className="muted">{[k.direccion, k.ciudad_e].filter(Boolean).join(', ')}</div>}</div>
          <div className="recibo-num"><span className="muted">Acta de cierre de consignación</span><b>N° {doc}</b><span>Fecha: {fecha(new Date(k.creado_en).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }))}</span></div>
        </header>
        {k.estado === 'reabierto' && <p className="marca-doc">REABIERTO · {k.motivo_reapertura}</p>}
        <dl>
          <dt>Consignatario</dt><dd>{k.consignatario} ({k.cod}){k.nit_c ? ` · NIT ${k.nit_c}` : ''}</dd>
          {(k.dir_c || k.ciudad) && <><dt>Dirección</dt><dd>{[k.dir_c, k.ciudad].filter(Boolean).join(', ')}</dd></>}
          <dt>Período</dt><dd>{k.desde ? `del ${fecha(k.desde)}` : 'desde el inicio de la relación'} al {fecha(k.hasta)}</dd>
        </dl>
        <ResumenCierre r={k.resumen} />
        {k.salvedad && <p><b>Salvedad:</b> {k.salvedad}</p>}
        <p className="muted">Las partes declaran conformes las cifras de este período. Lo que queda en la tienda y el saldo por cobrar pasan al período siguiente.</p>
        <div className="firmas">
          <div><span>Cerró</span><b>{creo ?? ''}</b><small>{k.empresa}</small></div>
          <div><span>Acepta</span><b /><small>{k.consignatario}</small></div>
        </div>
      </article>
      <div className="dos no-imprimir" style={{ marginTop: 16 }}>
        <section className="caja"><h2>Historia</h2><ul className="historia">
          <li><b>Cerrado</b> · {fechaHora(k.creado_en)}{creo ? ` · ${creo}` : ''}</li>
          {k.reabierto_en && <li><b>Reabierto</b> · {fechaHora(k.reabierto_en)}{reabrio ? ` · ${reabrio}` : ''}<div className="muted">Motivo: {k.motivo_reapertura}</div></li>}
        </ul></section>
        {autoriza && k.estado === 'cerrado' && <section className="caja"><h2>Acciones</h2>
          {posterior ? <p className="muted">Hay un cierre posterior: para reabrir este, reabre primero el más reciente.</p> : (
            <FormAccion action={reabrirCierre} boton="Reabrir período" limpiar={false} confirmar={`¿Reabrir ${doc}? Los documentos hasta el ${fecha(k.hasta)} se podrán cambiar otra vez.`}>
              <input type="hidden" name="id" value={k.id} />
              <label className="ancho">Motivo<input name="motivo" required maxLength={300} /></label>
            </FormAccion>)}
        </section>}
      </div>
    </>
  );
}
