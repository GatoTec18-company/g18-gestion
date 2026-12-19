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
