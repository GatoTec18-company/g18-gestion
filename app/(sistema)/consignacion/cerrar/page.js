import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { fecha } from '@/lib/formato';
import { fechaValida } from '@/lib/entrada';
import { numeroDoc, revisarCierre } from '@/lib/consignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import ResumenCierre from '@/components/ui/ResumenCierre';
import { cerrarPeriodo } from '@/servidor/consignacion';

// Último día del mes anterior: el corte que se usa normalmente
function finMesAnterior() {
  const [a, m] = hoy().split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, 0)).toISOString().slice(0, 10);
}

// Cerrar la relación con un consignatario hasta una fecha: revisa lo pendiente y muestra el acta antes de cerrar.
export default async function CerrarPeriodo({ searchParams }) {
  const ctx = await requerir(searchParams, 'consignacion_autorizar');
  const tiendas = await sql(`select c.*, (select max(hasta) from consig_cierres k where k.consignatario_id = c.id and k.estado = 'cerrado') ultimo
    from consignatarios c where c.empresa_id = any($1) order by c.activo desc, c.nombre`, [ctx.empresasCon('consignacion_autorizar')]);
  const c = tiendas.find(x => x.id === ctx.sp.c) ?? null;
  const hasta = fechaValida(ctx.sp.hasta) && ctx.sp.hasta <= hoy() ? ctx.sp.hasta : finMesAnterior();
  const r = c && await revisarCierre(c, hasta);
  const yaCerrado = r?.ultimo && hasta <= String(r.ultimo.hasta).slice(0, 10);
  return (
    <>
      <Encabezado titulo="Cerrar período de consignación" sub="Congela todo lo del consignatario hasta la fecha de corte. Para corregir algo después hay que reabrir el cierre." />
      <p><Link href="/consignacion?tab=cierres" className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <h2>Consignatario</h2>
        {tiendas.length === 0 ? <Vacio>No hay consignatarios.</Vacio> : (
          <div className="filtros">{tiendas.map(x => (
            <Link key={x.id} href={`/consignacion/cerrar?c=${x.id}`} className={c?.id === x.id ? 'activo' : ''}>
              {x.codigo} · {x.nombre} {x.ultimo ? `(cerrado hasta ${fecha(x.ultimo)})` : '(sin cierres)'}</Link>))}</div>)}
      </section>
      {c && (
        <section className="caja">
          <h2>{c.nombre} <small>{r.desde ? `desde el ${fecha(r.desde)}` : 'desde el principio'} hasta el {fecha(hasta)}</small></h2>
          <form className="filtros" method="get">
            <input type="hidden" name="c" value={c.id} />
            <label>Fecha de corte<input type="date" name="hasta" defaultValue={hasta} max={hoy()} /></label>
            <button className="btn-sec">Ver</button>
          </form>
          {yaCerrado ? <p className="aviso error">Ya está cerrado hasta el {fecha(r.ultimo.hasta)} ({numeroDoc('CIE', r.ultimo.numero)}). Elige una fecha posterior.</p> : <>
            {r.pendientes.length > 0 ? (
              <div className="aviso error">
                <b>No se puede cerrar: hay {r.pendientes.length} documento{r.pendientes.length === 1 ? '' : 's'} sin revisar en el período.</b>
                <ul>{r.pendientes.map(p => <li key={p.id}><Link href={p.href}>{p.doc}</Link> · {fecha(p.fecha)} · {p.que}</li>)}</ul>
              </div>
            ) : <p className="aviso ok">Todo el período está revisado.</p>}
            <div className="recibo"><ResumenCierre r={r.resumen} /></div>
            {r.pendientes.length === 0 && (
              <FormAccion action={cerrarPeriodo} boton="Cerrar el período" limpiar={false}
                confirmar={`¿Cerrar ${c.nombre} hasta el ${fecha(hasta)}? Después no se podrán crear, cambiar ni anular documentos de ese período sin reabrirlo.`}>
                <input type="hidden" name="consignatario" value={c.id} />
                <input type="hidden" name="hasta" value={hasta} />
                {r.pideSalvedad && <>
                  <p className="aviso">Quedan saldo por cobrar o ventas sin liquidar. Se puede cerrar así, pero escribe la salvedad: queda en el acta.</p>
                  <label className="ancho">Salvedad<textarea name="salvedad" required maxLength={500} rows={2} placeholder="Ej.: la tienda paga el saldo el 15 de enero" /></label>
                </>}
              </FormAccion>)}
          </>}
        </section>)}
    </>
  );
}
