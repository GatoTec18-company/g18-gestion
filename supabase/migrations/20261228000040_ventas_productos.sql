-- Inventario etapa 3: qué productos se vendieron (VP). Descuenta de la bodega y guarda el costo de lo vendido.
-- Es solo el detalle: la plata sigue siendo el total del día en el Libro diario (o la venta financiada).
alter table inv_documentos drop constraint inv_documentos_tipo_check;
alter table inv_documentos add constraint inv_documentos_tipo_check check (tipo in ('entrada', 'traslado', 'ajuste', 'venta'));
alter table inv_documentos add column venta_id uuid references ventas(id) on delete set null;   -- venta por confirmar (Addi, tarjeta…); vacío = venta del día
alter table inv_documentos add constraint inv_documentos_venta_check check (venta_id is null or tipo = 'venta');
create unique index inv_documentos_venta_uq on inv_documentos (venta_id) where venta_id is not null and anulado_en is null;
create index inv_documentos_dia on inv_documentos (empresa_id, fecha) where tipo = 'venta';

alter table inv_movimientos drop constraint inv_movimientos_tipo_check;
alter table inv_movimientos add constraint inv_movimientos_tipo_check check (tipo in
  ('inicial', 'conteo', 'costo', 'entrada', 'traslado_sale', 'traslado_entra', 'ajuste', 'tienda_sale', 'tienda_vuelve', 'venta', 'anulacion'));

create table inv_venta_lineas (
  id            uuid primary key default gen_random_uuid(),
  documento_id  uuid not null references inv_documentos(id) on delete restrict,
  orden         int not null,
  producto_id   uuid not null references productos(id) on delete restrict,
  cantidad      int not null check (cantidad > 0),
  precio        numeric(14,2) not null check (precio > 0),       -- por unidad
  costo_total   numeric(16,2) check (costo_total >= 0),          -- de todas las unidades; vacío = no se sabe
  seriales      text[],
  descontado    boolean not null,                                -- falso: el producto no se había contado, o se contó después de esta venta
  unique (documento_id, orden),
  check (seriales is null or cardinality(seriales) = cantidad)
);
create index inv_venta_lineas_p on inv_venta_lineas (producto_id);
create trigger inv_venta_lineas_auditoria after insert or update or delete on inv_venta_lineas for each row execute function auditar();
alter table inv_venta_lineas enable row level security;   -- solo la app desde el servidor

-- Lo vendido en un mes cerrado no se cambia
create trigger inv_documentos_mes_cerrado before insert on inv_documentos for each row execute function bloquear_mes_cerrado_doc();
create trigger inv_documentos_venta_mes_cerrado before update of fecha, empresa_id, anulado_en on inv_documentos
  for each row when (new.tipo = 'venta') execute function bloquear_mes_cerrado_doc();
