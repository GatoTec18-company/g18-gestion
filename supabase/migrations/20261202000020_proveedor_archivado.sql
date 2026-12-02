-- Proveedores eliminados que ya tenían pagos, facturas o pedidos: salen de las listas pero su historial queda.
alter table terceros add column proveedor_archivado boolean not null default false;
