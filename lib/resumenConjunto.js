import 'server-only';
import { sql } from './db';
import { resumenMes } from './resumenMes';

// Las dos empresas juntas en un mes: ventas, egresos y saldos de cada una y el total,
// egresos por categoría sumados, y los pagos compartidos (gastos fijos y créditos) con quién los pagó.
// Si el mes de una empresa ya se cerró, se usan los números guardados en su cierre.
export async function resumenConjunto(mesInicio) {
  const empresas = await sql('select id, nombre from empresas order by nombre');
  const cierres = await sql('select * from cierres_mes where mes = $1', [mesInicio]);
  const filas = await Promise.all(empresas.map(async e => {
    const c = cierres.find(x => x.empresa_id === e.id);
    const r = c ? { ...c.detalle, ventas: c.ventas, egresos: c.egresos, flujo: c.flujo_neto, saldoReal: c.saldo_real } : await resumenMes(e.id, mesInicio);
    return { nombre: e.nombre, cerrado: !!c, ventas: Number(r.ventas) || 0, egresos: Number(r.egresos) || 0,
      flujo: Number(r.flujo) || 0, saldoReal: Number(r.saldoReal) || 0, porCategoria: r.porCategoria ?? [] };
  }));
  const total = k => filas.reduce((s, f) => s + f[k], 0);
  const cat = {};
  for (const f of filas) for (const x of f.porCategoria) cat[x.categoria] = (cat[x.categoria] ?? 0) + Number(x.monto);
  const compartidos = await sql(`
    select m.fecha, m.concepto, m.monto, m.interes, split_part(pa.nombre, ' ', 1) pago,
           coalesce(g.concepto, cr.entidad) que, case when g.id is not null then 'Gasto fijo' else 'Crédito' end tipo,
           split_part(du.nombre, ' ', 1) de
    from movimientos m join empresas pa on pa.id = m.empresa_id
    left join gastos_fijos g on g.id = m.gasto_fijo_id and g.compartido
    left join creditos cr on cr.id = m.credito_id
    join empresas du on du.id = coalesce(g.empresa_id, cr.empresa_id)
    where m.tipo = 'egreso' and date_trunc('month', m.fecha) = $1::date and (g.id is not null or cr.id is not null)
    order by m.fecha, m.concepto`, [mesInicio]);
  return {
    filas, ventas: total('ventas'), egresos: total('egresos'), flujo: total('flujo'), saldoReal: total('saldoReal'),
    porCategoria: Object.entries(cat).map(([categoria, monto]) => ({ categoria, monto })).sort((a, b) => b.monto - a.monto),
    compartidos,
  };
}
