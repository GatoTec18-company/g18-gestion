-- Ventas y compras, etapa 1: cada venta con sus productos y con cómo pagó el cliente (VT).
-- Lo pagado de contado NO mueve la caja: la caja se sigue llevando con el total del día del Libro diario.
alter table ventas add column numero int;                                  -- VT-0001; vacío = registrada antes de esta etapa
alter table ventas add column al_contado boolean not null default false;   -- verdadero: nada queda por cobrar
alter table ventas add column anulada_en timestamptz;
alter table ventas add column anulada_por uuid;
alter table ventas add column envio uuid;                                  -- evita que un doble toque guarde la venta dos veces
create unique index ventas_numero_uq on ventas (empresa_id, numero) where numero is not null;
create unique index ventas_envio_uq on ventas (envio) where envio is not null;

-- Un producto que no está en el catálogo se vende escribiendo su nombre
alter table inv_venta_lineas alter column producto_id drop not null;
alter table inv_venta_lineas add column descripcion text;
alter table inv_venta_lineas add constraint inv_venta_lineas_que_check check (producto_id is not null or (descripcion is not null and not descontado));
