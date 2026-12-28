import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BILLETES, cuentasCaja } from '@/lib/caja';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { contexto } from '@/lib/sesion';
import IrA from '@/components/ui/IrA';
import { Encabezado } from '@/components/ui/Comunes';
import { FormContar } from '@/components/formularios/FormCaja';

export default async function Contar({ searchParams }) {
  const ctx = await contexto(searchParams), { cuentas } = await cuentasCaja(ctx.empresasCon('libro'), hoyCol()), c = cuentas.find(x => x.id === ctx.sp.cuenta);
  if (!c) notFound();
  return <>
    <Encabezado titulo={c.efectivo ? `Contar ${c.nombre}` : `Comparar ${c.nombre}`} sub={c.empresa}><Link className="btn-sec btn-link" href="/caja">← Caja y bancos</Link></Encabezado>
    {c.sinConfirmar > 0 && <p className="aviso error">Hoy hay {cop(c.sinConfirmar)} que entraron a esta cuenta y todavía no están en el Libro diario. <IrA empresa={c.empresa_id} activa={ctx.empresa.id} href="/ventas/cierre">Confirma primero el cierre del día</IrA>; si no, te va a sobrar esa plata.</p>}
    <FormContar key={c.id} cuenta={{ id: c.id, efectivo: c.efectivo, saldo: c.saldo }} billetes={BILLETES} />
  </>;
}
