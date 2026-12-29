import 'server-only';
import { sql } from './db';
import { hoy } from './fechas';
import { detalleCartera, diasEntre } from './tablero';
import { facturasConPendiente, numeroCompra, proveedoresConSaldo } from './proveedores';

// Primero lo más atrasado, después lo que está por vencer y al final lo que no tiene fecha
const ordenar = l => l.sort((a, b) => b.dias - a.dias || (a.vence ?? '9999').localeCompare(b.vence ?? '9999') || b.monto - a.monto);
const conDias = (x, h) => ({ ...x, monto: Number(x.monto), dias: x.vence && x.vence < h ? diasEntre(x.vence, h) : 0 });

export function resumir(lista) {
  const s = f => lista.filter(f).reduce((t, x) => t + x.monto, 0);
  return { total: s(() => true), atrasado: s(x => x.dias > 0), n: lista.length, nAtrasado: lista.filter(x => x.dias > 0).length,
    partes: [['Más de 30 días de atraso', s(x => x.dias > 30)], ['De 1 a 30 días de atraso', s(x => x.dias > 0 && x.dias <= 30)], ['Todavía a tiempo', s(x => !x.dias && x.vence)], ['Sin fecha de pago', s(x => !x.vence)]] };
}

// Lo que nos deben: la misma cartera del dashboard, más los préstamos a empleados y otras personas (esos no son ventas)
export async function nosDeben(ctx) {
  const h = hoy(), ids = ctx.empresasCon('cartera'), prestan = ctx.empresasCon('libro');
  const [cartera, prestamos] = await Promise.all([
    Promise.all(ids.map(async e => (await detalleCartera(e)).map(x => ({ ...x, empresa_id: e })))),
    sql(`select persona quien, 'Préstamo · ' || concepto detalle, saldo monto, fecha_esperada vence, empresa_id, '/prestamos' href from v_por_cobrar where empresa_id = any($1) and tipo <> 'cliente' and saldo > 0`, [prestan]),
  ]);
  return { cartera: ordenar(cartera.flat()), prestamos: ordenar(prestamos.map(x => conDias(x, h))) };
}

// Lo que debemos: compras a proveedores sin pagar, la cuota de este mes de cada crédito y los gastos fijos del mes sin pagar
export async function debemos(ctx) {
  const h = hoy(), mes = h.slice(0, 7);
  const prov = ctx.empresasCon('proveedores'), cred = ctx.empresasCon('creditos'), fijos = ctx.empresasCon('gastos_fijos');
  const [facturas, saldos, creditos, gastos] = await Promise.all([
    prov.length ? facturasConPendiente(prov) : [], prov.length ? proveedoresConSaldo(prov) : [],
    sql(`select c.empresa_id, c.entidad, c.descripcion, c.cuota, c.cuota_variable, c.dia_pago, s.saldo,
           coalesce((select sum(monto) from movimientos m where m.credito_id = c.id and m.tipo = 'egreso' and to_char(m.fecha, 'YYYY-MM') = $2), 0) pagado_mes
         from creditos c join v_creditos s on s.id = c.id where c.empresa_id = any($1) and s.saldo > 0`, [cred, mes]),
    // Los compartidos salen en las dos empresas: se cuentan una sola vez
    sql(`select distinct on (g.gasto_fijo_id) g.concepto, g.diferencia, g.fecha_limite, f.empresa_id, f.compartido from unnest($1::uuid[]) e, gastos_fijos_mes(e, $2) g
         join gastos_fijos f on f.id = g.gasto_fijo_id where g.estado <> 'Pagado' and g.diferencia > 0`, [fijos, `${mes}-01`]),
  ]);
  const ultimo = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();
  const lista = [
    ...facturas.filter(f => f.pendiente > 0).map(f => ({ quien: f.proveedor, detalle: f.corte ? 'Lo que se debía al empezar' : `Compra ${f.numero ?? numeroCompra(f.numero_compra)}`, monto: f.pendiente, vence: f.fecha_vencimiento, empresa_id: f.empresa_id, href: f.corte ? `/proveedores/${f.proveedor_id}` : `/proveedores/compra/${f.id}` })),
    ...creditos.filter(c => c.cuota > 0 && !(c.cuota_variable && c.pagado_mes > 0) && c.pagado_mes < c.cuota).map(c => ({ quien: c.entidad, detalle: `Cuota de este mes${c.cuota_variable ? ' (aproximada)' : ''}`, monto: Math.min(c.cuota - c.pagado_mes, c.saldo),
      vence: c.dia_pago ? `${mes}-${String(Math.min(c.dia_pago, ultimo)).padStart(2, '0')}` : null, empresa_id: c.empresa_id, href: '/creditos' })),
    ...gastos.map(g => ({ quien: g.concepto, detalle: 'Gasto fijo de este mes', monto: g.diferencia, vence: g.fecha_limite, empresa_id: g.compartido ? null : g.empresa_id, href: '/gastos-fijos' })),
  ].map(x => conDias(x, h));
  return { lista: ordenar(lista), creditos: creditos.reduce((s, c) => s + Number(c.saldo), 0),
    sinCompra: saldos.filter(p => p.saldo < 0).map(p => ({ id: p.proveedor_id, nombre: p.nombre, empresa: p.empresa_corta, monto: -p.saldo })).sort((a, b) => b.monto - a.monto) };
}
