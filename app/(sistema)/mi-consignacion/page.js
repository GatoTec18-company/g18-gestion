import Link from 'next/link';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop, fecha, num } from '@/lib/formato';
import { ESTADOS_ENTREGA, inventarioPorLinea, numeroDoc, tiendaDelUsuario } from '@/lib/consignacion';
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
  const [lineas, entregas] = await Promise.all([
    inventarioPorLinea(t.id),
    sql(`select e.id, e.numero, e.fecha, e.estado, e.recepcion_nota,
           (select sum(cantidad)::int from consig_entrega_lineas l where l.entrega_id = e.id) unidades,
           (select sum(cantidad * precio_pactado) from consig_entrega_lineas l where l.entrega_id = e.id) total
         from consig_entregas e where e.consignatario_id = $1 and e.estado <> 'borrador' order by e.fecha desc, e.numero desc`, [t.id]),
  ]);
  const disponibles = lineas.filter(l => l.disponible > 0);
  const und = disponibles.reduce((s, l) => s + l.disponible, 0);
  const valor = disponibles.reduce((s, l) => s + l.disponible * l.precio_pactado, 0);
  const porRecibir = entregas.filter(e => e.estado === 'autorizada');

  return (
    <>
      <Encabezado titulo="Mi consignación" sub={`${t.nombre} · mercancía que te dejamos en consignación`} />
      <section className="kpis">
        <div className="kpi"><div className="et">En tu tienda</div><div className="va">{num(und)} und.</div><div className="de">{disponibles.length} {disponibles.length === 1 ? 'línea' : 'líneas'} de producto</div></div>
        <div className="kpi"><div className="et">Valor pactado</div><div className="va">{cop(valor)}</div><div className="de">Lo que nos pagas si vendes todo</div></div>
        <div className="kpi"><div className="et">Por confirmar</div><div className={`va ${porRecibir.length ? 'neg' : ''}`}>{porRecibir.length}</div>
          <div className="de">{porRecibir.length === 1 ? 'entrega por recibir' : 'entregas por recibir'}</div></div>
      </section>

      {porRecibir.length > 0 && (
        <section className="caja">
          <h2>Confirma lo que recibiste <small>revisa que llegó todo antes de confirmar</small></h2>
          {porRecibir.map(e => (
            <div key={e.id} className="tarjeta-venta" style={{ marginBottom: 10 }}>
              <div className="tv-cab"><div><b>{numeroDoc('ENT', e.numero)}</b> · {fecha(e.fecha)} · {e.unidades} und. · {cop(e.total)} pactado
                <div><Link href={`/consignacion/entregas/${e.id}/imprimir`}>Ver el detalle de la entrega</Link></div></div></div>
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
          <div className="tabla-cont"><table>
            <thead><tr><th>Producto</th><th>Entrega</th><th className="n">Disponible</th><th className="n">Nos pagas por unidad</th><th className="n">Precio sugerido</th><th>Seriales</th></tr></thead>
            <tbody>{disponibles.map(l => (
              <tr key={l.id}><td>{l.codigo} · {l.descripcion}</td><td>{numeroDoc('ENT', l.numero)}</td><td className="n"><b>{l.disponible}</b></td>
                <td className="n">{cop(l.precio_pactado)}</td><td className="n">{cop(l.precio_sugerido)}</td><td className="muted">{l.seriales?.join(', ') ?? ''}</td></tr>))}</tbody>
          </table></div>)}
        <p className="muted"><b>Nos pagas por unidad</b> es el precio pactado de cada unidad que vendas. <b>Precio sugerido</b> es el precio de venta que te recomendamos.</p>
      </section>

      <section className="caja">
        <h2>Tus entregas</h2>
        {entregas.length === 0 ? <Vacio>Todavía no hay entregas.</Vacio> : (
          <div className="tabla-cont"><table>
            <thead><tr><th>N°</th><th>Fecha</th><th className="n">Unidades</th><th className="n">Total pactado</th><th>Estado</th><th>Documentos</th></tr></thead>
            <tbody>{entregas.map(e => (
              <tr key={e.id}><td>{numeroDoc('ENT', e.numero)}</td><td>{fecha(e.fecha)}</td><td className="n">{e.unidades}</td><td className="n">{cop(e.total)}</td>
                <td><span className={`chip ${ESTADOS_ENTREGA[e.estado][1]}`}>{ESTADOS_ENTREGA[e.estado][0]}</span></td>
                <td><Link href={`/consignacion/entregas/${e.id}/imprimir`}>Comprobante</Link>
                  {e.estado === 'recibida' && <> · <Link href={`/consignacion/entregas/${e.id}/imprimir?doc=acta`}>Acta</Link></>}</td></tr>))}</tbody>
          </table></div>)}
      </section>
    </>
  );
}
