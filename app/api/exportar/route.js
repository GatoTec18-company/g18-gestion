import { sql } from '@/lib/db';
import { contextoAccion, SinPermiso } from '@/lib/sesion';
import { mesActual } from '@/lib/fechas';
import { flujoPorMes, GRUPOS } from '@/lib/reportes';
import { resumenMes } from '@/lib/resumenMes';
import { mesVecino } from '@/lib/formato';
import { debemos, nosDeben } from '@/lib/saldos';
import { GRUPOS_OPERACION, utilidadPorMes } from '@/lib/utilidad';
import { bodega, ESTADO_BODEGA } from '@/lib/inventario';
import { leerFiltros, REPORTES, totales } from '@/lib/consignacionReportes';

export const dynamic = 'force-dynamic';

// Archivo CSV que Excel abre directo: separador ";" y tildes (UTF-8 con BOM)
function csv(secciones) {
  const celda = v => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',');
    const s = String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + secciones.map(({ titulo, columnas, filas }) =>
    [titulo ? celda(titulo) : null, columnas.map(c => celda(c[0])).join(';'),
     ...filas.map(f => columnas.map(c => celda(typeof c[1] === 'function' ? c[1](f) : f[c[1]])).join(';'))]
      .filter(x => x !== null).join('\r\n')).join('\r\n\r\n');
}

const TIPOS = {
  async inventario(ctx) {
    const costos = ctx.puede('inventario_costos');
    return { permiso: ctx.puede('inventario') ? 'inventario' : 'inventario_ver', nombre: 'inventario', secciones: [{ columnas: [
      ['Código', p => `\t${p.codigo}`], ['Descripción', 'descripcion'], ['Referencia', 'referencia'], ['Estado', p => ESTADO_BODEGA[p.estado][0]], ['Hay en la bodega', p => (p.estado === 'sin' ? null : p.existencias)],
      ['Avisar con', 'minimo'], ['En tiendas', 'en_tiendas'], ...(costos ? [['Costo por unidad', p => p.costo ?? (p.falta_costo ? null : p.costo_ref)], ['Valor a costo', p => Number(p.valor)]] : []),
      ['Precio de venta', 'precio_ref'], ['Seriales', p => (p.seriales ?? []).join(', ')]], filas: (await bodega(ctx.empresaId)).filter(p => p.activo) }] };
  },
  async libro(ctx, mes) {
    const filas = await sql(`select m.fecha, m.tipo, m.clase, c.nombre cuenta, m.concepto, b.codigo bolsillo, cg.nombre categoria,
        t.nombre tercero, g.concepto gasto_fijo, cr.entidad credito, p.numero pedido, m.monto
      from movimientos m join cuentas c on c.id = m.cuenta_id left join bolsillos b on b.id = m.bolsillo_id
      left join categorias_gasto cg on cg.id = m.categoria_id left join terceros t on t.id = m.tercero_id
      left join gastos_fijos g on g.id = m.gasto_fijo_id left join creditos cr on cr.id = m.credito_id left join pedidos p on p.id = m.pedido_id
      where m.empresa_id = $1 and to_char(m.fecha, 'YYYY-MM') = $2 order by m.fecha, m.creado_en`, [ctx.empresaId, mes]);
    return { permiso: 'libro', nombre: `libro_diario_${mes}`, secciones: [{ columnas: [
      ['Fecha', 'fecha'], ['Tipo', 'tipo'], ['Clase', 'clase'], ['Cuenta', 'cuenta'], ['Concepto', 'concepto'], ['Bolsillo', 'bolsillo'],
      ['Categoría', 'categoria'], ['Proveedor/cliente', 'tercero'], ['Gasto fijo', 'gasto_fijo'], ['Crédito', 'credito'], ['Pedido', 'pedido'],
      ['Ingreso', f => f.tipo === 'ingreso' ? f.monto : null], ['Egreso', f => f.tipo === 'egreso' ? f.monto : null]], filas }] };
  },
  async reporte(ctx, mes) {
    const filas = await flujoPorMes(ctx.empresaId, mesVecino(mes, -5), mes);
    const conceptos = [['Ventas', f => f.ventas], ...GRUPOS.map(g => [g, f => f.porGrupo[g]]), ['Total egresos', f => f.egresos], ['Diferencia', f => f.flujo]];
    return { permiso: 'reportes', nombre: `a_donde_se_fue_la_plata_${mes}`, secciones: [{
      columnas: [['Concepto', 0], ...filas.map((f, i) => [f.mes, x => x[1](filas[i])])],
      filas: conceptos }] };
  },
  async saldos(ctx) {
    const [aFavor, deudas] = await Promise.all([nosDeben(ctx), debemos(ctx)]);
    const nombre = Object.fromEntries(ctx.usuario.empresas.map(e => [e.id, e.nombre]));
    const columnas = [['Quién', 'quien'], ['Detalle', 'detalle'], ['Empresa', x => nombre[x.empresa_id] ?? 'Compartido'], ['Fecha de pago', 'vence'], ['Días de atraso', 'dias'], ['Valor', 'monto']];
    return { permiso: 'cartera', nombre: 'me_deben_y_debo', secciones: [{ titulo: 'ME DEBEN', columnas, filas: aFavor.cartera }, { titulo: 'PRÉSTAMOS POR COBRAR', columnas, filas: aFavor.prestamos }, { titulo: 'DEBO PAGAR (solo lo anotado)', columnas, filas: deudas.lista },
      { titulo: 'PAGOS A PROVEEDORES SIN LA COMPRA ANOTADA', columnas: [['Proveedor', 'nombre'], ['Empresa', 'empresa'], ['Valor', 'monto']], filas: deudas.sinCompra }] };
  },
  async utilidad(ctx, mes) {
    const { meses } = await utilidadPorMes(ctx.empresasCon('reportes'), mesVecino(mes, -5), mes);
    const conceptos = [['Mostrador', r => r.mostrador], ['Financiadas', r => r.financiada], ['Pedidos entregados', r => r.pedido], ['Consignación', r => r.consignacion], ['Devoluciones de clientes', r => -r.devuelto], ['VENDIDO', r => r.ventas],
      ['Costo conocido de lo vendido', r => -r.costo], ['Vendido sin saber el costo', r => r.sinCosto], ...GRUPOS_OPERACION.map(g => [g, r => -(r.grupos[g] ?? 0)]), ['GASTOS DE OPERACIÓN', r => -r.operacion],
      ['UTILIDAD', r => r.utilidad ?? 'Falta el costo'], ['¿Es estimada?', r => (r.utilidad === null ? '' : r.estimada ? 'Sí' : 'No')], ['Parte de los créditos que pagó deuda', r => r.capital]];
    return { permiso: 'reportes', nombre: `utilidad_${mes}`, secciones: [...meses].reverse().map(m => { const cols = [...m.cada.map(r => [r.nombre, r]), ...(m.cada.length > 1 ? [['Las dos', m.dos]] : [])];
      return { titulo: `${m.mes}${m.enCurso ? ` (hasta ${m.corte})` : ''}`, columnas: [['Concepto', 0], ...cols.map(([t, r]) => [t, x => x[1](r)])], filas: conceptos }; }) };
  },
  async proveedores(ctx) {
    const [saldos, facturas] = await Promise.all([
      sql(`select e.nombre empresa, v.nombre, v.cupo_credito, v.facturado, v.pagado, v.saldo, v.cupo_disponible from v_estado_proveedores v
           join empresas e on e.id = v.empresa_id where v.empresa_id = any($1) and (v.facturado > 0 or v.pagado > 0) order by v.saldo desc`, [ctx.empresasCon('proveedores')]),
      sql(`select e.nombre empresa, f.fecha, t.nombre proveedor, f.numero, f.destino, f.fecha_vencimiento, f.monto, f.observaciones
           from facturas_proveedor f join terceros t on t.id = f.proveedor_id join empresas e on e.id = f.empresa_id where f.empresa_id = any($1) order by f.fecha`, [ctx.empresasCon('proveedores')]),
    ]);
    return { permiso: 'proveedores', nombre: 'proveedores', secciones: [
      { titulo: 'ESTADO DE CUENTA', columnas: [['Empresa', 'empresa'], ['Proveedor', 'nombre'], ['Cupo', 'cupo_credito'], ['Compras', 'facturado'], ['Pagado', 'pagado'], ['Saldo', 'saldo'], ['Cupo libre', 'cupo_disponible']], filas: saldos },
      { titulo: 'FACTURAS', columnas: [['Empresa', 'empresa'], ['Fecha', 'fecha'], ['Proveedor', 'proveedor'], ['Factura', 'numero'], ['Para', 'destino'], ['Vence', 'fecha_vencimiento'], ['Valor', 'monto'], ['Observaciones', 'observaciones']], filas: facturas },
    ] };
  },
  async creditos(ctx) {
    const filas = await sql(`select e.nombre empresa, v.entidad, v.tipo, v.descripcion, v.saldo_inicial, v.fecha_inicial, v.cargos, v.pagado, v.intereses, v.saldo, v.cuota, v.dia_pago, v.activo
      from v_creditos v join empresas e on e.id = v.empresa_id where v.empresa_id = any($1) order by v.activo desc, v.saldo desc`, [ctx.empresasCon('creditos')]);
    return { permiso: 'creditos', nombre: 'creditos_y_bancos', secciones: [{ columnas: [['Empresa', 'empresa'], ['Entidad', 'entidad'], ['Tipo', 'tipo'], ['Descripción', 'descripcion'],
      ['Debía', 'saldo_inicial'], ['A la fecha', 'fecha_inicial'], ['Aumentos', 'cargos'], ['Capital pagado', 'pagado'], ['Intereses pagados', 'intereses'], ['Saldo', 'saldo'],
      ['Cuota', 'cuota'], ['Día de pago', 'dia_pago'], ['Activo', f => f.activo ? 'sí' : 'no']], filas }] };
  },
  async ventas(ctx) {
    const ids = [...new Set([...ctx.empresasCon('cartera'), ...ctx.empresasCon('revision')])];
    const filas = await sql(`select c.*, e.nombre empresa from v_cuentas_por_cobrar c join empresas e on e.id = c.empresa_id
      where c.empresa_id = any($1) order by c.fecha_venta`, [ids]);
    return { permiso: ids.length ? null : 'cartera', nombre: 'ventas_financiadas', secciones: [{ columnas: [['Empresa', 'empresa'], ['Fecha venta', 'fecha_venta'],
      ['Factura', 'numero_factura'], ['Entidad', 'entidad'], ['Producto', 'producto'], ['Cliente', 'cliente'], ['Cédula', 'documento'], ['Vendedor', 'vendedor'],
      ['Referencia', 'referencia'], ['Valor', 'monto'], ['Recibido', 'recibido'], ['Pendiente', 'pendiente'], ['Pago estimado', 'fecha_estimada_pago'],
      ['Pago real', 'fecha_pago_real'], ['Etapa', 'etapa'], ['Estado', 'estado']], filas }] };
  },
  async pedidos(ctx) {
    const filas = await sql(`select v.*, e.nombre empresa from v_pedidos v join empresas e on e.id = v.empresa_id
      where v.empresa_id = any($1) order by v.numero`, [ctx.empresasCon('pedidos')]);
    return { permiso: 'pedidos', nombre: 'pedidos_bajo_encargo', secciones: [{ columnas: [['N°', 'numero'], ['Empresa', 'empresa'], ['Fecha', 'fecha_pedido'],
      ['Producto', 'producto'], ['Cliente', 'cliente'], ['Teléfono', 'telefono'], ['Proveedor', 'proveedor'], ['Entrega estimada', 'fecha_estimada'],
      ['Entregado', 'fecha_entrega_real'], ['Estado', 'estado'], ['Valor', 'valor'], ['Abonado', 'abonado'], ['Saldo', 'saldo'], ['Alerta', 'alerta'],
      ['Observaciones', 'observaciones']], filas }] };
  },
  async clientes(ctx) {
    const filas = await sql(`select t.nombre, t.documento, t.telefono, t.correo, e.nombre empresa,
        (select count(*) from pedidos p where p.cliente_id = t.id) pedidos,
        (select count(*) from ventas v where v.cliente_id = t.id) ventas,
        (select coalesce(sum(total), 0) from ventas v where v.cliente_id = t.id and v.revision <> 'rechazada') total_ventas
      from terceros t join empresas e on e.id = t.empresa_id where t.es_cliente and t.empresa_id = any($1) order by t.nombre`, [ctx.empresasCon('clientes')]);
    return { permiso: 'clientes', nombre: 'clientes', secciones: [{ columnas: [['Cliente', 'nombre'], ['Cédula/NIT', 'documento'], ['Teléfono', 'telefono'],
      ['Correo', 'correo'], ['Empresa', 'empresa'], ['Pedidos', 'pedidos'], ['Ventas financiadas', 'ventas'], ['Total ventas', 'total_ventas']], filas }] };
  },
  async consig_inventario(ctx) {
    const ids = [...new Set(['consignacion_ver', 'consignacion', 'consignacion_autorizar'].flatMap(p => ctx.empresasCon(p)))];
    const filas = await sql(`select c.codigo, c.nombre consignatario, c.ciudad, split_part(em.nombre, ' ', 1) empresa, p.codigo producto_cod, p.descripcion,
        'ENT-' || lpad(e.numero::text, 4, '0') entrega, e.fecha, l.cantidad, sum(k.cantidad)::int disponible, l.costo_unitario, l.precio_pactado, l.precio_sugerido,
        array_to_string(l.seriales, ', ') seriales
      from consig_kardex k join consig_entrega_lineas l on l.id = k.linea_id join consig_entregas e on e.id = l.entrega_id
      join consignatarios c on c.id = k.consignatario_id join productos p on p.id = k.producto_id join empresas em on em.id = k.empresa_id
      where k.empresa_id = any($1) group by c.id, em.nombre, p.id, e.id, l.id having sum(k.cantidad) > 0 order by c.nombre, p.descripcion, e.fecha`, [ids]);
    return { permiso: ids.length ? null : 'consignacion', nombre: 'inventario_consignado', secciones: [{ columnas: [['Código', 'codigo'], ['Consignatario', 'consignatario'],
      ['Ciudad', 'ciudad'], ['Empresa', 'empresa'], ['Código producto', 'producto_cod'], ['Producto', 'descripcion'], ['Entrega', 'entrega'], ['Fecha entrega', 'fecha'],
      ['Entregado', 'cantidad'], ['Disponible', 'disponible'], ['Costo unitario', 'costo_unitario'], ['Precio pactado', 'precio_pactado'],
      ['Valor pactado disponible', f => f.disponible * f.precio_pactado], ['Precio sugerido', 'precio_sugerido'], ['Seriales', 'seriales']], filas }] };
  },
  async consig_ventas(ctx) {
    const ids = [...new Set(['consignacion_ver', 'consignacion', 'consignacion_autorizar'].flatMap(p => ctx.empresasCon(p)))];
    const filas = await sql(`select 'RV-' || lpad(v.numero::text, 4, '0') reporte, v.fecha, v.estado, v.origen, c.codigo, c.nombre consignatario, split_part(em.nombre, ' ', 1) empresa,
        p.codigo producto_cod, p.descripcion, 'ENT-' || lpad(e.numero::text, 4, '0') entrega, vl.cantidad, vl.precio_venta, vl.descuento, vl.impuesto, vl.precio_pactado,
        l.costo_unitario, array_to_string(vl.seriales, ', ') seriales, case when vl.liquidacion_id is null then 'No' else 'Sí' end liquidada
      from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id join consig_entrega_lineas l on l.id = vl.linea_id join consig_entregas e on e.id = l.entrega_id
      join consignatarios c on c.id = v.consignatario_id join productos p on p.id = vl.producto_id join empresas em on em.id = v.empresa_id
      where v.empresa_id = any($1) order by v.fecha desc, v.numero desc`, [ids]);
    return { permiso: ids.length ? null : 'consignacion', nombre: 'ventas_consignacion', secciones: [{ columnas: [['Reporte', 'reporte'], ['Fecha', 'fecha'], ['Estado', 'estado'],
      ['Origen', 'origen'], ['Código', 'codigo'], ['Consignatario', 'consignatario'], ['Empresa', 'empresa'], ['Código producto', 'producto_cod'], ['Producto', 'descripcion'],
      ['Entrega', 'entrega'], ['Cantidad', 'cantidad'], ['Precio venta', 'precio_venta'], ['Descuento', 'descuento'], ['Impuesto', 'impuesto'],
      ['Total venta', f => f.cantidad * f.precio_venta - f.descuento + f.impuesto], ['Precio pactado', 'precio_pactado'], ['Nos debe', f => f.cantidad * f.precio_pactado],
      ['Costo', f => f.cantidad * f.costo_unitario], ['Seriales', 'seriales'], ['Liquidada', 'liquidada']], filas }] };
  },
  async consig_cartera(ctx) {
    const ids = [...new Set(['consignacion_ver', 'consignacion', 'consignacion_autorizar'].flatMap(p => ctx.empresasCon(p)))];
    const filas = await sql(`select 'LIQ-' || lpad(l.numero::text, 4, '0') liquidacion, l.fecha, l.corte, l.vence, c.codigo, c.nombre consignatario, split_part(em.nombre, ' ', 1) empresa,
        l.modelo, l.unidades, l.venta_bruta, l.comision, l.subtotal, l.iva, l.retencion, l.total, l.pagado, l.saldo,
        case when l.saldo <= 0.5 then 'Pagada' when l.vence < (now() at time zone 'America/Bogota')::date then 'Vencida' else 'Por pagar' end estado
      from v_consig_liquidaciones l join consignatarios c on c.id = l.consignatario_id join empresas em on em.id = l.empresa_id
      where l.empresa_id = any($1) and l.estado = 'emitida' order by c.nombre, l.fecha`, [ids]);
    return { permiso: ids.length ? null : 'consignacion', nombre: 'cartera_consignacion', secciones: [{ columnas: [['Liquidación', 'liquidacion'], ['Fecha', 'fecha'],
      ['Corte', 'corte'], ['Vence', 'vence'], ['Código', 'codigo'], ['Consignatario', 'consignatario'], ['Empresa', 'empresa'], ['Modelo', 'modelo'], ['Unidades', 'unidades'],
      ['Venta tienda', 'venta_bruta'], ['Comisión', 'comision'], ['Subtotal', 'subtotal'], ['IVA', 'iva'], ['Retención', 'retencion'], ['Total', 'total'],
      ['Pagado', 'pagado'], ['Saldo', 'saldo'], ['Estado', 'estado']], filas }] };
  },
  async consig_reporte(ctx, mes, url) {
    const ids = [...new Set(['consignacion_ver', 'consignacion', 'consignacion_autorizar'].flatMap(p => ctx.empresasCon(p)))];
    const clave = REPORTES[url.searchParams.get('r')] ? url.searchParams.get('r') : 'mercancia';
    const rep = REPORTES[clave];
    if (!ids.length) return { permiso: 'consignacion', secciones: [] };
    const f = leerFiltros(Object.fromEntries(url.searchParams), ids);
    const filas = await rep.filas(f);
    const t = totales(rep, filas);
    const columnas = rep.columnas.map(([et, k]) => [et, k]);
    return { nombre: `consignacion_${clave}_${f.desde}_${f.hasta}`, secciones: [{ titulo: rep.titulo.toUpperCase(), columnas,
      filas: Object.keys(t).length ? [...filas, { ...t, [columnas[0][1]]: 'TOTAL' }] : filas }] };
  },
  async cierre(ctx, mes) {
    const r = await resumenMes(ctx.empresaId, `${mes}-01`);
    const kv = [['Ventas', r.ventas], ['  Efectivo', r.ventasEfectivo], ['  Cuentas', r.ventasBanco], ['Egresos', r.egresos], ['Flujo neto', r.flujo],
      ['Saldo efectivo', r.saldoEfectivo], ['Saldo banco', r.saldoBanco], ['Saldo real', r.saldoReal], ['Deuda proveedores', r.deudaProveedores],
      ['Deuda bancos', r.deudaBancos], ['Por cobrar a entidades', r.carteraPendiente]];
    return { permiso: 'cierre', nombre: `cierre_${mes}`, secciones: [
      { titulo: `CIERRE ${mes}`, columnas: [['Concepto', 0], ['Valor', 1]], filas: kv },
      { titulo: 'EGRESOS POR CATEGORÍA', columnas: [['Categoría', 'categoria'], ['Monto', 'monto']], filas: r.porCategoria },
      { titulo: 'BOLSILLOS', columnas: [['Bolsillo', 'codigo'], ['Nombre', 'nombre'], ['Medio', 'medio'], ['Saldo', 'saldo']], filas: r.bolsillos },
    ] };
  },
};

export async function GET(req) {
  const url = new URL(req.url);
  const tipo = url.searchParams.get('tipo');
  const mes = /^\d{4}-\d{2}$/.test(url.searchParams.get('mes') ?? '') ? url.searchParams.get('mes') : mesActual();
  if (!TIPOS[tipo]) return new Response('Tipo de exportación no válido', { status: 400 });
  let ctx;
  try { ctx = await contextoAccion(null); } catch (e) {
    if (e instanceof SinPermiso) return new Response(e.message, { status: 401 });
    throw e;
  }
  const r = await TIPOS[tipo](ctx, mes, url);
  if (r.permiso && !ctx.puede(r.permiso)) return new Response('No tienes permiso para descargar esto.', { status: 403 });
  return new Response(csv(r.secciones), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="g18_${r.nombre}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
