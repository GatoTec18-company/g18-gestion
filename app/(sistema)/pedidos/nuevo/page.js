import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { Encabezado } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import CamposCliente from '@/components/formularios/CamposCliente';
import MedioAbono from '@/components/formularios/MedioAbono';
import { crearPedido } from '@/servidor/pedidos';

export default async function NuevoPedido({ searchParams }) {
  const ctx = await requerir(searchParams, 'pedidos');
  const { empresa } = ctx;
  const opciones = ctx.empresas.filter(x => ctx.empresasCon('pedidos').includes(x.id));
  const e = empresa.id;
  const [clientes, proveedores, cuentas, entidades] = await Promise.all([
    sql(`select id, nombre, documento, telefono from terceros where empresa_id = $1 and es_cliente order by nombre`, [e]),
    sql(`select id, nombre from terceros where empresa_id = $1 and es_proveedor and not proveedor_archivado order by nombre`, [e]),
    sql(`select id, nombre, tipo from cuentas where empresa_id = $1 and activa order by tipo, nombre`, [e]),
    sql('select id, nombre, comision from entidades_financiacion where empresa_id = $1 and activa order by nombre', [e]),
  ]);
  const hoy = hoyCol();
  return (
    <>
      <Encabezado titulo="Nuevo pedido bajo encargo" sub="El número (PED-…) se asigna solo y es único para las dos empresas">
        <Link href="/pedidos" className="btn-sec btn-link">Volver</Link>
      </Encabezado>
      <section className="caja">
        <FormAccion action={crearPedido} boton="Crear pedido">
          {opciones.length > 1 ? (
            <label>Empresa<select name="empresa_id" defaultValue={e}>
              {opciones.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
          ) : <input type="hidden" name="empresa_id" value={e} />}
          <label>Fecha del pedido<input type="date" name="fecha_pedido" defaultValue={hoy} required /></label>
          <label>Entrega estimada<input type="date" name="fecha_estimada" /></label>
          <label className="ancho">Producto<input name="producto" required placeholder="Ej. Tarjeta de encendido HP 245 G7" /></label>
          <label>Valor para el cliente<input name="valor" inputMode="numeric" placeholder="Vacío si aún no se sabe" /></label>
          <CamposCliente clientes={clientes} />
          <label>Proveedor (opcional)<select name="proveedor_id" defaultValue="">
            <option value="">—</option>{proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
          {ctx.puede('compras') && <label>N° de orden en la tienda (opcional)<input name="orden_proveedor" placeholder="Solo si ya se compró" /></label>}
          <MedioAbono cuentas={cuentas} entidades={entidades} nombreMonto="abono" etiqueta="Abono inicial" requerido={false}
            cuentaInicial={cuentas.find(c => c.tipo === 'efectivo')?.id} />
          <label className="ancho">Observaciones<input name="observaciones" placeholder="Ej. Avisar a la cliente cuando llegue" /></label>
        </FormAccion>
        <p className="muted">El pedido queda “Por pedir”. Cuando se compre, se enlaza desde <b>Compras</b>: pasa solo a “Pedido” y se actualiza con los correos de la tienda.</p>
        <p className="muted">El abono queda registrado en el pedido para controlar el saldo del cliente. La plata entra a la caja con el total del día en el Libro diario.</p>
      </section>
    </>
  );
}
