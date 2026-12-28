import 'server-only';
import { CON_CAMBIO, CONTADO } from './ventasProductos';
import { sql } from './db';
import { hoy } from './fechas';

// ============================================================================
// Cifras del panel. Vendido, recibido y ganado son cosas distintas y se calculan aparte:
//   INGRESOS  = plata que entró a la caja y a las cuentas (Libro diario, sin saldos iniciales, traslados ni préstamos).
//   VENTAS    = lo vendido, se haya cobrado o no:
//                 mostrador (ingresos del día menos los cobros y abonos que venían en ese total)
//               + financiadas (el día de la venta) + pedidos (el día que se entregan) + consignación (aprobada).
//               − lo que los clientes devolvieron, el día en que lo devolvieron.
//   GASTOS    = todo lo que salió de la caja y las cuentas en la operación (Libro diario).
//   UTILIDAD  = ventas − costo de lo vendido − gastos de operación (sin la plata devuelta a clientes: ya se restó de las ventas). Solo se da un número cuando se conoce
//               el costo de casi todo lo vendido (COBERTURA_MINIMA); si no, se dice cuánto falta.
// ============================================================================
export const COBERTURA_MINIMA = 0.95;

const DIA = 864e5;
const aFecha = s => new Date(`${s}T00:00:00Z`);
const aTexto = d => d.toISOString().slice(0, 10);
export const masDias = (s, n) => aTexto(new Date(+aFecha(s) + n * DIA));
export const diasEntre = (a, b) => Math.round((aFecha(b) - aFecha(a)) / DIA);
const finDeMes = s => aTexto(new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0)));
const lunes = s => masDias(s, -((aFecha(s).getUTCDay() + 6) % 7));
const sumarMeses = (s, n) => { // el mismo día de otro mes (o el último, si ese mes es más corto)
  const ini = aTexto(new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1 + n, 1))), fin = finDeMes(ini);
  const d = `${ini.slice(0, 8)}${s.slice(8)}`;
  return d > fin ? fin : d;
};

// Período elegido: ?periodo=dia|semana|mes|ano&fecha=AAAA-MM-DD (también acepta el ?mes=AAAA-MM de siempre)
export const PERIODOS = [['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['ano', 'Año']];
export function leerPeriodo(sp) {
  const h = hoy();
  const tipo = PERIODOS.some(([k]) => k === sp.periodo) ? sp.periodo : 'mes';
  const valida = /^\d{4}-\d{2}-\d{2}$/.test(sp.fecha ?? '') && !Number.isNaN(+aFecha(sp.fecha)) && aTexto(aFecha(sp.fecha)) === sp.fecha;
  let ref = valida ? sp.fecha : /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.mes ?? '') ? `${sp.mes}-01` : h;
  if (ref > h) ref = h;
  const limites = f => tipo === 'dia' ? [f, f] : tipo === 'semana' ? [lunes(f), masDias(lunes(f), 6)]
    : tipo === 'mes' ? [`${f.slice(0, 7)}-01`, finDeMes(f)] : [`${f.slice(0, 4)}-01-01`, `${f.slice(0, 4)}-12-31`];
  const mover = n => tipo === 'dia' ? masDias(ref, n) : tipo === 'semana' ? masDias(ref, 7 * n) : sumarMeses(ref, tipo === 'mes' ? n : 12 * n);
  const [desde, hasta] = limites(ref);
  const corte = hasta > h ? h : hasta;            // en un período en curso solo se cuenta hasta hoy
  const [antesDesde, antesFin] = limites(mover(-1));
  // Se compara contra los mismos días del período anterior
  const antesHasta = corte < hasta ? [masDias(antesDesde, diasEntre(desde, corte)), antesFin].sort()[0] : antesFin;
  return { tipo, ref, desde, hasta, corte, enCurso: hasta >= h, antesDesde, antesHasta, anterior: mover(-1), siguiente: hasta >= h ? null : mover(1) };
}

const n = v => Number(v ?? 0);

// Lo de cada día de una empresa entre dos fechas. De aquí salen los indicadores y también los gráficos: siempre cuadran entre sí.
export async function serieDiaria(empresa, desde, hasta) {
  const p = [empresa, masDias(desde, -4), masDias(hasta, 4)];
  const [libro, cobros, ventas, consig, listas, cambios, devueltas] = await Promise.all([
    sql(`select m.fecha, m.tipo, c.tipo in ('efectivo','caja_menor') efectivo, coalesce(cg.tipo = 'proveedores', false) mercancia, exists (select 1 from venta_devoluciones x where x.movimiento_id = m.id) reembolso, sum(m.monto) monto
         from movimientos m join cuentas c on c.id = m.cuenta_id left join categorias_gasto cg on cg.id = m.categoria_id
         where m.empresa_id = $1 and m.clase = 'operacion' and m.fecha between $2 and $3 group by 1, 2, 3, 4, 5`, p),
    // Plata que entró por ventas ya contadas (o de pedidos sin entregar): no es una venta nueva
    sql(`select fecha, efectivo, sum(monto) monto from (
           select c.fecha, coalesce(cu.tipo in ('efectivo','caja_menor'), false) efectivo, c.monto
             from cobros c join venta_pagos vp on vp.id = c.venta_pago_id join ventas v on v.id = vp.venta_id left join cuentas cu on cu.id = c.cuenta_id
             where coalesce(cu.empresa_id, v.empresa_id) = $1
           union all
           select a.fecha, coalesce(cu.tipo in ('efectivo','caja_menor'), false), a.monto
             from pedido_abonos a join pedidos p on p.id = a.pedido_id left join cuentas cu on cu.id = a.cuenta_id
             where a.entidad_id is null and coalesce(cu.empresa_id, p.empresa_id) = $1
           union all
           select a.recibido_en, coalesce(cu.tipo in ('efectivo','caja_menor'), false), coalesce(a.recibido_monto, a.monto)
             from pedido_abonos a join pedidos p on p.id = a.pedido_id left join cuentas cu on cu.id = a.recibido_cuenta_id
             where a.entidad_id is not null and a.recibido_en is not null and coalesce(cu.empresa_id, p.empresa_id) = $1
           union all
           select m.fecha, cu.tipo in ('efectivo','caja_menor'), r.monto
             from consig_recaudos r join movimientos m on m.id = r.movimiento_id join cuentas cu on cu.id = m.cuenta_id
             where r.estado = 'verificado' and m.empresa_id = $1 and m.clase = 'operacion'
         ) x where fecha between $2 and $3 group by 1, 2 order by 1`, p),
    // Ventas que paga una entidad después, y pedidos entregados. Lo pagado de contado no va aquí: ya está en el total del día del libro.
    // Un pedido que además se registró como venta del mismo cliente
    // y por el mismo valor se cuenta una sola vez (como venta).
    sql(`select v.fecha, 'financiada' clase, coalesce(v.producto, 'Venta registrada') detalle, v.total - ${CONTADO}::numeric monto, null::numeric costo, '/cartera' href, v.id
           from ventas v where not v.al_contado and v.empresa_id = $1 and v.revision <> 'rechazada' and v.fecha between $2 and $3
         union all
         select coalesce(p.fecha_entrega_real, p.fecha_pedido), 'pedido', p.numero || ' · ' || coalesce(p.producto, 'Pedido'), p.valor,
                nullif(p.costo_pagado, 0), '/pedidos/' || p.id, null
           from v_pedidos p join pedidos pe on pe.id = p.id
           where p.empresa_id = $1 and p.estado = 'entregado' and p.valor > 0 and coalesce(p.fecha_entrega_real, p.fecha_pedido) between $2 and $3
             and not exists (select 1 from ventas v where v.revision <> 'rechazada' and not v.al_contado
                             and (v.pedido_id = p.id or (v.empresa_id = p.empresa_id and v.cliente_id = pe.cliente_id and v.total = p.valor)))`, p),
    sql(`select v.fecha, 'consignacion' clase, 'Consignación · ' || c.nombre detalle, sum(l.cantidad * l.precio_pactado) monto,
                case when bool_and(coalesce(e.costo_unitario, 0) > 0) then sum(l.cantidad * e.costo_unitario) end costo, '/consignacion/doc/rv/' || v.id href
         from consig_ventas v join consig_venta_lineas l on l.venta_id = v.id join consig_entrega_lineas e on e.id = l.linea_id
         join consignatarios c on c.id = v.consignatario_id
         where v.empresa_id = $1 and v.estado = 'aprobado' and v.fecha between $2 and $3 group by v.id, c.nombre`, p),
    // Productos vendidos que se anotaron (con costo): no son ventas aparte, solo dicen cuánto costó lo que ya está contado
    sql(`select d.fecha, d.venta_id, (select (${CONTADO} + ${CON_CAMBIO}) / nullif(v.total, 0) from ventas v where v.id = d.venta_id) contado, sum(l.cantidad * l.precio) total, coalesce(sum(l.cantidad * l.precio) filter (where l.costo_total > 0), 0) monto, sum(l.costo_total) filter (where l.costo_total > 0) costo
         from inv_documentos d join inv_venta_lineas l on l.documento_id = d.id
         where d.empresa_id = $1 and d.tipo = 'venta' and d.anulado_en is null
           and coalesce((select v.fecha from ventas v where v.id = d.venta_id), d.fecha) between $2 and $3 group by d.fecha, d.venta_id`, p),
    // Lo que se llevaron a cambio de un producto devuelto: es venta de mostrador, aunque no entró plata
    sql(`select v.fecha, sum(vp.monto) monto from venta_pagos vp join ventas v on v.id = vp.venta_id where vp.forma = 'cambio' and v.empresa_id = $1 and v.revision <> 'rechazada' and v.fecha between $2 and $3 group by 1`, p),
    // Lo devuelto por clientes. Lo que llegó dañado no recupera su costo.
    sql(`select r.fecha, sum(l.valor) total, coalesce(sum(l.valor) filter (where l.costo_total > 0), 0) con_costo, coalesce(sum(l.costo_total) filter (where l.bueno), 0) costo
         from venta_devoluciones r join venta_devolucion_lineas l on l.devolucion_id = r.id where r.empresa_id = $1 and r.anulada_en is null and r.fecha between $2 and $3 group by 1`, p),
  ]);

  const dias = new Map();
  const vacio = () => ({ ingresos: 0, efectivo: 0, banco: 0, gastos: 0, mercancia: 0, mostrador: 0, financiada: 0, pedido: 0, consignacion: 0, ventas: 0, conCosto: 0, costo: 0, cobros: 0, sinUbicar: 0, sinLibro: 0, devuelto: 0, reembolso: 0, cambio: 0 });
  for (let f = p[1]; f <= p[2]; f = masDias(f, 1)) dias.set(f, vacio());
  for (const m of libro) {
    const d = dias.get(m.fecha), v = n(m.monto);
    if (m.tipo === 'ingreso') { d.ingresos += v; d[m.efectivo ? 'efectivo' : 'banco'] += v; }
    else { d.gastos += v; if (m.mercancia) d.mercancia += v; if (m.reembolso) d.reembolso += v; }
  }
  // El total del día incluye los cobros. Se descuentan del mismo medio y del mismo día; si ese día no alcanza, de los
  // días vecinos (se suelen anotar uno o dos días corridos). Lo que no aparece en el libro no se descuenta: se avisa.
  const libre = new Map([...dias].map(([f, d]) => [f, { efectivo: d.efectivo, banco: d.banco }]));
  const inicioLibro = libro.filter(m => m.tipo === 'ingreso').map(m => m.fecha).sort()[0];
  for (const c of cobros) {
    if (!inicioLibro || c.fecha < inicioLibro) continue;   // cobros de antes de empezar a llevar el libro en la app
    let falta = n(c.monto);
    const medio = c.efectivo ? 'efectivo' : 'banco';
    for (const corrimiento of [0, -1, 1, 2, 3]) {
      const l = libre.get(masDias(c.fecha, corrimiento));
      if (!l || !falta) continue;
      const usa = Math.min(falta, l[medio]);
      l[medio] -= usa; falta -= usa;
    }
    const d = dias.get(c.fecha);
    d.cobros += n(c.monto); d.sinUbicar += falta;
  }
  for (const [f, d] of dias) { const l = libre.get(f); d.mostrador = l.efectivo + l.banco; }
  for (const c of cambios) { const d = dias.get(c.fecha); d.cambio += n(c.monto); d.mostrador += n(c.monto); }
  for (const d of dias.values()) d.ventas = d.mostrador;
  // Si la lista suma más que lo vendido, cada producto cuenta en proporción: lo que no tiene costo no se da por conocido
  const parte = (l, tope) => (n(l.total) > tope ? tope / n(l.total) : 1);
  // De una venta con parte de contado, esa parte (y su costo) es del mostrador; el resto, de lo que paga la entidad
  const porcion = (l, k) => ({ ...l, total: n(l.total) * k, monto: n(l.monto) * k, costo: l.costo == null ? null : n(l.costo) * k });
  const delDia = new Map();
  for (const l of listas) {
    const c = l.venta_id ? n(l.contado) : 1;
    if (!c) continue;
    const x = porcion(l, c), y = delDia.get(l.fecha) ?? { fecha: l.fecha, total: 0, monto: 0, costo: 0 };
    delDia.set(l.fecha, { ...y, total: y.total + x.total, monto: y.monto + x.monto, costo: y.costo + n(x.costo) });
  }
  const deVenta = new Map(listas.filter(l => l.venta_id).map(l => [l.venta_id, porcion(l, 1 - n(l.contado))]));
  const eventos = [...ventas, ...consig].map(({ id, ...v }) => {
    const l = deVenta.get(id), monto = n(v.monto), conocido = l?.costo != null;           // en una venta por confirmar manda su total, aunque la lista sume otra cosa
    return { ...v, monto, costo: conocido ? n(l.costo) : v.costo === null ? null : n(v.costo), conCosto: conocido ? n(l.monto) * parte(l, monto) : monto };
  });
  for (const v of eventos) {
    const d = dias.get(v.fecha);
    d[v.clase] += v.monto; d.ventas += v.monto;
    if (v.costo !== null) { d.conCosto += v.conCosto; d.costo += v.costo; }
  }
  // Mostrador: el costo cuenta hasta donde llega el total del día. Si los productos suman más que el Libro, se avisa (sinLibro).
  const mostrador = [];
  for (const l of delDia.values()) {
    const d = dias.get(l.fecha), k = parte(l, d.mostrador), usa = n(l.monto) * k, costo = n(l.costo) * k;
    d.conCosto += usa; d.costo += costo; d.sinLibro += n(l.total) * (1 - k);
    if (usa > 0) mostrador.push({ fecha: l.fecha, clase: 'mostrador', detalle: 'Productos de mostrador', monto: usa, conCosto: usa, costo, href: `/ventas/productos?dia=${l.fecha}` });
  }
  for (const r of devueltas) {
    const d = dias.get(r.fecha);
    d.devuelto += n(r.total); d.ventas -= n(r.total); d.conCosto -= n(r.con_costo); d.costo -= n(r.costo);
  }
  const dentro = f => f >= desde && f <= hasta;
  return {
    dias: [...dias].filter(([f]) => dentro(f)).map(([fecha, d]) => ({ fecha, ...d })),
    eventos: eventos.filter(v => dentro(v.fecha)),
    mostrador: mostrador.filter(v => dentro(v.fecha)),
  };
}

// Suma de un período, con la utilidad calculada solo si se conoce el costo de lo vendido
export function sumar(dias, desde, hasta) {
  const r = {};
  for (const d of dias) if (d.fecha >= desde && d.fecha <= hasta) for (const k in d) if (k !== 'fecha') r[k] = (r[k] ?? 0) + d[k];
  for (const k of ['ingresos', 'efectivo', 'banco', 'gastos', 'mercancia', 'mostrador', 'financiada', 'pedido', 'consignacion', 'ventas', 'conCosto', 'costo', 'cobros', 'sinUbicar', 'sinLibro', 'devuelto', 'reembolso', 'cambio']) r[k] ??= 0;
  r.cobertura = r.ventas > 0 ? Math.max(0, Math.min(1, r.conCosto / r.ventas)) : 0;
  r.margen = r.conCosto - r.costo;
  r.operacion = r.gastos - r.mercancia - r.reembolso;
  r.utilidad = r.ventas > 0 && r.cobertura >= COBERTURA_MINIMA ? r.margen - r.operacion : null;
  return r;
}

// Agrupa los días en semanas (de lunes a domingo) o meses para los gráficos
export function agrupar(dias, por) {
  const m = new Map();
  for (const d of dias) {
    const k = por === 'dia' ? d.fecha : por === 'semana' ? lunes(d.fecha) : d.fecha.slice(0, 7);
    const g = m.get(k) ?? { k, ventas: 0, ingresos: 0, gastos: 0 };
    g.ventas += d.ventas; g.ingresos += d.ingresos; g.gastos += d.gastos;
    m.set(k, g);
  }
  return [...m.values()];
}

// Lo que falta por cobrar hoy, sin mezclar lo que todavía no se ha entregado
export async function porCobrar(empresa) {
  const [r] = await sql(`select
    (select coalesce(sum(pendiente), 0) from v_cuentas_por_cobrar where empresa_id = $1 and etapa in ('por_confirmar','esperando_pago')) entidades,
    (select coalesce(sum(pendiente), 0) from v_cuentas_por_cobrar where empresa_id = $1 and estado = 'Vencido')
      + (select coalesce(sum(monto), 0) from v_abonos_entidad where empresa_id = $1 and estado = 'Vencido')
      + (select coalesce(sum(saldo), 0) from v_consig_liquidaciones where empresa_id = $1 and estado = 'emitida' and vence < $2)
      + (select coalesce(sum(saldo), 0) from v_por_cobrar where empresa_id = $1 and tipo = 'cliente' and saldo > 0 and fecha_esperada < $2) vencido,
    (select coalesce(sum(saldo), 0) from v_por_cobrar where empresa_id = $1 and tipo = 'cliente' and saldo > 0) clientes,
    (select coalesce(sum(monto), 0) from v_abonos_entidad where empresa_id = $1 and recibido_en is null) abonos,
    (select coalesce(sum(greatest(p.saldo, 0)), 0) from v_pedidos p join pedidos pe on pe.id = p.id where p.empresa_id = $1 and p.estado = 'entregado'
       and not exists (select 1 from ventas v where v.revision <> 'rechazada' and not v.al_contado
                       and (v.pedido_id = p.id or (v.empresa_id = p.empresa_id and v.cliente_id = pe.cliente_id and v.total = p.valor)))) entregados,
    (select coalesce(sum(greatest(saldo, 0)), 0) from v_pedidos where empresa_id = $1 and estado not in ('entregado','cancelado')) sin_entregar,
    (select coalesce(sum(saldo), 0) from v_consig_liquidaciones where empresa_id = $1 and estado = 'emitida')
      + (select coalesce(sum(l.cantidad * l.precio_pactado), 0) from consig_venta_lineas l join consig_ventas v on v.id = l.venta_id
         where v.empresa_id = $1 and v.estado = 'aprobado' and l.liquidacion_id is null) consignacion`, [empresa, hoy()]);
  const x = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, n(v)]));
  return { ...x, total: x.entidades + x.abonos + x.entregados + x.consignacion + x.clientes };
}

// Últimos movimientos del libro para la actividad reciente
export async function actividad(empresa) {
  const base = `select m.id, m.fecha, m.tipo, m.clase::text clase, m.monto, m.concepto, cg.nombre categoria, t.nombre tercero, c.nombre cuenta
    from movimientos m join cuentas c on c.id = m.cuenta_id left join categorias_gasto cg on cg.id = m.categoria_id left join terceros t on t.id = m.tercero_id
    where m.empresa_id = $1`;
  const compra = `(cg.nombre ilike 'mercanc%' or cg.nombre ilike 'pedidos de clientes%' or cg.tipo = 'inversion')`;
  const orden = 'order by m.fecha desc, m.creado_en desc limit 6';
  const [compras, credito, pagos, caja] = await Promise.all([
    sql(`${base} and m.tipo = 'egreso' and m.clase = 'operacion' and ${compra} ${orden}`, [empresa]),
    sql(`select f.id, f.fecha, f.monto, coalesce('Factura ' || f.numero, 'Factura') concepto, t.nombre tercero from facturas_proveedor f
         join terceros t on t.id = f.proveedor_id where f.empresa_id = $1 and f.destino <> 'saldo_inicial' order by f.fecha desc, f.creado_en desc limit 6`, [empresa]),
    sql(`${base} and m.tipo = 'egreso' and m.clase = 'operacion' and not coalesce(${compra}, false) ${orden}`, [empresa]),
    sql(`${base} ${orden}`, [empresa]),
  ]);
  return {
    compras: [...compras, ...credito.map(f => ({ ...f, categoria: 'A crédito', href: '/proveedores' }))].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).slice(0, 6),
    pagos, caja,
  };
}

// Cada cuenta por cobrar con su fecha, para agruparlas por vencimiento. Mismas fuentes y mismo total que porCobrar().
export async function detalleCartera(empresa) {
  const h = hoy();
  const filas = await sql(`
    select coalesce(cliente, 'Sin cliente') quien, coalesce(entidad, 'Crédito directo') detalle, pendiente monto,
           case when etapa = 'esperando_pago' then fecha_estimada_pago end vence, '/cartera?etapa=' || etapa href
      from v_cuentas_por_cobrar where empresa_id = $1 and etapa in ('por_confirmar','esperando_pago') and pendiente <> 0
    union all
    select coalesce(cliente, 'Sin cliente'), entidad || ' · ' || numero, monto, fecha_estimada_pago, '/cartera'
      from v_abonos_entidad where empresa_id = $1 and recibido_en is null
    union all
    select coalesce(p.cliente, 'Sin cliente'), 'Pedido ' || p.numero, p.saldo, null, '/pedidos/' || p.id
      from v_pedidos p join pedidos pe on pe.id = p.id where p.empresa_id = $1 and p.estado = 'entregado' and p.saldo > 0
       and not exists (select 1 from ventas v where v.revision <> 'rechazada' and not v.al_contado
                       and (v.pedido_id = p.id or (v.empresa_id = p.empresa_id and v.cliente_id = pe.cliente_id and v.total = p.valor)))
    union all
    select c.nombre, 'Liquidación de consignación', l.saldo, l.vence, '/consignacion?tab=cartera'
      from v_consig_liquidaciones l join consignatarios c on c.id = l.consignatario_id where l.empresa_id = $1 and l.estado = 'emitida' and l.saldo <> 0
    union all
    select c.nombre, 'Vendido en la tienda, sin liquidar', sum(l.cantidad * l.precio_pactado), null, '/consignacion?tab=cartera'
      from consig_venta_lineas l join consig_ventas v on v.id = l.venta_id join consignatarios c on c.id = v.consignatario_id
      where v.empresa_id = $1 and v.estado = 'aprobado' and l.liquidacion_id is null group by c.id, c.nombre
    union all
    select persona, 'Préstamo a cliente', saldo, fecha_esperada, '/prestamos'
      from v_por_cobrar where empresa_id = $1 and tipo = 'cliente' and saldo > 0`, [empresa]);
  return filas.map(f => ({ ...f, monto: n(f.monto), dias: f.vence && f.vence < h ? diasEntre(f.vence, h) : 0 }));
}

// Lo que más se vendió en el período: productos anotados en el local y vendidos por las tiendas (a lo que nos pagan)
export async function masVendidos(empresa, desde, hasta) {
  return (await sql(`select p.id, p.descripcion nombre, sum(x.cantidad)::int unidades, sum(x.monto) monto, case when bool_and(x.costo is not null) then sum(x.monto - x.costo) end ganancia
    from (select l.producto_id, l.cantidad, l.cantidad * l.precio monto, nullif(l.costo_total, 0) costo from inv_venta_lineas l join inv_documentos d on d.id = l.documento_id
            where d.empresa_id = $1 and d.tipo = 'venta' and d.anulado_en is null and d.fecha between $2 and $3
          union all
          select l.producto_id, -r.cantidad, -r.valor, -case when r.bueno then nullif(r.costo_total, 0) else 0 end from venta_devolucion_lineas r join venta_devoluciones x on x.id = r.devolucion_id join inv_venta_lineas l on l.id = r.linea_id
            where x.empresa_id = $1 and x.anulada_en is null and x.fecha between $2 and $3
          union all
          select l.producto_id, l.cantidad, l.cantidad * l.precio_pactado, l.cantidad * nullif(e.costo_unitario, 0) from consig_venta_lineas l join consig_ventas v on v.id = l.venta_id
            join consig_entrega_lineas e on e.id = l.linea_id where v.empresa_id = $1 and v.estado = 'aprobado' and v.fecha between $2 and $3) x
    join productos p on p.id = x.producto_id group by p.id having sum(x.cantidad) > 0 order by 3 desc, 4 desc, 2`, [empresa, desde, hasta])).map(x => ({ ...x, monto: n(x.monto), ganancia: x.ganancia === null ? null : n(x.ganancia) }));
}

// Mercancía que se dañó, se perdió o se usó, a costo. No se resta de la utilidad: se muestra aparte.
export async function perdidas(empresa, desde, hasta) {
  const [r] = await sql(`select coalesce(-sum(m.valor), 0) valor, count(distinct d.id)::int n from inv_documentos d join inv_movimientos m on m.documento_id = d.id
    where d.empresa_id = $1 and d.tipo = 'ajuste' and d.anulado_en is null and d.motivo <> 'Devolución al proveedor' and d.fecha between $2 and $3`, [empresa, desde, hasta]);
  return { valor: n(r.valor), n: r.n };
}

// Mercancía en las tiendas de consignación, por producto
export async function mercanciaEnTiendas(empresa) {
  const productos = (await sql(`select p.descripcion nombre, sum(l.disponible)::int disponible, sum(l.entregado)::int entregado, sum(l.disponible * l.precio_pactado) valor, sum(l.disponible * e.costo_unitario) costo
    from v_consig_lineas l join consig_entrega_lineas e on e.id = l.linea_id join productos p on p.id = l.producto_id where l.empresa_id = $1 group by p.id, p.descripcion order by p.descripcion`, [empresa]))
    .map(p => ({ ...p, valor: n(p.valor), costo: n(p.costo), estado: p.disponible <= 0 ? 'agotado' : p.disponible * 3 <= p.entregado ? 'pocas' : 'disponible' }));
  return { productos, unidades: productos.reduce((s, p) => s + p.disponible, 0), valor: productos.reduce((s, p) => s + p.valor, 0), costo: productos.reduce((s, p) => s + p.costo, 0) };
}
