-- Comisión de cada entidad (Addi, Sumas Pay, tarjeta de crédito, cooperativas).
-- Se le cobra al cliente encima del valor: a la tienda le llega el valor completo.
alter table entidades_financiacion
  add column comision numeric(5,2) not null default 0 check (comision >= 0 and comision < 100);
update entidades_financiacion set comision = 10.58 where nombre ilike 'addi%';
update entidades_financiacion set comision = 1.5   where nombre ilike 'sumas%';
update entidades_financiacion set comision = 4.5   where nombre ilike 'tarjeta%';

-- Abonos de pedidos pagados con una entidad: la plata la gira la entidad después (no entra a una cuenta ese día)
alter table pedido_abonos
  add column entidad_id uuid references entidades_financiacion(id),
  add column comision numeric(14,2) not null default 0 check (comision >= 0),
  add column fecha_estimada_pago date,
  add constraint pedido_abonos_un_medio check (entidad_id is null or cuenta_id is null);
