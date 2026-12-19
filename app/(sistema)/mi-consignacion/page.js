import { contexto } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { datosConsignacion, tiendaDelUsuario } from '@/lib/consignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import UnidadesConsignacion from '@/components/formularios/UnidadesConsignacion';
import { HistorialUnidad, PagosConsignacion } from '@/components/ui/Consignacion';
import { tiendaDeshacerVenta } from '@/servidor/consignacion';

// Lo que ve la tienda en consignación: la mercancía que le dejamos, cuánto nos debe y sus pagos.
export default async function MiConsignacion({ searchParams }) {
  const ctx = await contexto(searchParams);
  const t = await tiendaDelUsuario(ctx.usuario.id);
  if (!t) return (<>
    <Encabezado titulo="Mi consignación" />
    <section className="caja"><p>Tu usuario no está ligado a ninguna tienda en consignación. Pídele al administrador que te lo habilite.</p></section>
  </>);
  const d = await datosConsignacion(t.id);
  const ver = ctx.sp.ver === 'todas' ? 'todas' : 'activas';
  const lista = ver === 'todas' ? d.items : d.items.filter(i => ['en_tienda', 'vendido', 'pago_reportado'].includes(i.estado));
  const rechazados = d.pagos.filter(p => p.estado === 'rechazado' && d.items.some(i => i.estado === 'vendido'));
  const extras = Object.fromEntries(d.items.map(i => [i.id, (
    <details key={i.id} className="mini-det">
      <summary>Ver</summary>
      <HistorialUnidad eventos={d.historial[i.id] ?? []} />
      {i.estado === 'vendido' && <FormAccion action={tiendaDeshacerVenta} boton="No se vendió: sigue en mi tienda" className="mini" limpiar={false}>
        <input type="hidden" name="id" value={i.id} /></FormAccion>}
    </details>)]));
  return (
    <>
      <Encabezado titulo="Mi consignación" sub={`${t.nombre} · mercancía que te dejamos en consignación`} />
      <section className="kpis">
        <div className="kpi"><div className="et">En tu tienda</div><div className="va">{d.totales.nEnTienda} und.</div>
          <div className="de">Nos pagas {cop(d.totales.enTienda)} cuando las vendas</div></div>
        <div className="kpi"><div className="et">Por pagar</div><div className={`va ${d.totales.porPagar > 0 ? 'neg' : ''}`}>{cop(d.totales.porPagar)}</div>
          <div className="de">{d.totales.nPorPagar} vendidas sin pagar</div></div>
        <div className="kpi"><div className="et">Pagos por verificar</div><div className="va">{cop(d.totales.porVerificar)}</div>
          <div className="de">Los estamos revisando</div></div>
        <div className="kpi"><div className="et">Ya pagado</div><div className="va">{cop(d.totales.pagado)}</div><div className="de">{d.totales.nPagado} und.</div></div>
      </section>
      {rechazados.length > 0 && <div className="aviso error" style={{ marginBottom: 12 }}>
        Hay {rechazados.length === 1 ? 'un pago rechazado' : `${rechazados.length} pagos rechazados`}: {rechazados.map(p => p.motivo_rechazo).join(' · ')}. Esas unidades volvieron a “por pagar”.</div>}
      <section className="caja">
        <h2>Tu mercancía <small>marca las que vendiste o las que nos estás pagando</small></h2>
        <div className="filtros">
          <a href="/mi-consignacion" className={ver === 'activas' ? 'activo' : ''}>Pendientes</a>
          <a href="/mi-consignacion?ver=todas" className={ver === 'todas' ? 'activo' : ''}>Todas (con pagadas y devueltas)</a>
        </div>
        {lista.length === 0 ? <Vacio>No tienes unidades pendientes.</Vacio>
          : <UnidadesConsignacion items={lista} modo="tienda" extras={extras} hoy={hoyCol()} />}
        <p className="muted"><b>Nos pagas</b> es lo que nos debes por cada unidad cuando la vendas. <b>Nuestro precio de venta</b> es el precio al que nosotros la vendemos: te sirve de guía.</p>
      </section>
      <section className="caja">
        <h2>Tus pagos</h2>
        <PagosConsignacion pagos={d.pagos} tienda />
      </section>
    </>
  );
}
