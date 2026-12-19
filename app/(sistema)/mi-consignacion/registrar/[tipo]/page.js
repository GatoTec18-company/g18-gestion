import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { contexto } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { lineasLibres, tiendaDelUsuario } from '@/lib/consignacion';
import { Encabezado } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import SalidasConsignacion from '@/components/formularios/SalidasConsignacion';
import { tiendaRegistrarDevolucion, tiendaReportarVenta } from '@/servidor/consignacion';

// La tienda reporta sus ventas o nos devuelve mercancía. Al guardar la lleva al documento creado.
export default async function TiendaRegistrar({ params, searchParams }) {
  const { tipo } = await params;
  if (!['rv', 'dev'].includes(tipo)) notFound();
  const ctx = await contexto(searchParams);
  const t = await tiendaDelUsuario(ctx.usuario.id);
  if (!t) redirect('/mi-consignacion');
  const libres = (await lineasLibres(t.id)).filter(l => l.libre > 0);
  const venta = tipo === 'rv';
  return (
    <>
      <Encabezado titulo={venta ? 'Reportar ventas' : 'Devolvernos mercancía'} sub={`${t.nombre} · ${venta ? 'quedan comprometidas hasta que las aprobemos' : 'sale de tu inventario cuando la recibamos'}`} />
      <p><Link prefetch={false} href="/mi-consignacion" className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <FormAccion action={venta ? tiendaReportarVenta : tiendaRegistrarDevolucion} boton={venta ? 'Enviar reporte de ventas' : 'Registrar devolución'} limpiar={false}>
          <label>{venta ? 'Fecha de la venta' : 'Fecha'}<input type="date" name="fecha" defaultValue={hoy()} max={hoy()} required /></label>
          {!venta && <label className="ancho">Motivo<input name="motivo" required maxLength={300} placeholder="Ej. no se vendió, llegó averiado" /></label>}
          <SalidasConsignacion lineas={libres} modo={venta ? 'venta' : 'devolucion'} />
          {!venta && <label className="ancho">Foto (opcional)<input type="file" name="archivo" accept="image/*,application/pdf" /></label>}
          <label className="ancho">Observaciones<input name="observaciones" maxLength={500} /></label>
        </FormAccion>
        {venta && <p className="muted">Escribe cuántas vendiste de cada producto (o marca los seriales) y a qué precio. Nos pagas el precio pactado de cada unidad.</p>}
      </section>
    </>
  );
}
