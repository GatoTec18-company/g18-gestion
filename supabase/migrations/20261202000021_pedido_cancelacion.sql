-- Cancelar un pedido bajo encargo con su motivo (no se consiguió el producto, el cliente se arrepintió…)
-- y qué pasó con lo que el cliente ya había abonado.
alter table pedidos
  add column motivo_cancelacion       text,
  add column nota_cancelacion         text,
  add column cancelado_en             date,
  add column cancelado_por            uuid references usuarios(id),
  add column abonos_cancelacion       text check (abonos_cancelacion in ('devuelto', 'saldo_favor', 'retenido', 'sin_abonos')),
  add column devuelto                 numeric(14,2) check (devuelto is null or devuelto > 0),
  add column devolucion_movimiento_id uuid references movimientos(id) on delete set null;
