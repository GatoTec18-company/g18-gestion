import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { cop } from '@/lib/formato';
import { cartera } from '@/lib/consignacion';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import CamposPago from '@/components/formularios/CamposPago';
import { registrarRecaudo } from '@/servidor/consignacion';

// Registrar un pago que la tienda nos hizo (en persona o por fuera de la app)
export default async function Pago({ searchParams }) {
  const ctx = await requerir(searchParams, 'consignacion');
  const tiendas = await cartera(ctx.empresasCon('consignacion'));
  const c = tiendas.find(x => x.id === ctx.sp.c) ?? null;
  const autoriza = c && ctx.empresasCon('consignacion_autorizar').includes(c.empresa_id);
  const libro = c && ctx.empresasCon('libro').includes(c.empresa_id);
  const cuentas = autoriza && libro ? await sql('select id, nombre from cuentas where empresa_id = $1 and activa order by nombre', [c.empresa_id]) : [];
  return (
    <>
      <Encabezado titulo="Registrar pago de un consignatario" sub="Plata que la tienda nos pagó" />
      <p><Link href="/consignacion?tab=recaudos" className="btn-sec btn-link">← Volver</Link></p>
      <section className="caja">
        <h2>Consignatario</h2>
        {tiendas.length === 0 ? <Vacio>No hay consignatarios.</Vacio> : (
          <div className="filtros">{tiendas.filter(x => x.activo || x.saldo > 0).map(x => <Link key={x.id} href={`/consignacion/pago?c=${x.id}`} className={c?.id === x.id ? 'activo' : ''}>{x.codigo} · {x.nombre}{x.saldo > 0 ? ` (${cop(x.saldo)})` : ''}</Link>)}</div>)}
      </section>
      {c && (
        <section className="caja">
          <h2>{c.nombre} <small>saldo de liquidaciones {cop(c.saldo)}{c.a_favor > 0 ? ` · a favor ${cop(c.a_favor)}` : ''}</small></h2>
          <FormAccion action={registrarRecaudo} boton="Guardar pago" limpiar={false}>
            <input type="hidden" name="consignatario_id" value={c.id} />
            <CamposPago sugerido={c.saldo - c.a_favor} />
            {autoriza && <label className="mini ancho"><input type="checkbox" name="verificar" style={{ width: 'auto' }} /> Verificarlo de una vez (ya vi la plata)</label>}
            {autoriza && libro && <label className="ancho">Si lo verificas, ¿registrar la entrada en el Libro diario?
              <select name="destino" defaultValue=""><option value="">No</option>{cuentas.map(x => <option key={x.id} value={`cuenta:${x.id}`}>Sí, entró a {x.nombre}</option>)}</select></label>}
          </FormAccion>
        </section>)}
    </>
  );
}
