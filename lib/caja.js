import 'server-only';
import { sql, uno } from './db';
import { cierreDelDia, diasPorCerrar } from './cierreDia';

export const EFECTIVO = ['efectivo', 'caja_menor'];
export const TIPO_CUENTA = { efectivo: 'Efectivo', banco: 'Banco', billetera: 'Billetera', caja_menor: 'Caja menor' };
export const BILLETES = [100000, 50000, 20000, 10000, 5000, 2000, 1000];
const SUMA = `coalesce(sum(case m.tipo when 'ingreso' then m.monto else -m.monto end), 0)`;

// Cuentas con lo que hay según el Libro diario (hasta hoy), su último conteo y las ventas de hoy sin confirmar
export async function cuentasCaja(empresas, hoy) {
  const [cuentas, dias] = await Promise.all([
    sql(`select c.id, c.empresa_id, c.nombre, c.tipo, c.activa, e.nombre empresa, s.saldo::float8 saldo, s.entro::float8 entro, s.salio::float8 salio, s.ultimo,
           k.id conteo, k.fecha contado_en, k.diferencia::float8 diferencia, k.ajuste_id ajuste, k.envio is null del_cierre, $2::date - k.fecha dias
         from cuentas c join empresas e on e.id = c.empresa_id
         left join lateral (select ${SUMA} saldo, max(m.fecha) ultimo,
             coalesce(sum(m.monto) filter (where m.tipo = 'ingreso' and m.fecha >= date_trunc('month', $2::date) and m.clase <> 'saldo_inicial'), 0) entro,
             coalesce(sum(m.monto) filter (where m.tipo = 'egreso' and m.fecha >= date_trunc('month', $2::date)), 0) salio
           from movimientos m where m.cuenta_id = c.id and m.fecha <= $2) s on true
         left join lateral (select * from cuadres_caja k where k.cuenta_id = c.id order by k.creado_en desc limit 1) k on true
         where c.empresa_id = any($1) and (c.activa or s.saldo <> 0)
         order by e.creado_en, e.nombre, c.tipo not in ('efectivo', 'caja_menor'), c.nombre`, [empresas, hoy]),
    Promise.all(empresas.map(async e => [e, await cierreDelDia(e, hoy), await diasPorCerrar(e, hoy)])),
  ]);
  const falta = Object.fromEntries(dias.flatMap(([, d]) => d.filas.map(f => [f.id, Math.max(0, f.propuesto - (f.libro ?? 0))])));
  return { cuentas: cuentas.map(c => ({ ...c, efectivo: EFECTIVO.includes(c.tipo), sinConfirmar: falta[c.id] ?? 0 })), atrasados: Object.fromEntries(dias.map(([e, , x]) => [e, x])) };
}

// Una cuenta en un mes: con cuánto venía y cada movimiento con lo que iba quedando
export async function movimientosCuenta(cuenta, mesInicio) {
  const [filas, r] = await Promise.all([
    sql(`select * from (select m.id, m.fecha, m.tipo, m.clase, m.monto::float8 monto, m.concepto, m.traslado_id, m.creado_en, cg.nombre categoria, t.nombre tercero,
             sum(case m.tipo when 'ingreso' then m.monto else -m.monto end) over (order by m.fecha, m.creado_en, m.id)::float8 queda
           from movimientos m left join categorias_gasto cg on cg.id = m.categoria_id left join terceros t on t.id = m.tercero_id where m.cuenta_id = $1) x
         where date_trunc('month', fecha) = $2::date order by fecha desc, creado_en desc, id desc`, [cuenta, mesInicio]),
    uno(`select ${SUMA}::float8 venia from movimientos m where m.cuenta_id = $1 and m.fecha < $2`, [cuenta, mesInicio]),
  ]);
  return { filas, venia: r.venia };
}

export const conteosCuenta = cuenta => sql(`select k.id, k.fecha, k.creado_en, k.saldo_libro::float8 libro, k.saldo_contado::float8 contado, k.diferencia::float8 diferencia, k.nota, k.billetes, k.ajuste_id, k.envio is null del_cierre,
    (select nombre from miembros where user_id = k.hecho_por limit 1) quien
  from cuadres_caja k where k.cuenta_id = $1 order by k.creado_en desc limit 60`, [cuenta]);

export const trasladosDe = (empresas, limite = 15) => sql(`select s.traslado_id id, s.fecha, s.monto::float8 monto, s.concepto, co.nombre de, cd.nombre a, split_part(e.nombre, ' ', 1) empresa,
    exists (select 1 from cierres_mes k where k.empresa_id = s.empresa_id and k.mes = date_trunc('month', s.fecha)) cerrado
  from movimientos s join movimientos n on n.traslado_id = s.traslado_id and n.tipo = 'ingreso' join cuentas co on co.id = s.cuenta_id join cuentas cd on cd.id = n.cuenta_id join empresas e on e.id = s.empresa_id
  where s.clase = 'traslado' and s.tipo = 'egreso' and s.empresa_id = any($1) order by s.fecha desc, s.creado_en desc limit ${Number(limite)}`, [empresas]);
