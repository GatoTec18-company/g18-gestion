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
