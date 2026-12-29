import 'server-only';
import { sql } from './db';
import { hoy } from './fechas';
import { meses } from './reportes';
import { perdidas, serieDiaria, sumar } from './tablero';

const finDeMes = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
export const GRUPOS_OPERACION = ['Nómina', 'Gastos fijos', 'Gastos variables', 'Pagos de créditos', 'Otros financieros', 'Impuestos y bancarios', 'Equipos e inversión', 'Otros', 'Sin categoría'];

// El resultado de un mes a partir de las mismas cifras del dashboard. Se da como real solo si se conoce el costo de casi todo lo vendido;
// si no, se estima con el margen que escribió la persona, y si no lo ha escrito no se inventa: queda vacío.
export function resultado(r, margen) {
  const sinCosto = Math.max(0, r.ventas - r.conCosto);
  if (r.utilidad !== null || r.ventas <= 0) return { utilidad: r.utilidad ?? r.margen - r.operacion, estimada: false, sinCosto };
  return { utilidad: margen ? r.margen + sinCosto * (margen / 100) - r.operacion : null, estimada: true, sinCosto };
}

// Utilidad de cada empresa y de las dos juntas, mes a mes. De los créditos se separa el capital: pagar deuda baja lo que se debe.
export async function utilidadPorMes(empresas, desde, hasta) {
  const h = hoy(), ini = `${desde}-01`, fin = [finDeMes(hasta), h].sort()[0];
  const lista = meses(desde, hasta).filter(m => `${m}-01` <= h);
  if (!lista.length || !empresas.length) return { meses: [], inicio: null };
  const [datos, series, gastos, [libro]] = await Promise.all([
    sql(`select id, nombre, split_part(nombre, ' ', 1) corto, margen_estimado from empresas where id = any($1) order by nombre`, [empresas]),
    Promise.all(empresas.map(e => serieDiaria(e, ini, fin))),
    sql(`select m.empresa_id, to_char(m.fecha, 'YYYY-MM') mes, case when m.credito_id is not null then 'Pagos de créditos' when cg.id is null then 'Sin categoría'
             else case cg.tipo::text when 'nomina' then 'Nómina' when 'gasto_fijo' then 'Gastos fijos' when 'gasto_variable' then 'Gastos variables' when 'deuda_financieros' then 'Otros financieros'
               when 'impuestos_bancarios' then 'Impuestos y bancarios' when 'inversion' then 'Equipos e inversión' else 'Otros' end end grupo,
           sum(m.monto) monto, coalesce(sum(m.monto - m.interes) filter (where m.credito_id is not null and m.interes is not null), 0) capital,
           coalesce(sum(m.monto) filter (where m.credito_id is not null and m.interes is null), 0) sin_interes
         from movimientos m left join categorias_gasto cg on cg.id = m.categoria_id
         where m.empresa_id = any($1) and m.tipo = 'egreso' and m.clase = 'operacion' and m.fecha between $2 and $3 and cg.tipo is distinct from 'proveedores'
           and not exists (select 1 from venta_devoluciones x where x.movimiento_id = m.id) group by 1, 2, 3`, [empresas, ini, fin]),
    sql(`select min(fecha) f from movimientos where empresa_id = any($1) and clase = 'operacion'`, [empresas]),
  ]);
  const filas = await Promise.all(lista.map(async mes => {
    const a = `${mes}-01`, b = [finDeMes(mes), h].sort()[0];
    const cada = await Promise.all(datos.map(async e => {
      const r = sumar(series[empresas.indexOf(e.id)].dias, a, b), g = gastos.filter(x => x.empresa_id === e.id && x.mes === mes), t = k => g.reduce((s, x) => s + Number(x[k]), 0);
      const margen = e.margen_estimado === null ? null : Number(e.margen_estimado);
      return { ...r, id: e.id, nombre: e.nombre, corto: e.corto, ...resultado(r, margen), grupos: Object.fromEntries(g.map(x => [x.grupo, Number(x.monto)])), capital: t('capital'), sinInteres: t('sin_interes'), perdidas: (await perdidas(e.id, a, b)).valor };
    }));
    const s = k => cada.reduce((t, x) => t + x[k], 0), ventas = s('ventas');
    const dos = Object.fromEntries(['ventas', 'mostrador', 'financiada', 'pedido', 'consignacion', 'devuelto', 'conCosto', 'costo', 'margen', 'operacion', 'gastos', 'capital', 'sinInteres', 'perdidas', 'sinCosto'].map(k => [k, s(k)]));
    dos.cobertura = ventas > 0 ? Math.max(0, Math.min(1, dos.conCosto / ventas)) : 0;
    dos.estimada = cada.some(x => x.estimada); dos.utilidad = cada.some(x => x.utilidad === null) ? null : s('utilidad');
    dos.grupos = Object.fromEntries(GRUPOS_OPERACION.map(g => [g, cada.reduce((t, x) => t + (x.grupos[g] ?? 0), 0)]));
    return { mes, corte: b, enCurso: b < finDeMes(mes), cada, dos };
  }));
  return { meses: filas.filter(f => f.dos.ventas || f.dos.gastos), inicio: libro.f, empresas: datos };
}

// De cada $100 vendidos sin costo conocido, cuánto tiene que quedar para no perder
export const margenMinimo = r => (r.sinCosto > 0 ? Math.max(0, ((r.operacion - r.margen) / r.sinCosto) * 100) : null);
