-- Un pedido que ya llegó a la tienda (a mano, o solo cuando Amazon lo marca entregado) ya no está atrasado:
-- solo falta que el cliente lo recoja. Queda como 'EN TIENDA' y sale de las alertas de atrasados.
create or replace view v_pedidos with (security_invoker = true) as
with it as (
  select pedido_id,
         string_agg(descripcion, ' + ' order by descripcion) as producto,
         sum(cantidad * precio_venta)::numeric(14,2) as valor,
         bool_or(precio_venta is null) as falta_valor
  from pedido_items group by pedido_id
), ab as (
  select pedido_id, sum(monto) as abonado from pedido_abonos group by pedido_id
), co as (
  select pedido_id, sum(monto) as costo_pagado
  from movimientos where pedido_id is not null and tipo = 'egreso' group by pedido_id
)
select p.empresa_id, p.id, p.numero, p.fecha_pedido, p.fecha_estimada, p.fecha_entrega_real,
       p.estado, it.producto, it.valor,
       p.abonado_previo + coalesce(ab.abonado, 0) as abonado,
       it.valor - p.abonado_previo - coalesce(ab.abonado, 0) as saldo,
       coalesce(co.costo_pagado, 0) as costo_pagado,
       case when it.valor is not null and co.costo_pagado is not null then it.valor - co.costo_pagado end as utilidad,
       c.nombre as cliente, c.telefono, pr.nombre as proveedor,
       case when p.estado in ('recibido_en_tienda','entregado','cancelado') or p.fecha_estimada is null then null
            else p.fecha_estimada - current_date end as dias_para_entrega,
       case
         when p.estado = 'cancelado' then 'CANCELADO'
         when p.estado = 'entregado' then 'OK'
         when coalesce(it.falta_valor, true) then 'FALTA VALOR'
         when p.estado = 'por_pedir' then 'POR PEDIR'
         when p.estado = 'recibido_en_tienda' then 'EN TIENDA'
         when p.fecha_estimada < current_date then 'ATRASADO'
         when p.fecha_estimada <= current_date + 2 then 'ENTREGA PRÓXIMA'
         else 'EN PLAZO'
       end as alerta,
       p.observaciones
from pedidos p
left join it on it.pedido_id = p.id
left join ab on ab.pedido_id = p.id
left join co on co.pedido_id = p.id
left join terceros c  on c.id  = p.cliente_id
left join terceros pr on pr.id = p.proveedor_id;
