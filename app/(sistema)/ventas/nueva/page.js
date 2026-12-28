import Link from 'next/link';
import { sql } from '@/lib/db';
import { hoy } from '@/lib/fechas';
import { bodega } from '@/lib/inventario';
import { requerir } from '@/lib/sesion';
import { Encabezado } from '@/components/ui/Comunes';
import FormVender from '@/components/formularios/FormVender';

export default async function Vender({ searchParams }) {
  const ctx = await requerir(searchParams, 'ventas_registrar');
  const e = ctx.empresa.id, todas = ctx.puede('ventas_ver_todas');
  const [catalogo, cuentas, entidades, clientes, vendedores] = await Promise.all([
    bodega(e),
    sql(`select id, nombre from cuentas where empresa_id = $1 and activa and tipo in ('banco', 'billetera') order by tipo, nombre`, [e]),
    sql(`select id, nombre from entidades_financiacion where empresa_id = $1 and activa order by nombre`, [e]),
    sql(`select id, nombre, documento, telefono from terceros where empresa_id = $1 and es_cliente order by nombre`, [e]),
    todas ? sql(`select nombre from empleados where empresa_id = $1 and activo order by nombre`, [e]) : [],
  ]);
  const productos = catalogo.filter(p => p.activo).map(p => ({ id: p.id, codigo: p.codigo, descripcion: p.descripcion, serial: p.maneja_serial, hay: p.existencias, contado: !!p.contado_en, seriales: p.seriales ?? [], precio: p.precio_ref }));
  return <>
    <Encabezado titulo="Vender" sub={`${ctx.empresa.nombre} · los productos salen de su bodega`}><Link className="btn-sec btn-link" href="/ventas">Ver las ventas</Link></Encabezado>
    <FormVender key={e} productos={productos} hoy={hoy()} cuentas={cuentas} entidades={entidades} clientes={clientes} vendedores={vendedores.map(x => x.nombre)}
      eligeVendedor={todas} revisaSolo={ctx.puede('revision')} />
  </>;
}
