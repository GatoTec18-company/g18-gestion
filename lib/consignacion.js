import 'server-only';
import { sql, uno } from './db';

// Consecutivo visible de un documento de consignación: ENT-0001
export const numeroDoc = (tipo, n) => `${tipo}-${String(n).padStart(4, '0')}`;

export const ESTADOS_ENTREGA = {
  borrador: ['Borrador', 'gris'], autorizada: ['Autorizada · sin confirmar recepción', 'ambar'],
  recibida: ['Recibida por la tienda', 'verde'], anulada: ['Anulada', 'rojo'],
};

// Empresas cuya consignación puede ver la persona (ver, operar o autorizar)
export const empresasConsignacion = ctx =>
  [...new Set([...ctx.empresasCon('consignacion_ver'), ...ctx.empresasCon('consignacion'), ...ctx.empresasCon('consignacion_autorizar')])];

// La tienda ligada a un usuario (para su portal)
export async function tiendaDelUsuario(usuarioId) {
  return uno('select * from consignatarios where usuario_id = $1 and activo', [usuarioId]);
}

// La tienda donde trabaja un empleado (ve la mercancía, reporta ventas y devuelve; no ve la cuenta de la tienda)
export async function tiendaDelEmpleado(usuarioId) {
  return uno('select c.* from consig_empleados x join consignatarios c on c.id = x.consignatario_id where x.usuario_id = $1 and x.activo and c.activo', [usuarioId]);
}

// Productos que la persona puede entregar: los activos de todas las empresas donde maneja consignación (y los que ya trae la entrega).
// Con más de una empresa se dice de cuál es cada uno, porque los códigos se pueden repetir entre empresas.
export async function productosParaEntrega(ctx, previos = []) {
  const ids = ctx.empresasCon('consignacion');
  const ps = await sql(`select p.id, p.codigo, p.descripcion, p.referencia, p.costo_ref, p.precio_ref, p.maneja_serial, e.nombre empresa,
      (select coalesce(json_object_agg(i.empresa_id, case when i.contado_en is not null then i.existencias end), '{}') from inventario i where i.producto_id = p.id and i.empresa_id = any($1)) hay
    from productos p join empresas e on e.id = p.empresa_id where (p.empresa_id = any($1) and p.activo) or p.id = any($2) order by p.descripcion, e.nombre`, [ids, previos]);
  const varias = new Set(ps.map(p => p.empresa)).size > 1;
  return ps.map(p => ({ ...p, empresa: varias ? p.empresa.split(' ')[0] : null }));
}

// Bodegas de donde puede salir la mercancía: primero la de la empresa de la entrega
export const bodegasEntrega = (ctx, empresaId) => ctx.empresas.filter(e => ctx.empresasCon('consignacion').includes(e.id)).map(e => ({ id: e.id, nombre: e.nombre.split(' ')[0] })).sort((a, b) => (b.id === empresaId) - (a.id === empresaId));

// Lo que queda en la tienda de cada línea de entrega (sale del kardex)
export function inventarioPorLinea(consignatarioId) {
  return sql(`select l.id, l.cantidad, l.costo_unitario, l.precio_pactado, l.precio_sugerido, l.seriales,
                     e.id entrega_id, e.numero, e.fecha, p.id producto_id, p.codigo, p.descripcion, p.referencia,
                     sum(k.cantidad)::int disponible
              from consig_kardex k join consig_entrega_lineas l on l.id = k.linea_id
              join consig_entregas e on e.id = l.entrega_id join productos p on p.id = l.producto_id
              where k.consignatario_id = $1
              group by l.id, e.id, p.id
              order by p.descripcion, e.fecha, e.numero`, [consignatarioId]);
}

// Una entrega con todo lo necesario para verla o imprimirla
export async function entregaCompleta(id) {
  const e = await uno(`select e.*, c.nombre consignatario, c.codigo cod_consignatario, c.ciudad, c.contacto, c.telefono tel_consignatario,
         c.usuario_id tienda_usuario, (c.activo and exists (select 1 from miembros m where m.user_id = c.usuario_id and m.activo)) tienda_confirma, t.documento nit_consignatario, t.direccion dir_consignatario, t.correo correo_consignatario,
         em.nombre empresa, em.nit, em.direccion, em.ciudad ciudad_empresa, em.telefono tel_empresa,
         (select nombre from miembros where user_id = e.creado_por limit 1) creado_nombre,
         (select nombre from miembros where user_id = e.autorizado_por limit 1) autorizado_nombre,
         (select nombre from miembros where user_id = e.recibido_por limit 1) recibido_nombre,
         (select nombre from miembros where user_id = e.anulado_por limit 1) anulado_nombre
       from consig_entregas e join consignatarios c on c.id = e.consignatario_id left join terceros t on t.id = c.tercero_id
       join empresas em on em.id = e.empresa_id where e.id = $1`, [id]);
  if (!e) return null;
  const [lineas, adjuntos] = await Promise.all([
    sql(`select l.*, p.codigo, p.descripcion, p.referencia, p.maneja_serial, (select nombre from empresas where id = coalesce(l.bodega_id, (select empresa_id from consig_entregas where id = l.entrega_id))) bodega,
           coalesce((select sum(k.cantidad) from consig_kardex k where k.linea_id = l.id), 0)::int disponible
         from consig_entrega_lineas l join productos p on p.id = l.producto_id where l.entrega_id = $1 order by l.orden`, [id]),
    sql('select id, nombre, tipo, tamano, subido_por, creado_en from comprobantes where consig_entrega_id = $1 order by creado_en', [id]),
  ]);
  const total = k => lineas.reduce((s, l) => s + l.cantidad * Number(l[k] ?? 0), 0);
  return { ...e, doc: numeroDoc('ENT', e.numero), lineas, adjuntos,
    unidades: lineas.reduce((s, l) => s + l.cantidad, 0), totalPactado: total('precio_pactado'), totalCosto: total('costo_unitario'), totalSugerido: total('precio_sugerido') };
}

// ¿Puede esta persona ver la entrega? (alguien de la empresa con permiso, o la tienda dueña del documento)
export function puedeVerEntrega(ctx, e) {
  return empresasConsignacion(ctx).includes(e.empresa_id) || (e.tienda_usuario && e.tienda_usuario === ctx.usuario.id && e.estado !== 'borrador');
}

// ───────── Etapa 2: ventas (RV), devoluciones (DEV) y conciliaciones (AJ) ─────────

export const TIPOS_DOC = {
  rv: { prefijo: 'RV', tabla: 'consig_ventas', lineas: 'consig_venta_lineas', fk: 'venta_id', titulo: 'Reporte de ventas', secuencia: 'consig_RV' },
  dev: { prefijo: 'DEV', tabla: 'consig_devoluciones', lineas: 'consig_devolucion_lineas', fk: 'devolucion_id', titulo: 'Devolución de mercancía', secuencia: 'consig_DEV' },
  aj: { prefijo: 'AJ', tabla: 'consig_conciliaciones', lineas: 'consig_conciliacion_lineas', fk: 'conciliacion_id', titulo: 'Conciliación de inventario', secuencia: 'consig_AJ' },
};

export const ESTADOS_DOC = {
  rv: { reportado: ['Reportado · por aprobar', 'ambar'], aprobado: ['Aprobado', 'verde'], rechazado: ['Rechazado', 'rojo'], anulado: ['Anulado', 'gris'] },
  dev: { registrada: ['Registrada · por recibir', 'ambar'], recibida: ['Recibida', 'verde'], anulada: ['Anulada', 'gris'] },
  aj: { abierta: ['Abierta · por autorizar', 'ambar'], autorizada: ['Autorizada', 'verde'], anulada: ['Anulada', 'gris'] },
};
export const ESTADO_FISICO = { bueno: 'Buen estado', averiado: 'Averiado', incompleto: 'Incompleto' };

// Enlace al documento que originó un movimiento del kardex
export function enlaceDoc(documento, id) {
  const p = String(documento).split('-')[0];
  return { ENT: `/consignacion/entregas/${id}`, RV: `/consignacion/doc/rv/${id}`, DEV: `/consignacion/doc/dev/${id}`, AJ: `/consignacion/doc/aj/${id}` }[p] ?? '#';
}

// Lo que la tienda tiene libre por línea de entrega: en el kardex menos lo comprometido (ventas reportadas
// y devoluciones registradas sin cerrar), con los seriales que siguen en la tienda.
export async function lineasLibres(consignatarioId) {
  const filas = await sql(`select v.*, v.disponible - v.venta_pendiente - v.devolucion_pendiente libre, e.numero, e.fecha,
       p.codigo, p.descripcion, p.referencia, p.maneja_serial,
       (select array_agg(s order by s) from unnest(v.seriales) s where s not in (select serial from v_consig_seriales_usados u where u.linea_id = v.linea_id)) seriales_libres
     from v_consig_lineas v join consig_entregas e on e.id = v.entrega_id join productos p on p.id = v.producto_id
     where v.consignatario_id = $1 and v.disponible > 0 order by p.descripcion, e.fecha, e.numero`, [consignatarioId]);
  return filas.map(f => ({ ...f, doc: numeroDoc('ENT', f.numero) }));
}

// Un documento RV, DEV o AJ con sus líneas y los datos para verlo o imprimirlo
export async function documento(tipo, id) {
  const t = TIPOS_DOC[tipo];
  if (!t) return null;
  const d = await uno(`select d.*, c.nombre consignatario, c.codigo cod_consignatario, c.ciudad, c.contacto, c.telefono tel_consignatario, c.usuario_id tienda_usuario,
         (select array_agg(x.usuario_id::text) from consig_empleados x where x.consignatario_id = c.id and x.activo and c.activo) empleados,
         tr.documento nit_consignatario, tr.direccion dir_consignatario, em.nombre empresa, em.nit, em.direccion, em.ciudad ciudad_empresa, em.telefono tel_empresa
       from ${t.tabla} d join consignatarios c on c.id = d.consignatario_id left join terceros tr on tr.id = c.tercero_id
       join empresas em on em.id = d.empresa_id where d.id = $1`, [id]);
  if (!d) return null;
  const quien = async uid => (uid ? (await uno('select nombre from miembros where user_id = $1 limit 1', [uid]))?.nombre : null);
  const [lineas, adjuntos, nombres] = await Promise.all([
    sql(`select x.*, p.codigo, p.descripcion, p.referencia, p.maneja_serial, e.numero ent_numero, e.id entrega_id
         from ${t.lineas} x join productos p on p.id = x.producto_id join consig_entrega_lineas l on l.id = x.linea_id join consig_entregas e on e.id = l.entrega_id
         where x.${t.fk} = $1 order by p.descripcion, e.numero`, [id]),
    tipo === 'dev' ? sql('select id, nombre, tipo, tamano, subido_por, creado_en from comprobantes where consig_devolucion_id = $1 order by creado_en', [id]) : [],
    Promise.all(['reportado_por', 'registrado_por', 'creado_por', 'revisado_por', 'recibido_por', 'autorizado_por', 'anulado_por'].map(async k => [k, await quien(d[k])])),
  ]);
  const venta = tipo === 'aj' && d.venta_id ? await uno('select id, numero, estado from consig_ventas where id = $1', [d.venta_id]) : null;
  return { ...d, tipo, doc: numeroDoc(t.prefijo, d.numero), titulo: t.titulo, lineas: lineas.map(l => ({ ...l, entrega: numeroDoc('ENT', l.ent_numero) })),
    adjuntos, nombres: Object.fromEntries(nombres), ventaCobro: venta && { ...venta, doc: numeroDoc('RV', venta.numero) } };
}

// El empleado de la tienda solo ve los reportes de venta y las devoluciones que él mismo hizo
export const esEmpleadoDelDoc = (ctx, d) => ({ rv: d.reportado_por, dev: d.registrado_por })[d.tipo] === ctx.usuario.id && Boolean(d.empleados?.includes(ctx.usuario.id));

// Quién puede ver un documento: la empresa, o la tienda dueña (las conciliaciones no se le muestran mientras están abiertas)
export function puedeVerDoc(ctx, d) {
  if (empresasConsignacion(ctx).includes(d.empresa_id)) return true;
  if (esEmpleadoDelDoc(ctx, d)) return true;
  return Boolean(d.tienda_usuario && d.tienda_usuario === ctx.usuario.id && !(d.tipo === 'aj' && d.estado === 'abierta'));
}

// ───────── Etapa 3: liquidaciones (LIQ) y recaudos (RC) ─────────

export const ESTADOS_RC = { reportado: ['Reportado · por verificar', 'ambar'], verificado: ['Verificado', 'verde'], rechazado: ['Rechazado', 'rojo'], anulado: ['Anulado', 'gris'] };
export const MEDIOS_RC = { transferencia: 'Transferencia', consignacion: 'Consignación bancaria', efectivo: 'Efectivo', otro: 'Otro' };
export const estadoLiq = (l, hoyStr) => l.estado === 'anulada' ? ['Anulada', 'gris']
  : l.saldo <= 0.5 ? ['Pagada', 'verde'] : String(l.vence) < hoyStr ? ['Vencida', 'rojo'] : l.pagado > 0 ? ['Abonada', 'azul'] : ['Por pagar', 'ambar'];

// Ventas aprobadas que aún no se han liquidado, hasta una fecha de corte
export async function ventasPorLiquidar(consignatarioId, corte, q = null) {
  const consulta = `select vl.*, v.numero rv_numero, v.fecha, v.id venta_id, p.codigo, p.descripcion
     from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id join productos p on p.id = vl.producto_id
     where v.consignatario_id = $1 and v.estado = 'aprobado' and vl.liquidacion_id is null and v.fecha <= $2
     order by v.fecha, v.numero, p.descripcion ${q ? 'for update of vl' : ''}`;
  return q ? q(consulta, [consignatarioId, corte]) : sql(consulta, [consignatarioId, corte]);
}

// Lo que la tienda nos debe por esas ventas, según su modelo (redondeado a pesos)
export function calcularLiquidacion(lineas, c) {
  const r = n => Math.round(Number(n) || 0);
  const unidades = lineas.reduce((s, l) => s + l.cantidad, 0);
  const venta_bruta = r(lineas.reduce((s, l) => s + l.cantidad * Number(l.precio_venta) - Number(l.descuento), 0));
  const valor_pactado = r(lineas.reduce((s, l) => s + l.cantidad * Number(l.precio_pactado), 0));
  const comision = c.modelo === 'comision' ? r(venta_bruta * Number(c.comision_pct ?? 0) / 100) : 0;
  const subtotal = c.modelo === 'comision' ? venta_bruta - comision : valor_pactado;
  const iva = r(subtotal * Number(c.iva_pct ?? 0) / 100);
  const retencion = r(subtotal * Number(c.retencion_pct ?? 0) / 100);
  return { unidades, venta_bruta, valor_pactado, comision, subtotal, iva, retencion, total: subtotal + iva - retencion };
}

// Cartera de un consignatario (o de todos los de unas empresas)
export async function cartera(ids, consignatarioId = null) {
  return sql(`select c.id, c.codigo, c.nombre, c.empresa_id, c.modelo, c.plazo_dias, c.activo,
      coalesce((select sum(saldo) from v_consig_liquidaciones l where l.consignatario_id = c.id and l.estado = 'emitida'), 0) saldo,
      coalesce((select sum(saldo) from v_consig_liquidaciones l where l.consignatario_id = c.id and l.estado = 'emitida' and l.vence < (now() at time zone 'America/Bogota')::date), 0) vencido,
      coalesce((select sum(sin_aplicar) from v_consig_recaudos r where r.consignatario_id = c.id and r.estado = 'verificado'), 0) a_favor,
      coalesce((select sum(monto) from consig_recaudos r where r.consignatario_id = c.id and r.estado = 'reportado'), 0) por_verificar,
      coalesce((select sum(vl.cantidad * vl.precio_pactado) from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id
                where v.consignatario_id = c.id and v.estado = 'aprobado' and vl.liquidacion_id is null), 0) por_liquidar,
      coalesce((select sum(vl.cantidad) from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id
                where v.consignatario_id = c.id and v.estado = 'aprobado' and vl.liquidacion_id is null), 0)::int und_por_liquidar
    from consignatarios c where c.empresa_id = any($1) and ($2::uuid is null or c.id = $2) order by c.activo desc, c.nombre`, [ids, consignatarioId]);
}

// Estado de cuenta: cargos (liquidaciones) y abonos (recaudos verificados) en orden, con saldo corrido
export async function estadoCuenta(consignatarioId) {
  const movs = await sql(`select * from (
      select 'liq' tipo, l.id, l.numero, l.fecha, l.creado_en momento, l.total cargo, 0::numeric abono, l.vence, l.estado,
              'Liquidación de ventas hasta ' || to_char(l.corte, 'DD/MM/YYYY') detalle
        from consig_liquidaciones l where l.consignatario_id = $1 and l.estado = 'emitida'
      union all
      select 'rc', r.id, r.numero, r.fecha, r.verificado_en, 0, r.monto, null, r.estado,
             'Pago · ' || r.medio || coalesce(' · ' || r.referencia, '')
        from consig_recaudos r where r.consignatario_id = $1 and r.estado = 'verificado'
    ) x order by fecha, momento`, [consignatarioId]);
  let saldo = 0;
  return movs.map(m => { saldo += Number(m.cargo) - Number(m.abono); return { ...m, doc: numeroDoc(m.tipo === 'liq' ? 'LIQ' : 'RC', m.numero), saldo }; });
}

// ───────── Etapa 5: cierre de la relación por período ─────────

// Lo que impide cerrar, lo que pide salvedad y la foto de los números del período de un consignatario hasta una fecha de corte
export async function revisarCierre(c, hasta) {
  const [ultimo] = await sql(`select * from consig_cierres where consignatario_id = $1 and estado = 'cerrado' order by hasta desc limit 1`, [c.id]);
  const desde = ultimo ? new Date(new Date(`${String(ultimo.hasta).slice(0, 10)}T12:00:00Z`).getTime() + 864e5).toISOString().slice(0, 10) : null;
  const p = [c.id, hasta];
  const [pendientes, [k], [v], [d], inv] = await Promise.all([
    sql(`select * from (
        select 'ent' tipo, id, 'ENT-' || lpad(numero::text, 4, '0') doc, fecha, case estado when 'borrador' then 'Borrador sin autorizar' else 'Sin confirmar recepción' end que
          from consig_entregas where consignatario_id = $1 and fecha <= $2 and estado in ('borrador', 'autorizada')
        union all select 'rv', id, 'RV-' || lpad(numero::text, 4, '0'), fecha, 'Venta reportada sin aprobar' from consig_ventas where consignatario_id = $1 and fecha <= $2 and estado = 'reportado'
        union all select 'dev', id, 'DEV-' || lpad(numero::text, 4, '0'), fecha, 'Devolución sin recibir' from consig_devoluciones where consignatario_id = $1 and fecha <= $2 and estado = 'registrada'
        union all select 'aj', id, 'AJ-' || lpad(numero::text, 4, '0'), fecha, 'Conteo con diferencias sin autorizar' from consig_conciliaciones where consignatario_id = $1 and fecha <= $2 and estado = 'abierta'
        union all select 'rc', id, 'RC-' || lpad(numero::text, 4, '0'), fecha, 'Pago reportado sin verificar' from consig_recaudos where consignatario_id = $1 and fecha <= $2 and estado = 'reportado'
      ) x order by fecha, doc`, p),
    sql(`select coalesce(sum(cantidad) filter (where tipo = 'entrega'), 0)::int entregado, coalesce(-sum(cantidad) filter (where tipo = 'venta'), 0)::int vendido,
        coalesce(-sum(cantidad) filter (where tipo = 'devolucion'), 0)::int devuelto, coalesce(sum(cantidad) filter (where tipo in ('ajuste', 'reversion')), 0)::int ajustado
      from consig_kardex where consignatario_id = $1 and fecha <= $2 and ($3::date is null or fecha >= $3)`, [c.id, hasta, desde]),
    sql(`select coalesce(sum(vl.cantidad * vl.precio_venta - vl.descuento) filter (where $3::date is null or v.fecha >= $3), 0) venta_bruta,
        coalesce(sum(case when c.modelo = 'comision' then (vl.cantidad * vl.precio_venta - vl.descuento) * (1 - coalesce(c.comision_pct, 0) / 100) else vl.cantidad * vl.precio_pactado end)
          filter (where vl.liquidacion_id is null), 0) por_liquidar
      from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id join consignatarios c on c.id = v.consignatario_id
      where v.consignatario_id = $1 and v.estado = 'aprobado' and v.fecha <= $2 and ($3::date is null or v.fecha >= $3 or vl.liquidacion_id is null)`, [c.id, hasta, desde]),
    sql(`select
        coalesce((select sum(total) from consig_liquidaciones where consignatario_id = $1 and estado = 'emitida' and fecha <= $2 and ($3::date is null or fecha >= $3)), 0) liquidado,
        coalesce((select sum(monto) from consig_recaudos where consignatario_id = $1 and estado = 'verificado' and fecha <= $2 and ($3::date is null or fecha >= $3)), 0) recaudado,
        coalesce((select sum(saldo) from v_consig_liquidaciones where consignatario_id = $1 and estado = 'emitida' and fecha <= $2), 0) saldo,
        coalesce((select sum(saldo) from v_consig_liquidaciones where consignatario_id = $1 and estado = 'emitida' and fecha <= $2 and saldo > 0.5 and vence <= $2), 0) vencido,
        coalesce((select sum(sin_aplicar) from v_consig_recaudos where consignatario_id = $1 and estado = 'verificado' and fecha <= $2), 0) a_favor`, [c.id, hasta, desde]),
    sql(`select p.codigo, p.descripcion, sum(k.cantidad)::int unidades, sum(k.cantidad * l.precio_pactado) valor_pactado, sum(k.cantidad * l.costo_unitario) valor_costo
      from consig_kardex k join consig_entrega_lineas l on l.id = k.linea_id join productos p on p.id = k.producto_id
      where k.consignatario_id = $1 and k.fecha <= $2 group by p.id having sum(k.cantidad) <> 0 order by p.descripcion`, p),
  ]);
  const enlace = { ent: id => `/consignacion/entregas/${id}`, rv: id => `/consignacion/doc/rv/${id}`, dev: id => `/consignacion/doc/dev/${id}`,
    aj: id => `/consignacion/doc/aj/${id}`, rc: id => `/consignacion/doc/rc/${id}` };
  const resumen = {
    movimientos: k, venta_bruta: Number(v.venta_bruta), liquidado: Number(d.liquidado), recaudado: Number(d.recaudado),
    saldo: Number(d.saldo), vencido: Number(d.vencido), a_favor: Number(d.a_favor), por_liquidar: Math.round(Number(v.por_liquidar)),
    inventario: inv, unidades_finales: inv.reduce((s, x) => s + x.unidades, 0), valor_final: inv.reduce((s, x) => s + Number(x.valor_pactado), 0),
  };
  return { ultimo, desde, pendientes: pendientes.map(x => ({ ...x, href: enlace[x.tipo](x.id) })), resumen,
    pideSalvedad: resumen.saldo > 0.5 || resumen.por_liquidar > 0 };
}
