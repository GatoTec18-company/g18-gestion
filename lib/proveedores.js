import 'server-only';
import { sql, uno } from './db';

export const numeroCompra = n => `CP-${String(n).padStart(4, '0')}`;
export const DESTINO = { mercancia: 'Mercancía para vender', pedido_cliente: 'Pedido de cliente', activos: 'Equipos / activos', saldo_inicial: 'Lo que se debía al empezar', otro: 'Otro' };

// Facturas con lo pendiente de cada una: los pagos se aplican a las más antiguas primero, sin importar desde cuál empresa se pagó
export const facturasConPendiente = (empresas, { proveedor = null, id = null } = {}) => sql(`
  with f as (select f.*, sum(f.monto) over (partition by f.proveedor_id order by f.fecha, f.creado_en) acumulado from facturas_proveedor f where f.empresa_id = any($1)),
       p as (select tercero_id, sum(monto) pagado from movimientos where tipo = 'egreso' and clase = 'operacion' and tercero_id is not null group by 1)
  select f.id, f.numero, f.numero_compra, f.empresa_id, f.proveedor_id, f.fecha, f.fecha_vencimiento, f.monto, f.destino, f.observaciones, f.corte, f.documento_id, f.pago_id, f.creado_por, f.creado_en,
         t.nombre proveedor, split_part(x.nombre, ' ', 1) empresa_corta, x.nombre empresa, greatest(0, least(f.monto, f.acumulado - coalesce(p.pagado, 0))) pendiente
  from f join terceros t on t.id = f.proveedor_id join empresas x on x.id = f.empresa_id left join p on p.tercero_id = f.proveedor_id
  where ($2::uuid is null or f.proveedor_id = $2) and ($3::uuid is null or f.id = $3) order by f.fecha desc, f.creado_en desc`, [empresas, proveedor, id]);
export const estadoFactura = (f, hoy) => f.pendiente <= 0 ? 'Pagada' : f.fecha_vencimiento && f.fecha_vencimiento < hoy ? 'Vencida' : f.pendiente < f.monto ? 'Parcial' : 'Pendiente';

// Proveedores activos de unas empresas, con su saldo
export const proveedoresConSaldo = empresas => sql(`select v.*, split_part(x.nombre, ' ', 1) empresa_corta, f.corte from v_estado_proveedores v join terceros t on t.id = v.proveedor_id join empresas x on x.id = v.empresa_id
  left join facturas_proveedor f on f.proveedor_id = v.proveedor_id and f.corte is not null where v.empresa_id = any($1) and not t.proveedor_archivado order by v.nombre, v.empresa_id`, [empresas]);

// Egresos de proveedores sin decir a quién. "directo" = categoría de abonos y pagos a proveedores; lo demás (mercancía, pedidos) es opcional.
export const pagosSinProveedor = empresas => sql(`select m.id, m.fecha, m.concepto, m.monto, m.empresa_id, split_part(x.nombre, ' ', 1) empresa_corta, cg.nombre categoria, cg.nombre ilike 'proveedores%' directo,
    exists (select 1 from cierres_mes c where c.empresa_id = m.empresa_id and c.mes = date_trunc('month', m.fecha)) cerrado
  from movimientos m join categorias_gasto cg on cg.id = m.categoria_id join empresas x on x.id = m.empresa_id
  where m.empresa_id = any($1) and m.tipo = 'egreso' and m.tercero_id is null and not m.sin_proveedor and cg.tipo = 'proveedores' order by m.fecha desc, m.creado_en desc`, [empresas]);

// Con qué se puede pagar desde una empresa
export async function medios(empresa) {
  const [cuentas, bolsillos] = await Promise.all([
    sql(`select id, nombre from cuentas where empresa_id = $1 and activa order by (nombre = 'Bancos') desc, tipo, nombre`, [empresa]),
    sql('select id, codigo, nombre from bolsillos where empresa_id = $1 order by orden', [empresa])]);
  return { cuentas, bolsillos };
}
export const proveedor = id => uno(`select t.*, x.nombre empresa, v.facturado, v.pagado, v.saldo from terceros t join empresas x on x.id = t.empresa_id join v_estado_proveedores v on v.proveedor_id = t.id where t.id = $1`, [id]);
