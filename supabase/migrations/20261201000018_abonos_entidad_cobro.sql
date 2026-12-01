-- Seguimiento de los abonos de pedidos que paga una entidad (Addi, Sumas Pay, tarjeta, cooperativa):
-- se registra cuándo y en qué cuenta llegó la plata, igual que con las ventas financiadas.
alter table pedido_abonos
  add column recibido_en         date,
  add column recibido_monto      numeric(14,2) check (recibido_monto is null or recibido_monto > 0),
  add column recibido_cuenta_id  uuid references cuentas(id),
  add column cobro_movimiento_id uuid references movimientos(id) on delete set null;

create view v_abonos_entidad with (security_invoker = true) as
select p.empresa_id, a.id, a.pedido_id, p.numero, it.producto, t.nombre cliente, t.telefono,
       ef.nombre entidad, a.fecha, a.monto, a.comision, a.fecha_estimada_pago,
       a.recibido_en, a.recibido_monto, cu.nombre cuenta_recibido, a.creado_en,
       case
         when a.recibido_en is not null then 'Recibido'
         when a.fecha_estimada_pago is null then 'Sin fecha'
         when a.fecha_estimada_pago < current_date then 'Vencido'
         when a.fecha_estimada_pago <= current_date + 1 then 'Por vencer'
         else 'En plazo'
       end estado
from pedido_abonos a
join pedidos p on p.id = a.pedido_id
join entidades_financiacion ef on ef.id = a.entidad_id
left join terceros t on t.id = p.cliente_id
left join cuentas cu on cu.id = a.recibido_cuenta_id
left join lateral (select string_agg(descripcion, ' + ' order by descripcion) producto from pedido_items where pedido_id = p.id) it on true;
