import 'server-only';
import { sql } from './db';
import { masDias } from './tablero';
import { numeroVenta } from './ventasProductos';

// Cierre de ventas del día: lo que la app ya sabe que entró, cuenta por cuenta, para proponer el total del Libro diario.
// Suma lo mismo que ese total ha llevado siempre: ventas de contado + abonos de pedidos + pagos de las entidades.
// No incluye lo que ya entró al Libro por su cuenta (pagos de tiendas, otros ingresos).
const VENTAS_DIA = `m.tipo = 'ingreso' and m.clase = 'operacion' and m.concepto like 'Ventas del día%'`;
const ENTRADAS = `
  select v.empresa_id, v.fecha, vp.cuenta_id, vp.monto, 'venta' origen, v.id::text ref, v.numero, coalesce(v.producto, 'Venta') detalle, e.nombre quien, v.creado_en, v.empresa_id duena
    from venta_pagos vp join ventas v on v.id = vp.venta_id left join empleados e on e.id = v.vendedor_id
    where vp.forma not in ('financiada', 'credito_directo', 'cambio') and v.revision <> 'rechazada'
      and not exists (select 1 from movimientos m where m.venta_pago_id = vp.id)
  union all
  select coalesce(cu.empresa_id, p.empresa_id), a.fecha, a.cuenta_id, a.monto, 'abono', p.id::text, null, p.numero || coalesce(' · ' || (select vp.producto from v_pedidos vp where vp.id = p.id), ''), t.nombre, a.creado_en, p.empresa_id
    from pedido_abonos a join pedidos p on p.id = a.pedido_id left join cuentas cu on cu.id = a.cuenta_id left join terceros t on t.id = p.cliente_id
    where a.entidad_id is null and a.movimiento_id is null
  union all
  select coalesce(cu.empresa_id, p.empresa_id), a.recibido_en, a.recibido_cuenta_id, coalesce(a.recibido_monto, a.monto), 'entidad', p.id::text, null, 'Abono ' || p.numero, ef.nombre, a.creado_en, p.empresa_id
    from pedido_abonos a join pedidos p on p.id = a.pedido_id join entidades_financiacion ef on ef.id = a.entidad_id left join cuentas cu on cu.id = a.recibido_cuenta_id
    where a.recibido_en is not null and a.cobro_movimiento_id is null
  union all
  select coalesce(cu.empresa_id, v.empresa_id), c.fecha, c.cuenta_id, c.monto, 'entidad', v.id::text, v.numero, coalesce(v.producto, 'Venta'), coalesce(ef.nombre, 'Crédito de la tienda'), c.creado_en, v.empresa_id
    from cobros c join venta_pagos vp on vp.id = c.venta_pago_id join ventas v on v.id = vp.venta_id left join entidades_financiacion ef on ef.id = vp.entidad_id left join cuentas cu on cu.id = c.cuenta_id
    where c.movimiento_id is null`;

export async function cierreDelDia(empresa, dia) {
  const p = [empresa, dia];
  const [cuentas, entradas, [x]] = await Promise.all([
    sql(`select c.id, c.nombre, c.tipo, c.activa,
           (select sum(m.monto) from movimientos m where m.cuenta_id = c.id and m.fecha = $2 and ${VENTAS_DIA}) libro,
           (select coalesce(sum(m.monto), 0) from movimientos m where m.cuenta_id = c.id and m.fecha = $2 and m.tipo = 'egreso') salio
         from cuentas c where c.empresa_id = $1 order by c.tipo not in ('efectivo', 'caja_menor'), (c.nombre = 'Bancos') desc, c.nombre`, p),
    sql(`select x.*, (select nombre from empresas where id = x.duena and x.duena <> x.empresa_id) otra from (${ENTRADAS}) x where empresa_id = $1 and fecha = $2 order by creado_en desc`, p),
    sql(`select (select coalesce(sum(vp.monto), 0) from venta_pagos vp join ventas v on v.id = vp.venta_id where v.empresa_id = $1 and v.fecha = $2 and v.revision <> 'rechazada' and vp.forma in ('financiada', 'credito_directo')) financiado,
           (select coalesce(sum(l.cantidad * l.precio), 0) from inv_documentos d join inv_venta_lineas l on l.documento_id = d.id where d.empresa_id = $1 and d.fecha = $2 and d.tipo = 'venta' and d.venta_id is null and d.anulado_en is null) listas,
           exists (select 1 from cierres_mes where empresa_id = $1 and mes = date_trunc('month', $2::date)) cerrado`, p),
  ]);
  const suma = (id, o) => entradas.filter(e => e.cuenta_id === id && e.origen === o).reduce((s, e) => s + Number(e.monto), 0);
  const filas = cuentas.map(c => {
    const venta = suma(c.id, 'venta'), abono = suma(c.id, 'abono'), entidad = suma(c.id, 'entidad');
    return { ...c, libro: c.libro === null ? null : Number(c.libro), salio: Number(c.salio), venta, abono, entidad, propuesto: venta + abono + entidad };
  }).filter(c => c.activa || c.propuesto || c.libro !== null);
  return { filas, entradas: entradas.map(e => ({ ...e, monto: Number(e.monto), numero: e.numero ? numeroVenta(e.numero) : null })),
    sinCuenta: suma(null, 'abono') + suma(null, 'entidad'), financiado: Number(x.financiado), listas: Number(x.listas), cerrado: x.cerrado };
}

// Días recientes con ventas de contado registradas que el Libro diario todavía no tiene completas
export const diasPorCerrar = (empresa, hoy) => sql(`
  select fecha, sum(falta)::float8 falta from (
    select x.fecha, greatest(sum(x.monto) - coalesce((select sum(m.monto) from movimientos m where m.cuenta_id = x.cuenta_id and m.fecha = x.fecha and ${VENTAS_DIA}), 0), 0) falta
      from (${ENTRADAS}) x where x.empresa_id = $1 and x.origen = 'venta' and x.fecha between $2 and $3
        and not exists (select 1 from cierres_mes k where k.empresa_id = $1 and k.mes = date_trunc('month', x.fecha))
      group by x.fecha, x.cuenta_id) y
  group by fecha having sum(falta) > 0 order by fecha desc limit 10`, [empresa, masDias(hoy, -14), masDias(hoy, -1)]);
