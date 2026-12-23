import Link from 'next/link';
import { redirect } from 'next/navigation';
import { contexto } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { lineasLibres, tiendaDelEmpleado } from '@/lib/consignacion';
import { Encabezado } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import SalidasConsignacion from '@/components/formularios/SalidasConsignacion';
import { empleadoReportarVenta } from '@/servidor/consignacion';

// El empleado de la tienda reporta lo que vendió. Queda por aprobar, igual que los reportes del dueño.
export default async function EmpleadoVender({ searchParams }) {
  const ctx = await contexto(searchParams);
  const t = await tiendaDelEmpleado(ctx.usuario.id);
  if (!t) redirect('/mi-tienda');
  const libres = (await lineasLibres(t.id)).filter(l => l.libre > 0);
  return (
    <>
      <Encabezado titulo="Reportar una venta" sub={`${t.nombre} · queda por aprobar`} />
      <p><Link prefetch={false} href="/mi-tienda" className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <FormAccion action={empleadoReportarVenta} boton="Enviar reporte de venta" limpiar={false}>
          <label>Fecha de la venta<input type="date" name="fecha" defaultValue={hoy()} max={hoy()} required /></label>
          <SalidasConsignacion lineas={libres} modo="venta" />
          <label className="ancho">Observaciones<input name="observaciones" maxLength={500} /></label>
        </FormAccion>
        <p className="muted">Escribe cuántas vendiste de cada producto (o marca los seriales) y a qué precio las vendiste.</p>
      </section>
    </>
  );
}
