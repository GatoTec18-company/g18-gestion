import 'server-only';
import { sql } from './db';

// Valor de una hora de trabajo: salario mínimo ÷ horas de trabajo al mes (se cambian en la pantalla de horas)
export async function parametrosHoras(q = sql) {
  const filas = await q(`select clave, valor from ajustes where clave in ('salario_minimo', 'horas_mes')`);
  const v = k => Number(filas.find(f => f.clave === k)?.valor) || null;
  const salario = v('salario_minimo') ?? 1750905, horasMes = v('horas_mes') ?? 210;
  return { salario, horasMes, valorHora: Math.round(salario / horasMes) };
}

// Horas entre la entrada y la salida (si sale después de medianoche, cuenta hasta el otro día)
export function horasEntre(entrada, salida) {
  const min = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  let d = min(salida) - min(entrada);
  if (d <= 0) d += 24 * 60;
  return Math.round(d / 60 * 10000) / 10000;
}

// Historial completo de una persona, como en el Excel: todas sus horas y pagos con el saldo acumulado.
// Cada pago dice qué días cubre (los trabajados desde el pago anterior). Las filas van de la más nueva a la más vieja.
export async function hojaPersona(personaId) {
  const [horasPersona, pagosPersona] = await Promise.all([
    sql(`select * from registro_horas where persona_id = $1 order by fecha, entrada nulls last, creado_en`, [personaId]),
    sql(`select m.id, m.fecha, m.monto, m.concepto, 'caja' tipo, split_part(e.nombre, ' ', 1) empresa, m.creado_en from movimientos m join empresas e on e.id = m.empresa_id
           where m.persona_horas_id = $1 and m.tipo = 'egreso' and m.nomina_tipo is distinct from 'extra'
         union all
         select id, fecha, monto, nota, 'fuera', null, creado_en from pagos_horas_fuera where persona_id = $1`, [personaId]),
  ]);
  const orden = [...horasPersona.map(r => ({ ...r, clase: 'horas', valor: r.horas * r.valor_hora })), ...pagosPersona.map(x => ({ ...x, clase: 'pago' }))]
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || (a.clase === 'pago') - (b.clase === 'pago') || String(a.creado_en).localeCompare(String(b.creado_en)));
  let saldo = 0, sinPagar = [];
  const filas = orden.map(f => {
    if (f.clase === 'horas') { saldo += f.valor; sinPagar.push(f); return { ...f, saldo }; }
    saldo -= f.monto;
    const cubre = sinPagar; sinPagar = [];
    return { ...f, saldo, cubre: cubre.length ? { desde: cubre[0].fecha, hasta: cubre[cubre.length - 1].fecha, dias: cubre.length, horas: cubre.reduce((x, c) => x + Number(c.horas), 0) } : null };
  });
  saldo = Math.round(saldo);   // las horas con decimales dejan centavos sueltos
  const pendientes = saldo > 0 ? sinPagar : [];
  const sinPagarIds = new Set(pendientes.map(f => f.id));
  return { filas: filas.reverse().map(f => ({ ...f, pendiente: sinPagarIds.has(f.id) })), saldo, pendientes, dias: horasPersona.length,
    horas: horasPersona.reduce((x, r) => x + Number(r.horas), 0) };
}
