import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cuentasCaja } from '@/lib/caja';
import { hoy as hoyCol } from '@/lib/fechas';
import { contexto } from '@/lib/sesion';
import { Encabezado } from '@/components/ui/Comunes';
import { FormPasar } from '@/components/formularios/FormCaja';

export default async function Pasar({ searchParams }) {
  const ctx = await contexto(searchParams), ids = ctx.empresasCon('libro'), hoy = hoyCol();
  if (!ids.length) redirect('/sin-permiso');
  const cuentas = (await cuentasCaja(ids, hoy)).cuentas.filter(c => c.activa).map(({ id, empresa_id, empresa, nombre, saldo }) => ({ id, empresa_id, empresa, nombre, saldo }));
  return <>
    <Encabezado titulo="Pasar plata entre cuentas" sub="Por ejemplo, cuando consignas el efectivo en el banco. No cuenta como venta ni como gasto."><Link className="btn-sec btn-link" href="/caja">← Caja y bancos</Link></Encabezado>
    <section className="caja"><FormPasar cuentas={cuentas} inicial={cuentas.some(c => c.id === ctx.sp.de) ? ctx.sp.de : ''} hoy={hoy} /></section>
    {ids.length > 1 && <p className="muted">¿Es de una empresa a la otra? Eso es un préstamo entre empresas: regístralo en <Link href="/prestamos">Préstamos</Link>.</p>}
  </>;
}
