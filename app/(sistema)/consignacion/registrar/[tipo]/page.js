import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { lineasLibres } from '@/lib/consignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import SalidasConsignacion from '@/components/formularios/SalidasConsignacion';
import { crearConciliacion, registrarDevolucion, registrarVenta } from '@/servidor/consignacion';

const TIPOS = {
  rv: { titulo: 'Registrar venta de un consignatario', sub: 'Cuando la tienda nos reporta por fuera de la app', accion: registrarVenta, modo: 'venta', boton: 'Guardar reporte de venta', tab: 'ventas' },
  dev: { titulo: 'Registrar devolución', sub: 'Mercancía que la tienda nos devuelve', accion: registrarDevolucion, modo: 'devolucion', boton: 'Guardar devolución', tab: 'devoluciones' },
  aj: { titulo: 'Conciliación de inventario', sub: 'Conteo físico en la tienda contra lo que dice el sistema', accion: crearConciliacion, modo: 'conteo', boton: 'Guardar conteo', tab: 'conciliaciones' },
};

export default async function Registrar({ params, searchParams }) {
  const { tipo } = await params;
  const t = TIPOS[tipo];
  if (!t) notFound();
  const ctx = await requerir(searchParams, 'consignacion');
  const tiendas = await sql('select id, codigo, nombre, empresa_id from consignatarios where empresa_id = any($1) and activo order by nombre', [ctx.empresasCon('consignacion')]);
  const c = tiendas.find(x => x.id === ctx.sp.c) ?? (tiendas.length === 1 ? tiendas[0] : null);
  const lineas = c ? await lineasLibres(c.id) : [];
  const autoriza = c && ctx.empresasCon('consignacion_autorizar').includes(c.empresa_id);
  return (
    <>
      <Encabezado titulo={t.titulo} sub={t.sub} />
      <p><Link href={`/consignacion?tab=${t.tab}`} className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <h2>Consignatario</h2>
        {tiendas.length === 0 ? <Vacio>No hay consignatarios activos.</Vacio> : (
          <div className="filtros">{tiendas.map(x => <Link key={x.id} href={`/consignacion/registrar/${tipo}?c=${x.id}`} className={c?.id === x.id ? 'activo' : ''}>{x.codigo} · {x.nombre}</Link>)}</div>)}
      </section>
      {c && (
        <section className="caja">
          <h2>{c.nombre}</h2>
          <FormAccion action={t.accion} boton={t.boton} limpiar={false}>
            <input type="hidden" name="consignatario_id" value={c.id} />
            <label>Fecha<input type="date" name="fecha" defaultValue={hoy()} max={hoy()} required /></label>
            {tipo === 'dev' && <label className="ancho">Motivo de la devolución<input name="motivo" required maxLength={300} placeholder="Ej. no se vendió, cambio de referencia" /></label>}
            {tipo === 'aj' && <label>Contó<input name="contado_por" maxLength={120} placeholder="Quién hizo el conteo" /></label>}
            <SalidasConsignacion lineas={lineas} modo={t.modo} />
            <label className="ancho">Observaciones<input name="observaciones" maxLength={500} /></label>
            {tipo === 'rv' && autoriza && <label className="mini"><input type="checkbox" name="aprobar" style={{ width: 'auto' }} /> Aprobar de una vez</label>}
            {tipo === 'dev' && <label className="mini"><input type="checkbox" name="recibida" style={{ width: 'auto' }} /> Ya la recibimos (sale del inventario de la tienda de una vez)</label>}
          </FormAccion>
          {tipo === 'aj' && <p className="muted">“Según sistema” es lo que la tienda debería tener: lo entregado menos lo vendido, devuelto y lo que tiene reportado sin aprobar.
            Las diferencias quedan pendientes hasta que alguien con permiso de autorizar las apruebe. Un faltante que se cobra se vuelve un reporte de venta a precio pactado.</p>}
        </section>)}
    </>
  );
}
