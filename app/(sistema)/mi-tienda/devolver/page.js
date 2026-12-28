import Link from 'next/link';
import { redirect } from 'next/navigation';
import { contexto } from '@/lib/sesion';
import { hoy } from '@/lib/fechas';
import { lineasLibres, tiendaDelEmpleado } from '@/lib/consignacion';
import { Encabezado } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import SalidasConsignacion from '@/components/formularios/SalidasConsignacion';
import { empleadoRegistrarDevolucion } from '@/servidor/consignacion';

// El empleado de la tienda nos devuelve mercancía. Queda apartada y sale del inventario cuando la recibimos.
export default async function EmpleadoDevolver({ searchParams }) {
  const ctx = await contexto(searchParams);
  const t = await tiendaDelEmpleado(ctx.usuario.id);
  if (!t) redirect('/mi-tienda');
  const libres = (await lineasLibres(t.id)).filter(l => l.libre > 0);
  return (
    <>
      <Encabezado titulo="Devolver mercancía" sub={`${t.nombre} · sale del inventario cuando la recibamos`} />
      <p><Link prefetch={false} href="/mi-tienda" className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <FormAccion action={empleadoRegistrarDevolucion} boton="Registrar devolución" limpiar={false}>
          <label>Fecha<input type="date" name="fecha" defaultValue={hoy()} max={hoy()} required /></label>
          <label className="ancho">Motivo<input name="motivo" required maxLength={300} placeholder="Ej. nos lo pidieron, llegó averiado" /></label>
          <SalidasConsignacion lineas={libres} modo="devolucion" />
          <label className="ancho">Foto (opcional)<input type="file" name="archivo" accept="image/*,application/pdf" /></label>
          <label className="ancho">Observaciones<input name="observaciones" maxLength={500} /></label>
        </FormAccion>
        <p className="muted">Escribe cuántas devuelves de cada producto (o marca los seriales). Quedan apartadas: no se pueden vender mientras tanto.</p>
      </section>
    </>
  );
}
