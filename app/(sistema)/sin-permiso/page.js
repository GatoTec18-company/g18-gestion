import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { tiendaDelEmpleado } from '@/lib/consignacion';
import { Encabezado } from '@/components/ui/Comunes';

export default async function SinPermiso({ searchParams }) {
  const ctx = await contexto(searchParams);
  // Quien está en la nómina y no tiene otros permisos entra directo a ver lo suyo
  const [yo] = await sql('select forma_pago from personal_horas where usuario_id = $1', [ctx.usuario.id]);
  if (yo) redirect(yo.forma_pago === 'horas' ? '/mis-horas' : '/mi-sueldo');
  // La tienda en consignación entra directo a su mercancía
  if ((await sql('select 1 from consignatarios where usuario_id = $1 and activo', [ctx.usuario.id])).length) redirect('/mi-consignacion');
  if (await tiendaDelEmpleado(ctx.usuario.id)) redirect('/mi-tienda');
  return (
    <>
      <Encabezado titulo="Sin acceso" />
      <section className="caja">
        <p>Tu usuario no tiene permiso para ver esta sección. Si la necesitas, pídele al administrador que te la habilite en Configuración → Usuarios.</p>
      </section>
    </>
  );
}
