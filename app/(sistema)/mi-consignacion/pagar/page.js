import Link from 'next/link';
import { redirect } from 'next/navigation';
import { contexto } from '@/lib/sesion';
import { cop } from '@/lib/formato';
import { cartera, tiendaDelUsuario } from '@/lib/consignacion';
import { Encabezado } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import CamposPago from '@/components/formularios/CamposPago';
import { tiendaReportarPago } from '@/servidor/consignacion';

// La tienda nos reporta un pago con su comprobante; queda por verificar.
export default async function Pagar({ searchParams }) {
  const ctx = await contexto(searchParams);
  const t = await tiendaDelUsuario(ctx.usuario.id);
  if (!t) redirect('/mi-consignacion');
  const [k] = await cartera([t.empresa_id], t.id);
  const debe = Math.max(0, k.saldo - k.a_favor - k.por_verificar);
  return (
    <>
      <Encabezado titulo="Reportar un pago" sub={`${t.nombre} · lo verificamos y se aplica a tus liquidaciones`} />
      <p><Link prefetch={false} href="/mi-consignacion" className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <p>Saldo de tus liquidaciones: <b>{cop(k.saldo)}</b>{k.por_verificar > 0 && <> · ya reportaste {cop(k.por_verificar)} que estamos verificando</>}.</p>
        <FormAccion action={tiendaReportarPago} boton="Reportar pago" limpiar={false}>
          <CamposPago sugerido={debe} />
        </FormAccion>
        <p className="muted">Si pagaste por transferencia o consignación, adjunta el comprobante.</p>
      </section>
    </>
  );
}
