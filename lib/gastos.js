import 'server-only';
import { sql } from './db';

const CERCA = 0.8;   // desde aquí se avisa

// Cómo va una categoría frente a su tope del mes
export function estadoTope(gastado, tope) {
  if (!tope) return null;
  const parte = gastado / tope;
  return { parte, estado: parte > 1 ? 'pasado' : parte >= CERCA ? 'cerca' : 'bien' };
}

// Lo gastado en el mes por categoría, con el mes anterior y el tope (mismos egresos que cuenta el dashboard)
export async function gastosPorCategoria(empresas, mesInicio) {
  const filas = await sql(`
    with g as (select m.empresa_id, m.categoria_id, sum(m.monto) filter (where m.fecha >= $2::date) gastado, sum(m.monto) filter (where m.fecha < $2::date) antes
               from movimientos m where m.empresa_id = any($1) and m.tipo = 'egreso' and m.clase = 'operacion'
                 and m.fecha >= $2::date - interval '1 month' and m.fecha < $2::date + interval '1 month' group by 1, 2)
    select e.id empresa_id, split_part(e.nombre, ' ', 1) empresa, c.id, coalesce(c.nombre, 'Sin categoría') nombre, c.guia, c.tope, coalesce(g.gastado, 0) gastado, coalesce(g.antes, 0) antes
    from (select id, empresa_id, nombre, guia, tope, activa from categorias_gasto where empresa_id = any($1)) c
    full join g on g.categoria_id = c.id join empresas e on e.id = coalesce(c.empresa_id, g.empresa_id)
    where c.activa is distinct from false or g.gastado > 0 or g.antes > 0
    order by gastado desc, nombre`, [empresas, mesInicio]);
  return filas.map(f => { const x = { ...f, gastado: Number(f.gastado), antes: Number(f.antes), tope: f.tope === null ? null : Number(f.tope) }; return { ...x, ...estadoTope(x.gastado, x.tope) }; });
}
