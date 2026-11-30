-- Número de orden en la tienda (Amazon, eBay…) de un pedido de cliente.
-- Con él, la compra que llega del correo se enlaza sola al pedido (sin registrar dos veces).
alter table pedidos add column orden_proveedor text;
alter table compras drop constraint compras_origen_check;
alter table compras add constraint compras_origen_check check (origen in ('correo', 'manual', 'pedido'));
