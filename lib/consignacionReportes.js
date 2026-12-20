import 'server-only';
import { sql } from './db';
import { enlaceDoc, ESTADO_FISICO, estadoLiq, numeroDoc } from './consignacion';
import { hoy } from './fechas';

// ───────── Etapa 4: tablero y reportes gerenciales de consignación ─────────
// Cada reporte se usa en la pantalla (/consignacion/reportes) y en el Excel (/api/exportar?tipo=consig_reporte),
// así los dos muestran exactamente lo mismo.

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Filtros comunes leídos de la URL: fechas, empresa, consignatario, estado y texto
export function leerFiltros(sp, ids) {
  const h = hoy();
  const desde = FECHA.test(sp.desde ?? '') ? sp.desde : `${h.slice(0, 4)}-01-01`;
  const hasta = FECHA.test(sp.hasta ?? '') ? sp.hasta : h;
  const empresa = ids.includes(sp.e) ? sp.e : null;
  return {
    desde, hasta: hasta < desde ? desde : hasta,
    empresa, ids: empresa ? [empresa] : ids,
    c: UUID.test(sp.c ?? '') ? sp.c : null,
    estado: typeof sp.estado === 'string' && sp.estado.length < 40 ? sp.estado : '',
    q: typeof sp.q === 'string' ? sp.q.trim().slice(0, 60) : '',
  };
}

// Valor que nos corresponde por una línea de venta: precio pactado, o venta menos la comisión de la tienda.
// Si la línea ya se liquidó, manda el modelo con que se liquidó.
const INGRESO = `case when coalesce(lq.modelo, c.modelo) = 'comision'
    then (vl.cantidad * vl.precio_venta - vl.descuento) * (1 - coalesce(lq.comision_pct, c.comision_pct, 0) / 100)
    else vl.cantidad * vl.precio_pactado end`;
const LINEAS_VENTA = `from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id join consignatarios c on c.id = v.consignatario_id
    join consig_entrega_lineas l on l.id = vl.linea_id join productos p on p.id = vl.producto_id
    left join consig_liquidaciones lq on lq.id = vl.liquidacion_id`;

const ESTADOS_RV = { aprobado: 'Aprobadas', reportado: 'Por aprobar', rechazado: 'Rechazadas', anulado: 'Anuladas' };

export const REPORTES = {
  mercancia: {
    titulo: 'Mercancía consignada',
    descripcion: 'Cada línea entregada en el período y qué pasó con ella: vendido, devuelto, ajustado y lo que sigue en la tienda.',
    fechas: 'fecha de la entrega', estados: { '': 'Vigentes', autorizada: 'Sin confirmar recepción', recibida: 'Recibidas', anulada: 'Anuladas' },
    columnas: [['Entrega', 'doc', 'doc'], ['Fecha', 'fecha', 'fecha'], ['Consignatario', 'consignatario'], ['Producto', 'producto'],
      ['Entregado', 'entregado', 'num', true], ['Vendido', 'vendido', 'num', true], ['Devuelto', 'devuelto', 'num', true], ['Ajustado', 'ajustado', 'num', true],
      ['Disponible', 'disponible', 'num', true], ['Precio pactado', 'precio_pactado', 'cop'], ['Valor entregado', 'valor_entregado', 'cop', true],
      ['Valor disponible', 'valor_disponible', 'cop', true]],
    async filas(f) {
      const r = await sql(`select e.id, e.numero, e.fecha, e.estado, c.codigo || ' · ' || c.nombre consignatario, p.codigo || ' · ' || p.descripcion producto,
          l.cantidad entregado, l.precio_pactado, l.cantidad * l.precio_pactado valor_entregado,
          coalesce(-sum(k.cantidad) filter (where k.tipo = 'venta'), 0)::int vendido,
          coalesce(-sum(k.cantidad) filter (where k.tipo = 'devolucion'), 0)::int devuelto,
          coalesce(sum(k.cantidad) filter (where k.tipo in ('ajuste', 'reversion')), 0)::int ajustado,
          coalesce(sum(k.cantidad), 0)::int disponible
        from consig_entrega_lineas l join consig_entregas e on e.id = l.entrega_id join consignatarios c on c.id = e.consignatario_id
        join productos p on p.id = l.producto_id left join consig_kardex k on k.linea_id = l.id
        where e.empresa_id = any($1) and e.fecha between $2 and $3 and ($4::uuid is null or e.consignatario_id = $4)
          and (case when $5 = '' then e.estado in ('autorizada', 'recibida') else e.estado = $5 end)
        group by e.id, c.id, p.id, l.id order by e.fecha, e.numero, l.orden`, [f.ids, f.desde, f.hasta, f.c, f.estado]);
      return r.map(x => ({ ...x, doc: numeroDoc('ENT', x.numero), doc_href: `/consignacion/entregas/${x.id}`, valor_disponible: x.disponible * x.precio_pactado }));
    },
  },

  inventario: {
    titulo: 'Inventario disponible por consignatario',
    descripcion: 'Lo que cada tienda tiene hoy, por producto. “Comprometido” son ventas reportadas y devoluciones registradas que aún no revisamos.',
    columnas: [['Consignatario', 'consignatario'], ['Producto', 'producto'], ['En la tienda', 'disponible', 'num', true],
      ['Comprometido', 'comprometido', 'num', true], ['Libre', 'libre', 'num', true], ['Valor pactado', 'valor_pactado', 'cop', true],
      ['Valor a costo', 'valor_costo', 'cop', true], ['Seriales', 'seriales']],
    async filas(f) {
      return sql(`select c.codigo || ' · ' || c.nombre consignatario, p.codigo || ' · ' || p.descripcion producto,
          sum(v.disponible)::int disponible, sum(v.venta_pendiente + v.devolucion_pendiente)::int comprometido,
          sum(v.disponible - v.venta_pendiente - v.devolucion_pendiente)::int libre,
          sum(v.disponible * v.precio_pactado) valor_pactado, sum(v.disponible * v.costo_unitario) valor_costo,
          (select string_agg(s, ', ' order by s) from v_consig_lineas v2, unnest(v2.seriales) s
             where v2.consignatario_id = c.id and v2.producto_id = p.id and v2.disponible > 0
               and s not in (select serial from v_consig_seriales_usados u where u.linea_id = v2.linea_id)) seriales
        from v_consig_lineas v join consignatarios c on c.id = v.consignatario_id join productos p on p.id = v.producto_id
        where v.empresa_id = any($1) and ($2::uuid is null or v.consignatario_id = $2) and v.disponible > 0
        group by c.id, p.id order by c.nombre, p.descripcion`, [f.ids, f.c]);
    },
  },

  ventas_consignatario: {
    titulo: 'Ventas por consignatario',
    descripcion: 'Lo que vendió cada tienda en el período. “Nos corresponde” es el precio pactado, o la venta menos su comisión.',
    fechas: 'fecha del reporte de venta', estados: ESTADOS_RV, estadoInicial: 'aprobado',
    columnas: [['Consignatario', 'consignatario'], ['Reportes', 'reportes', 'num', true], ['Unidades', 'unidades', 'num', true],
      ['Venta de la tienda', 'bruta', 'cop', true], ['Nos corresponde', 'ingreso', 'cop', true], ['Liquidado', 'liquidado', 'cop', true],
      ['Por liquidar', 'por_liquidar', 'cop', true], ['Costo', 'costo', 'cop', true]],
    async filas(f) {
      return sql(`select c.codigo || ' · ' || c.nombre consignatario, count(distinct v.id)::int reportes, sum(vl.cantidad)::int unidades,
          sum(vl.cantidad * vl.precio_venta - vl.descuento) bruta, sum(${INGRESO}) ingreso,
          coalesce(sum(${INGRESO}) filter (where vl.liquidacion_id is not null), 0) liquidado,
          coalesce(sum(${INGRESO}) filter (where vl.liquidacion_id is null), 0) por_liquidar,
          sum(vl.cantidad * l.costo_unitario) costo
        ${LINEAS_VENTA}
        where v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4) and v.estado = $5
        group by c.id order by bruta desc`, [f.ids, f.desde, f.hasta, f.c, f.estado || 'aprobado']);
    },
  },

  ventas_producto: {
    titulo: 'Ventas por producto',
    descripcion: 'Qué productos se venden más en las tiendas y a qué precio promedio.',
    fechas: 'fecha del reporte de venta', estados: ESTADOS_RV, estadoInicial: 'aprobado',
    columnas: [['Producto', 'producto'], ['Tiendas', 'tiendas', 'num'], ['Unidades', 'unidades', 'num', true], ['Precio promedio', 'promedio', 'cop'],
      ['Venta de la tienda', 'bruta', 'cop', true], ['Nos corresponde', 'ingreso', 'cop', true], ['Costo', 'costo', 'cop', true]],
    async filas(f) {
      const r = await sql(`select p.codigo || ' · ' || p.descripcion producto, count(distinct v.consignatario_id)::int tiendas, sum(vl.cantidad)::int unidades,
          sum(vl.cantidad * vl.precio_venta - vl.descuento) bruta, sum(${INGRESO}) ingreso, sum(vl.cantidad * l.costo_unitario) costo
        ${LINEAS_VENTA}
        where v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4) and v.estado = $5
        group by p.id order by unidades desc, bruta desc`, [f.ids, f.desde, f.hasta, f.c, f.estado || 'aprobado']);
      return r.map(x => ({ ...x, promedio: x.unidades ? x.bruta / x.unidades : 0 }));
    },
  },

  devoluciones: {
    titulo: 'Devoluciones',
    descripcion: 'Mercancía que volvió de las tiendas, con su motivo y el estado físico en que llegó.',
    fechas: 'fecha de la devolución', estados: { '': 'Vigentes', registrada: 'Por recibir', recibida: 'Recibidas', anulada: 'Anuladas' },
    columnas: [['Devolución', 'doc', 'doc'], ['Fecha', 'fecha', 'fecha'], ['Estado', 'estado_txt'], ['Consignatario', 'consignatario'], ['Producto', 'producto'],
      ['Cantidad', 'cantidad', 'num', true], ['Estado físico', 'fisico'], ['Motivo', 'motivo'], ['Nota', 'nota'], ['Valor pactado', 'valor', 'cop', true]],
    async filas(f) {
      const r = await sql(`select d.id, d.numero, d.fecha, d.estado, d.motivo, c.codigo || ' · ' || c.nombre consignatario, p.codigo || ' · ' || p.descripcion producto,
          dl.cantidad, dl.estado_fisico, dl.nota, dl.cantidad * l.precio_pactado valor
        from consig_devolucion_lineas dl join consig_devoluciones d on d.id = dl.devolucion_id join consignatarios c on c.id = d.consignatario_id
        join productos p on p.id = dl.producto_id join consig_entrega_lineas l on l.id = dl.linea_id
        where d.empresa_id = any($1) and d.fecha between $2 and $3 and ($4::uuid is null or d.consignatario_id = $4)
          and (case when $5 = '' then d.estado <> 'anulada' else d.estado = $5 end)
        order by d.fecha, d.numero`, [f.ids, f.desde, f.hasta, f.c, f.estado]);
      const EST = { registrada: 'Por recibir', recibida: 'Recibida', anulada: 'Anulada' };
      return r.map(x => ({ ...x, doc: numeroDoc('DEV', x.numero), doc_href: `/consignacion/doc/dev/${x.id}`, estado_txt: EST[x.estado], fisico: ESTADO_FISICO[x.estado_fisico] }));
    },
  },

  liquidaciones: {
    titulo: 'Liquidaciones',
    descripcion: 'Liquidaciones emitidas en el período con lo pagado y el saldo de cada una.',
    fechas: 'fecha de la liquidación', estados: { '': 'Vigentes', 'Por pagar': 'Por pagar', Abonada: 'Abonadas', Vencida: 'Vencidas', Pagada: 'Pagadas', Anulada: 'Anuladas' },
    columnas: [['Liquidación', 'doc', 'doc'], ['Fecha', 'fecha', 'fecha'], ['Vence', 'vence', 'fecha'], ['Consignatario', 'consignatario'], ['Modelo', 'modelo_txt'],
      ['Unidades', 'unidades', 'num', true], ['Venta tienda', 'venta_bruta', 'cop', true], ['Comisión', 'comision', 'cop', true], ['Subtotal', 'subtotal', 'cop', true],
      ['IVA', 'iva', 'cop', true], ['Retención', 'retencion', 'cop', true], ['Total', 'total', 'cop', true], ['Pagado', 'pagado', 'cop', true],
      ['Saldo', 'saldo', 'cop', true], ['Estado', 'estado_txt']],
    async filas(f) {
      const r = await sql(`select l.*, c.codigo || ' · ' || c.nombre consignatario
        from v_consig_liquidaciones l join consignatarios c on c.id = l.consignatario_id
        where l.empresa_id = any($1) and l.fecha between $2 and $3 and ($4::uuid is null or l.consignatario_id = $4)
        order by l.fecha, l.numero`, [f.ids, f.desde, f.hasta, f.c]);
      const h = hoy();
      return r.map(x => ({ ...x, doc: numeroDoc('LIQ', x.numero), doc_href: `/consignacion/doc/liq/${x.id}`, estado_txt: estadoLiq(x, h)[0],
        modelo_txt: x.modelo === 'comision' ? `Comisión ${Number(x.comision_pct)}%` : 'Precio pactado',
        ...(x.estado === 'anulada' ? { pagado: 0, saldo: 0 } : {}) }))
        .filter(x => (f.estado ? x.estado_txt === f.estado : x.estado !== 'anulada'));
    },
  },

  cartera: {
    titulo: 'Cartera por antigüedad',
    descripcion: 'Saldo que nos deben hoy, por días de vencido. El saldo a favor son pagos verificados que aún no cubren ninguna liquidación.',
    columnas: [['Consignatario', 'consignatario'], ['Por vencer', 'por_vencer', 'cop', true], ['1 a 30 días', 'd30', 'cop', true], ['31 a 60', 'd60', 'cop', true],
      ['61 a 90', 'd90', 'cop', true], ['Más de 90', 'mas90', 'cop', true], ['Total', 'total', 'cop', true], ['A favor de la tienda', 'a_favor', 'cop', true],
      ['Neto', 'neto', 'cop', true]],
    async filas(f) {
      const r = await sql(`with s as (
          select l.consignatario_id, l.saldo, (now() at time zone 'America/Bogota')::date - l.vence dias
          from v_consig_liquidaciones l where l.estado = 'emitida' and l.saldo > 0.5)
        select c.codigo || ' · ' || c.nombre consignatario,
          coalesce(sum(s.saldo) filter (where s.dias <= 0), 0) por_vencer,
          coalesce(sum(s.saldo) filter (where s.dias between 1 and 30), 0) d30,
          coalesce(sum(s.saldo) filter (where s.dias between 31 and 60), 0) d60,
          coalesce(sum(s.saldo) filter (where s.dias between 61 and 90), 0) d90,
          coalesce(sum(s.saldo) filter (where s.dias > 90), 0) mas90,
          coalesce(sum(s.saldo), 0) total,
          coalesce((select sum(sin_aplicar) from v_consig_recaudos r where r.consignatario_id = c.id and r.estado = 'verificado'), 0) a_favor
        from consignatarios c left join s on s.consignatario_id = c.id
        where c.empresa_id = any($1) and ($2::uuid is null or c.id = $2)
        group by c.id order by total desc, c.nombre`, [f.ids, f.c]);
      return r.filter(x => x.total > 0 || x.a_favor > 0).map(x => ({ ...x, neto: x.total - x.a_favor }));
    },
  },

  rentabilidad: {
    titulo: 'Rentabilidad',
    descripcion: 'Ventas aprobadas del período: lo que nos corresponde menos el costo de la mercancía, por consignatario y producto.',
    fechas: 'fecha del reporte de venta',
    columnas: [['Consignatario', 'consignatario'], ['Producto', 'producto'], ['Unidades', 'unidades', 'num', true], ['Nos corresponde', 'ingreso', 'cop', true],
      ['Costo', 'costo', 'cop', true], ['Margen', 'margen', 'cop', true], ['Margen %', 'pct', 'pct']],
    async filas(f) {
      const r = await sql(`select c.codigo || ' · ' || c.nombre consignatario, p.codigo || ' · ' || p.descripcion producto, sum(vl.cantidad)::int unidades,
          sum(${INGRESO}) ingreso, sum(vl.cantidad * l.costo_unitario) costo
        ${LINEAS_VENTA}
        where v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4) and v.estado = 'aprobado'
        group by c.id, p.id order by c.nombre, sum(${INGRESO}) - sum(vl.cantidad * l.costo_unitario) desc`, [f.ids, f.desde, f.hasta, f.c]);
      return r.map(x => ({ ...x, margen: x.ingreso - x.costo, pct: x.ingreso ? (x.ingreso - x.costo) / x.ingreso * 100 : null }));
    },
    pie: filas => {
      const i = filas.reduce((s, x) => s + x.ingreso, 0), c = filas.reduce((s, x) => s + x.costo, 0);
      return { pct: i ? (i - c) / i * 100 : null };
    },
  },

  kardex: {
    titulo: 'Historial de movimientos (kardex)',
    descripcion: 'Cada entrada y salida de mercancía en las tiendas, con el documento que la originó y el saldo después del movimiento. Busca por producto, documento o serial para rastrear una unidad.',
    fechas: 'fecha del movimiento', buscar: 'Producto, documento o serial',
    estados: { '': 'Todos', entrega: 'Entregas', venta: 'Ventas', devolucion: 'Devoluciones', ajuste: 'Ajustes', reversion: 'Reversiones' },
    columnas: [['Fecha', 'fecha', 'fecha'], ['Documento', 'doc', 'doc'], ['Movimiento', 'tipo_txt'], ['Consignatario', 'consignatario'], ['Producto', 'producto'],
      ['Entrega', 'entrega'], ['Cantidad', 'cantidad', 'num'], ['Saldo', 'saldo', 'num'], ['Seriales', 'seriales'], ['Nota', 'nota']],
    async filas(f) {
      // Seriales de cada movimiento: los de la entrega, o los que lleva la línea del documento (venta, devolución o conteo)
      const r = await sql(`select * from (
          select k.*, c.codigo || ' · ' || c.nombre consignatario, p.codigo || ' · ' || p.descripcion producto, p.codigo pcod, p.descripcion pdesc,
            'ENT-' || lpad(e.numero::text, 4, '0') entrega,
            case k.tipo when 'entrega' then l.seriales
              when 'venta' then (select array_agg(s) from consig_venta_lineas x, unnest(x.seriales) s where x.venta_id = k.doc_id and x.linea_id = k.linea_id)
              when 'devolucion' then (select array_agg(s) from consig_devolucion_lineas x, unnest(x.seriales) s where x.devolucion_id = k.doc_id and x.linea_id = k.linea_id)
              when 'ajuste' then (select array_agg(s) from consig_conciliacion_lineas x, unnest(x.seriales) s where x.conciliacion_id = k.doc_id and x.linea_id = k.linea_id)
            end seriales,
            sum(k.cantidad) over (partition by k.consignatario_id, k.producto_id order by k.fecha, k.id) saldo
          from consig_kardex k join consignatarios c on c.id = k.consignatario_id join productos p on p.id = k.producto_id
          join consig_entrega_lineas l on l.id = k.linea_id join consig_entregas e on e.id = l.entrega_id
          where k.empresa_id = any($1) and ($4::uuid is null or k.consignatario_id = $4)) x
        where x.fecha between $2 and $3 and ($5 = '' or x.tipo = $5)
          and ($6 = '' or x.pcod ilike '%' || $6 || '%' or x.pdesc ilike '%' || $6 || '%' or x.documento ilike '%' || $6 || '%'
               or exists (select 1 from unnest(x.seriales) s where s ilike '%' || $6 || '%'))
        order by x.fecha, x.id`, [f.ids, f.desde, f.hasta, f.c, f.estado, f.q]);
      const T = { entrega: 'Entrega', venta: 'Venta', devolucion: 'Devolución', ajuste: 'Ajuste', reversion: 'Reversión' };
      return r.map(x => ({ ...x, doc: x.documento, doc_href: enlaceDoc(x.documento, x.doc_id), tipo_txt: T[x.tipo], saldo: Number(x.saldo),
        seriales: x.seriales?.join(', ') ?? '' }));
    },
  },

  diferencias: {
    titulo: 'Diferencias de inventario y ajustes',
    descripcion: 'Faltantes y sobrantes encontrados en los conteos físicos, y cómo se trataron: ajuste que asumimos o cobro a la tienda.',
    fechas: 'fecha del conteo', estados: { '': 'Vigentes', abierta: 'Por autorizar', autorizada: 'Autorizadas', anulada: 'Anuladas' },
    columnas: [['Conteo', 'doc', 'doc'], ['Fecha', 'fecha', 'fecha'], ['Estado', 'estado_txt'], ['Consignatario', 'consignatario'], ['Producto', 'producto'],
      ['Sistema', 'esperado', 'num', true], ['Contado', 'fisico', 'num', true], ['Diferencia', 'diferencia', 'num', true], ['Tratamiento', 'trat'],
      ['Valor pactado', 'valor', 'cop', true], ['Valor a costo', 'valor_costo', 'cop', true], ['Nota', 'nota']],
    async filas(f) {
      const r = await sql(`select a.id, a.numero, a.fecha, a.estado, c.codigo || ' · ' || c.nombre consignatario, p.codigo || ' · ' || p.descripcion producto,
          cl.esperado, cl.fisico, cl.diferencia, cl.tratamiento, cl.nota, cl.diferencia * l.precio_pactado valor, cl.diferencia * l.costo_unitario valor_costo
        from consig_conciliacion_lineas cl join consig_conciliaciones a on a.id = cl.conciliacion_id join consignatarios c on c.id = a.consignatario_id
        join productos p on p.id = cl.producto_id join consig_entrega_lineas l on l.id = cl.linea_id
        where a.empresa_id = any($1) and a.fecha between $2 and $3 and ($4::uuid is null or a.consignatario_id = $4) and cl.diferencia <> 0
          and (case when $5 = '' then a.estado <> 'anulada' else a.estado = $5 end)
        order by a.fecha, a.numero`, [f.ids, f.desde, f.hasta, f.c, f.estado]);
      const EST = { abierta: 'Por autorizar', autorizada: 'Autorizada', anulada: 'Anulada' };
      return r.map(x => ({ ...x, doc: numeroDoc('AJ', x.numero), doc_href: `/consignacion/doc/aj/${x.id}`, estado_txt: EST[x.estado],
        trat: x.diferencia > 0 ? 'Sobrante' : x.tratamiento === 'cobro' ? 'Se cobra a la tienda' : 'Ajuste (lo asumimos)' }));
    },
  },
};

// Totales de las columnas que se suman
export function totales(rep, filas) {
  const t = {};
  for (const [, k, , suma] of rep.columnas) if (suma) t[k] = filas.reduce((s, x) => s + (Number(x[k]) || 0), 0);
  return { ...t, ...(rep.pie ? rep.pie(filas) : {}) };
}

// ───────── Tablero ─────────
export async function tablero(f) {
  const p = [f.ids, f.desde, f.hasta, f.c];
  const [periodo, actual, dinero, porMes, porTienda, porProducto, pendientes] = await Promise.all([
    sql(`select
        coalesce((select sum(k.cantidad) from consig_kardex k where k.tipo = 'entrega' and k.empresa_id = any($1) and k.fecha between $2 and $3 and ($4::uuid is null or k.consignatario_id = $4)), 0)::int und_entregadas,
        coalesce((select sum(k.cantidad * l.precio_pactado) from consig_kardex k join consig_entrega_lineas l on l.id = k.linea_id
                  where k.tipo = 'entrega' and k.empresa_id = any($1) and k.fecha between $2 and $3 and ($4::uuid is null or k.consignatario_id = $4)), 0) valor_entregado,
        coalesce((select -sum(k.cantidad) from consig_kardex k where k.tipo = 'devolucion' and k.empresa_id = any($1) and k.fecha between $2 and $3 and ($4::uuid is null or k.consignatario_id = $4)), 0)::int und_devueltas,
        coalesce((select sum(vl.cantidad) ${LINEAS_VENTA} where v.estado = 'aprobado' and v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4)), 0)::int und_vendidas,
        coalesce((select sum(vl.cantidad * vl.precio_venta - vl.descuento) ${LINEAS_VENTA} where v.estado = 'aprobado' and v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4)), 0) venta_bruta,
        coalesce((select sum(${INGRESO}) ${LINEAS_VENTA} where v.estado = 'aprobado' and v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4)), 0) ingreso,
        coalesce((select sum(vl.cantidad * l.costo_unitario) ${LINEAS_VENTA} where v.estado = 'aprobado' and v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4)), 0) costo,
        coalesce((select sum(r.monto) from consig_recaudos r where r.estado = 'verificado' and r.empresa_id = any($1) and r.fecha between $2 and $3 and ($4::uuid is null or r.consignatario_id = $4)), 0) recaudado`, p),
    sql(`select coalesce(sum(disponible), 0)::int und, coalesce(sum(disponible * precio_pactado), 0) valor_pactado, coalesce(sum(disponible * costo_unitario), 0) valor_costo,
        count(distinct consignatario_id) filter (where disponible > 0)::int tiendas
      from v_consig_lineas where empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2)`, [f.ids, f.c]),
    sql(`select
        coalesce((select sum(saldo) from v_consig_liquidaciones where estado = 'emitida' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2)), 0) cartera,
        coalesce((select sum(saldo) from v_consig_liquidaciones where estado = 'emitida' and saldo > 0.5 and vence < (now() at time zone 'America/Bogota')::date and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2)), 0) vencido,
        coalesce((select count(*) from v_consig_liquidaciones where estado = 'emitida' and saldo > 0.5 and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2)), 0)::int liq_pendientes,
        coalesce((select sum(${INGRESO}) ${LINEAS_VENTA} where v.estado = 'aprobado' and vl.liquidacion_id is null and v.empresa_id = any($1) and ($2::uuid is null or v.consignatario_id = $2)), 0) por_liquidar,
        coalesce((select sum(monto) from consig_recaudos where estado = 'reportado' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2)), 0) por_verificar,
        (select count(*) from consignatarios where activo and empresa_id = any($1) and ($2::uuid is null or id = $2))::int activos`, [f.ids, f.c]),
    sql(`select to_char(v.fecha, 'YYYY-MM') mes, sum(vl.cantidad)::int unidades, sum(vl.cantidad * vl.precio_venta - vl.descuento) bruta, sum(${INGRESO}) ingreso
      ${LINEAS_VENTA} where v.estado = 'aprobado' and v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4)
      group by 1 order by 1`, p),
    sql(`select c.id, c.codigo, c.nombre, sum(vl.cantidad)::int unidades, sum(${INGRESO}) ingreso
      ${LINEAS_VENTA} where v.estado = 'aprobado' and v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4)
      group by c.id order by ingreso desc limit 8`, p),
    sql(`select p.codigo, p.descripcion, sum(vl.cantidad)::int unidades, sum(${INGRESO}) ingreso
      ${LINEAS_VENTA} where v.estado = 'aprobado' and v.empresa_id = any($1) and v.fecha between $2 and $3 and ($4::uuid is null or v.consignatario_id = $4)
      group by p.id order by unidades desc, ingreso desc limit 8`, p),
    sql(`select
        (select count(*) from consig_entregas where estado = 'borrador' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2))::int ent_borrador,
        (select count(*) from consig_entregas where estado = 'autorizada' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2))::int ent_sin_recibir,
        (select count(*) from consig_ventas where estado = 'reportado' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2))::int ventas,
        (select count(*) from consig_devoluciones where estado = 'registrada' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2))::int devoluciones,
        (select count(*) from consig_conciliaciones where estado = 'abierta' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2))::int conteos,
        (select count(*) from consig_recaudos where estado = 'reportado' and empresa_id = any($1) and ($2::uuid is null or consignatario_id = $2))::int pagos`, [f.ids, f.c]),
  ]);
  // Todos los meses del período, aunque no tengan ventas (máximo los últimos 24)
  const meses = [];
  for (let m = f.desde.slice(0, 7); m <= f.hasta.slice(0, 7); ) {
    meses.push(m);
    const [a, n] = m.split('-').map(Number);
    m = n === 12 ? `${a + 1}-01` : `${a}-${String(n + 1).padStart(2, '0')}`;
  }
  const idx = Object.fromEntries(porMes.map(x => [x.mes, x]));
  return {
    periodo: periodo[0], actual: actual[0], dinero: dinero[0], pendientes: pendientes[0], porTienda, porProducto,
    porMes: meses.slice(-24).map(m => idx[m] ?? { mes: m, unidades: 0, bruta: 0, ingreso: 0 }),
  };
}
