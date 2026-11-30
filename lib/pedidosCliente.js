import 'server-only';
import { cop, fecha } from './formato';

// Lo que se le puede contar a un cliente de sus pedidos (sin costos, tienda ni número de orden del proveedor).
const ESTADO = {
  por_pedir: 'Recibimos tu pedido; estamos por hacer la compra',
  pedido: 'Ya lo compramos; está en preparación para el envío',
  en_camino: 'Va en camino hacia nuestra tienda',
  recibido_en_tienda: 'Ya llegó a la tienda: está listo para entregar',
  entregado: 'Ya fue entregado',
  cancelado: 'Fue cancelado',
};
export const soloDigitos = s => String(s ?? '').replace(/\D/g, '');

export async function pedidosDeCliente(q, telefono) {
  const d = soloDigitos(telefono).slice(-10);
  if (d.length < 7) return null;
  const filas = await q(`
    select v.numero, v.producto, v.estado, v.fecha_pedido, v.fecha_estimada, v.fecha_entrega_real, v.valor, v.abonado, v.saldo, v.cliente,
           e.nombre empresa,
           (select max(c.entrega_estimada) from compras c where c.pedido_id = v.id and c.estado in ('pedido', 'enviado')) llega_a_tienda
    from v_pedidos v join pedidos p on p.id = v.id join terceros t on t.id = p.cliente_id join empresas e on e.id = v.empresa_id
    where right(regexp_replace(coalesce(t.telefono, ''), '[^0-9]', '', 'g'), 10) = $1
      and (v.estado not in ('entregado', 'cancelado') or coalesce(v.fecha_entrega_real, v.fecha_pedido) >= current_date - 30)
    order by v.fecha_pedido desc limit 10`, [d]);
  const pedidos = filas.map(p => {
    const partes = [`Pedido ${p.numero} (${p.producto ?? 'sin descripción'}): ${ESTADO[p.estado]}.`];
    if (p.estado !== 'entregado' && p.estado !== 'cancelado') {
      if (p.llega_a_tienda && p.estado !== 'recibido_en_tienda') partes.push(`Llegaría a la tienda alrededor del ${fecha(p.llega_a_tienda)}.`);
      if (p.fecha_estimada) partes.push(`Entrega estimada: ${fecha(p.fecha_estimada)}.`);
      if (p.saldo > 0) partes.push(`Saldo pendiente: ${cop(p.saldo)}.`);
    } else if (p.estado === 'entregado' && p.fecha_entrega_real) partes.push(`Se entregó el ${fecha(p.fecha_entrega_real)}.`);
    return {
      numero: p.numero, producto: p.producto, empresa: p.empresa, estado: p.estado, estado_texto: ESTADO[p.estado],
      fecha_pedido: p.fecha_pedido, entrega_estimada: p.fecha_estimada, llega_a_tienda: p.llega_a_tienda, entregado_el: p.fecha_entrega_real,
      valor: p.valor, abonado: p.abonado, saldo: p.saldo, resumen: partes.join(' '),
    };
  });
  return {
    encontrado: pedidos.length > 0,
    cliente: filas[0]?.cliente ?? null,
    pedidos,
    resumen: pedidos.length ? pedidos.map(p => p.resumen).join('\n') : 'No hay pedidos recientes registrados con ese número de teléfono.',
  };
}
