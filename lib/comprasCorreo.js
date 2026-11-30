import 'server-only';
import { leerCorreoAmazon, ORDEN_ESTADO } from './amazon';

const bogota = d => new Date(new Date(d ?? Date.now()).getTime() - 5 * 3600e3).toISOString().slice(0, 10);

// Lee un correo guardado y crea o actualiza su compra. Devuelve 'nuevos' | 'actualizados' | 'ignorados'.
export async function procesarCorreo(q, correoId) {
  const [c] = await q('select * from compras_correos where correo_id = $1', [correoId]);
  const fecha = bogota(c.fecha);
  const l = leerCorreoAmazon({ de: c.de, asunto: c.asunto, texto: c.texto, fecha });
  if (!l) { await q('update compras_correos set compra_id = null where correo_id = $1', [correoId]); return 'ignorados'; }
  const [ex] = await q(`select * from compras where tienda = 'Amazon' and numero_pedido = $1`, [l.numero]);
  const cop = v => `$${Number(v).toLocaleString('es-CO')}`;
  const notas = [
    l.reembolso != null && `↩ Reembolso de ${cop(l.reembolso)} el ${fecha}`,
    l.dolares && `Compra en dólares: US$ ${l.dolares}. Escribe el valor en pesos al registrar el pago.`,
  ].filter(Boolean);
  let compraId, res;
  if (!ex) {
    const [n] = await q(`insert into compras (numero_pedido, fecha, producto, total, estado, entrega_estimada, asunto, nota) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [l.numero, fecha, l.producto, l.total, l.estado ?? 'cancelado', l.entrega, l.asunto, notas.join(' · ') || null]);
    compraId = n.id; res = 'nuevos';
  } else {
    const nuevo = l.estado ?? ex.estado;   // un reembolso no cambia el estado: queda como nota
    const estado = ex.estado === 'cancelado' ? 'cancelado' : nuevo === 'cancelado' || ORDEN_ESTADO[nuevo] >= ORDEN_ESTADO[ex.estado] ? nuevo : ex.estado;
    const nota = [ex.nota, ...notas.filter(n => !(ex.nota ?? '').includes(n))].filter(Boolean).join(' · ') || null;
    await q(`update compras set estado = $2, producto = coalesce(producto, $3), total = coalesce(total, $4),
               entrega_estimada = coalesce($5, entrega_estimada), asunto = $6, fecha = least(fecha, $7::date), nota = $8, actualizado_en = now() where id = $1`,
      [ex.id, estado, l.producto, l.total, l.entrega, l.asunto, fecha, nota]);
    compraId = ex.id; res = 'actualizados';
  }
  await q('update compras_correos set compra_id = $2 where correo_id = $1', [correoId, compraId]);
  return res;
}

// Vuelve a armar todas las compras (sin pago registrado) desde los correos guardados, del más viejo al más nuevo.
export async function releerTodo(q) {
  // las que tienen pago registrado o ya están en el libro se conservan (los correos solo las actualizan)
  await q(`delete from compras where movimiento_id is null and not pago_aparte and origen = 'correo'`);
  const ids = await q(`select correo_id from compras_correos where texto is not null order by fecha nulls first`);
  const r = { nuevos: 0, actualizados: 0, ignorados: 0 };
  for (const { correo_id } of ids) r[await procesarCorreo(q, correo_id)]++;
  return r;
}
