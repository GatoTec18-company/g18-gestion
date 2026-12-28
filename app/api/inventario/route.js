import { contextoAccion, SinPermiso } from '@/lib/sesion';
import { bodega } from '@/lib/inventario';
import { crearExcel } from '@/lib/excelCrear';

export const dynamic = 'force-dynamic';

// Plantilla de Excel para contar y cargar productos: trae el catálogo activo, con la cantidad vacía
export async function GET() {
  let ctx;
  try { ctx = await contextoAccion('inventario'); } catch (e) { if (e instanceof SinPermiso) return new Response(e.message, { status: 403 }); throw e; }
  const costos = ctx.puede('inventario_costos');
  const columnas = [{ t: 'Código', ancho: 20, texto: true }, { t: 'Descripción', ancho: 46 }, { t: 'Referencia', ancho: 20 }, { t: 'Maneja serial', ancho: 14 }, ...(costos ? [{ t: 'Costo', ancho: 14 }] : []),
    { t: 'Precio de venta', ancho: 16 }, { t: 'Mínimo', ancho: 10 }, { t: 'Cantidad', ancho: 10 }, { t: 'Seriales', ancho: 40, texto: true }];
  const filas = (await bodega(ctx.empresaId)).filter(p => p.activo).map(p => [p.codigo, p.descripcion, p.referencia, p.maneja_serial ? 'Sí' : 'No', ...(costos ? [p.costo_ref] : []), p.precio_ref, p.minimo, null, null]);
  return new Response(crearExcel('Inventario', columnas, filas), { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="g18_plantilla_inventario.xlsx"', 'Cache-Control': 'no-store' } });
}
