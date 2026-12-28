import Link from 'next/link';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { bodega } from '@/lib/inventario';
import { medios, proveedoresConSaldo } from '@/lib/proveedores';
import { Encabezado } from '@/components/ui/Comunes';
import FormCompra from '@/components/formularios/FormCompra';

export default async function NuevaCompra({ searchParams }) {
  const ctx = await requerir(searchParams, 'proveedores');
  const e = ctx.empresa.id, entra = ctx.puede('inventario') && ctx.puede('inventario_costos'), paga = ctx.puede('libro');
  const [catalogo, proveedores, m] = await Promise.all([entra ? bodega(e) : [], proveedoresConSaldo([e]), paga ? medios(e) : { cuentas: [], bolsillos: [] }]);
  const productos = catalogo.filter(p => p.activo).map(p => ({ id: p.id, codigo: p.codigo, descripcion: p.descripcion, serial: p.maneja_serial, hay: p.existencias, contado: !!p.contado_en, seriales: [], costo: p.costo ?? p.costo_ref }));
  return <>
    <Encabezado titulo="Registrar compra" sub={`${ctx.empresa.nombre} · entra a su bodega y queda en sus cuentas`}><Link className="btn-sec btn-link" href="/proveedores">Ver proveedores y deudas</Link></Encabezado>
    <FormCompra key={e} productos={productos} proveedores={proveedores.map(p => ({ id: p.proveedor_id, nombre: p.nombre }))} elegido={proveedores.some(p => p.proveedor_id === ctx.sp.proveedor) ? ctx.sp.proveedor : ''} hoy={hoyCol()} {...m} bodega={entra} puedePagar={paga} />
    {ctx.puede('compras') && <p className="muted">Las compras de Amazon llegan solas del correo: están en <Link href="/compras">Compras en línea</Link>. No las registres aquí.</p>}
  </>;
}
