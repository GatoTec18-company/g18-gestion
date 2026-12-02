import 'server-only';

// Enlace entre "Pedidos de clientes" (los registran los vendedores) y "Compras" (lo que se compró en Amazon, eBay…).
// Se enlazan por el número de orden de la tienda, comparando solo los dígitos (112-6591727-8606631 = 11265917278606631).
export const digitos = s => String(s ?? '').replace(/\D/g, '');
const SOLO_DIG = col => `regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g')`;
const ORDEN = ['por_pedir', 'pedido', 'en_camino', 'recibido_en_tienda', 'entregado'];
const DE_COMPRA = { pedido: 'pedido', enviado: 'en_camino', entregado: 'recibido_en_tienda' };
export const tiendaPorNumero = n => digitos(n).length === 17 ? 'Amazon' : null;   // formato de Amazon: 3-7-7 dígitos

// El pedido avanza con la compra (nunca retrocede) y queda con la tienda como proveedor.
async function sincronizar(q, pedidoId, c) {
  const [p] = await q('select id, empresa_id, estado, proveedor_id, fecha_estimada from pedidos where id = $1', [pedidoId]);
  if (!p) return;
  const nuevo = DE_COMPRA[c.estado];
  const estado = nuevo && ORDEN.includes(p.estado) && ORDEN.indexOf(nuevo) > ORDEN.indexOf(p.estado) ? nuevo : p.estado;
  let prov = p.proveedor_id;
  if (!prov && c.tienda && c.tienda !== 'Otra tienda') {
    const [t] = await q(`select id from terceros where empresa_id = $1 and lower(nombre) = lower($2) order by es_proveedor desc limit 1`, [p.empresa_id, c.tienda]);
    if (t) { prov = t.id; await q('update terceros set es_proveedor = true, proveedor_archivado = false where id = $1 and (not es_proveedor or proveedor_archivado)', [t.id]); }
    else [{ id: prov }] = await q(`insert into terceros (empresa_id, nombre, es_proveedor) values ($1,$2,true) returning id`, [p.empresa_id, c.tienda]);
  }
  await q(`update pedidos set estado = $2::estado_pedido, proveedor_id = $3, fecha_estimada = coalesce(fecha_estimada, $4),
             orden_proveedor = coalesce(orden_proveedor, $5) where id = $1`,
    [p.id, estado, prov, c.entrega_estimada, c.numero_pedido]);
}

// Llegó o cambió una compra: si su número está en un pedido de cliente, se enlazan.
export async function enlazarCompra(q, compraId) {
  const [c] = await q('select * from compras where id = $1', [compraId]);
  if (!c) return;
  let pedido = c.pedido_id;
  if (!pedido && digitos(c.numero_pedido).length >= 6) {
    const [p] = await q(`select id from pedidos where ${SOLO_DIG('orden_proveedor')} = $1 order by fecha_pedido desc limit 1`, [digitos(c.numero_pedido)]);
    if (p) { pedido = p.id; await q('update compras set pedido_id = $2 where id = $1', [c.id, p.id]); }
  }
  if (pedido && c.estado !== 'cancelado') await sincronizar(q, pedido, c);
}

// El vendedor escribió el número de orden en el pedido: se busca la compra; si aún no llega el correo, se crea en Compras.
export async function enlazarPedido(q, pedidoId) {
  const [p] = await q(`select p.id, p.orden_proveedor, p.fecha_pedido, t.nombre proveedor,
                         (select string_agg(descripcion, ' + ') from pedido_items where pedido_id = p.id) producto
                       from pedidos p left join terceros t on t.id = p.proveedor_id where p.id = $1`, [pedidoId]);
  const d = digitos(p?.orden_proveedor);
  if (d.length < 6) return;
  let [c] = await q(`select id from compras where ${SOLO_DIG('numero_pedido')} = $1 order by creado_en limit 1`, [d]);
  if (c) await q('update compras set pedido_id = $2 where id = $1 and (pedido_id is null or pedido_id = $2)', [c.id, p.id]);
  else [c] = await q(`insert into compras (tienda, numero_pedido, fecha, producto, estado, origen, pedido_id)
                      values ($1,$2,$3,$4,'pedido','pedido',$5) returning id`,
    [p.proveedor ?? tiendaPorNumero(d) ?? 'Otra tienda', p.orden_proveedor.trim(), p.fecha_pedido, p.producto?.slice(0, 200) ?? null, p.id]);
  await enlazarCompra(q, c.id);
}
