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
         c.usuario_id tienda_usuario, t.documento nit_consignatario, t.direccion dir_consignatario, t.correo correo_consignatario,
         em.nombre empresa, em.nit, em.direccion, em.ciudad ciudad_empresa, em.telefono tel_empresa,
         (select nombre from miembros where user_id = e.creado_por limit 1) creado_nombre,
         (select nombre from miembros where user_id = e.autorizado_por limit 1) autorizado_nombre,
         (select nombre from miembros where user_id = e.recibido_por limit 1) recibido_nombre,
         (select nombre from miembros where user_id = e.anulado_por limit 1) anulado_nombre
       from consig_entregas e join consignatarios c on c.id = e.consignatario_id left join terceros t on t.id = c.tercero_id
       join empresas em on em.id = e.empresa_id where e.id = $1`, [id]);
  if (!e) return null;
  const [lineas, adjuntos] = await Promise.all([
    sql(`select l.*, p.codigo, p.descripcion, p.referencia, p.maneja_serial,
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

// Quién puede ver un documento: la empresa, o la tienda dueña (las conciliaciones no se le muestran mientras están abiertas)
export function puedeVerDoc(ctx, d) {
  if (empresasConsignacion(ctx).includes(d.empresa_id)) return true;
  return Boolean(d.tienda_usuario && d.tienda_usuario === ctx.usuario.id && !(d.tipo === 'aj' && d.estado === 'abierta'));
}
