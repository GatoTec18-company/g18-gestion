import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import LineasEntrega from '@/components/formularios/LineasEntrega';
import { crearEntrega } from '@/servidor/consignacion';

// Nueva entrega en consignación: primero el consignatario, después los productos.
export default async function NuevaEntrega({ searchParams }) {
  const ctx = await requerir(searchParams, 'consignacion');
  const ids = ctx.empresasCon('consignacion');
  const tiendas = await sql('select id, codigo, nombre, empresa_id, ciudad from consignatarios where empresa_id = any($1) and activo order by nombre', [ids]);
  const t = tiendas.find(x => x.id === ctx.sp.c) ?? (tiendas.length === 1 ? tiendas[0] : null);
  const productos = t ? await sql(`select id, codigo, descripcion, referencia, costo_ref, precio_ref, maneja_serial from productos
                                   where empresa_id = $1 and activo order by descripcion`, [t.empresa_id]) : [];
  return (
    <>
      <Encabezado titulo="Nueva entrega en consignación" sub="Queda como borrador: entra al inventario de la tienda cuando se autoriza" />
      <p><Link href="/consignacion?tab=entregas" className="btn-sec btn-link">← Entregas</Link></p>
      <section className="caja">
        <h2>Consignatario</h2>
        {tiendas.length === 0 ? <Vacio>No hay consignatarios activos. Créalo en la pestaña Consignatarios.</Vacio> : (
          <div className="filtros">{tiendas.map(x => <Link key={x.id} href={`/consignacion/entregas/nueva?c=${x.id}`} className={t?.id === x.id ? 'activo' : ''}>{x.codigo} · {x.nombre}</Link>)}</div>)}
      </section>
      {t && (
        <section className="caja">
          <h2>Entrega a {t.nombre}</h2>
          <FormAccion action={crearEntrega} boton="Guardar borrador" limpiar={false}>
            <input type="hidden" name="consignatario_id" value={t.id} />
            <label>Fecha<input type="date" name="fecha" defaultValue={hoy()} max={hoy()} required /></label>
            <label>Bodega / origen<input name="bodega" maxLength={80} placeholder="Ej. Bodega principal" /></label>
            <label>Entrega<input name="entrega_nombre" maxLength={120} placeholder="Quién entrega" /></label>
            <label>Recibe<input name="recibe_nombre" maxLength={120} placeholder="Quién recibe en la tienda" /></label>
            <LineasEntrega productos={productos} />
            <label className="ancho">Observaciones<textarea name="observaciones" rows={2} maxLength={1000} /></label>
          </FormAccion>
          <p className="muted"><b>Precio pactado</b>: lo que la tienda nos paga por cada unidad que venda (o la base de la comisión).
            <b> Precio sugerido</b>: el precio de venta que le recomendamos. Los soportes (guía, fotos) se adjuntan después de guardar.</p>
        </section>)}
    </>
  );
}
