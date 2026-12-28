-- Ventas y compras, etapa 3: una compra a un proveedor con sus productos, su deuda y su pago (CP).
alter table facturas_proveedor add column numero_compra int;                                                  -- CP-0001; vacío = registrada antes de esta etapa
alter table facturas_proveedor add column documento_id uuid references inv_documentos(id);                    -- la entrada a la bodega (EM)
alter table facturas_proveedor add column pago_id uuid references movimientos(id) on delete set null;         -- lo que se pagó al registrarla
alter table facturas_proveedor add column creado_por uuid references usuarios(id);
alter table facturas_proveedor add column envio uuid;                                                         -- evita que un doble toque la guarde dos veces
alter table facturas_proveedor add column corte timestamptz;                                                  -- saldo inicial: cuándo se dijo "hoy le debo"
create unique index facturas_proveedor_numero_uq on facturas_proveedor (empresa_id, numero_compra) where numero_compra is not null;
create unique index facturas_proveedor_envio_uq on facturas_proveedor (envio) where envio is not null;
create unique index facturas_proveedor_documento_uq on facturas_proveedor (documento_id) where documento_id is not null;
create unique index facturas_proveedor_corte_uq on facturas_proveedor (proveedor_id) where corte is not null;

-- Pagos de la categoría de proveedores que en realidad no son de ninguno (una comisión, un flete)
alter table movimientos add column sin_proveedor boolean not null default false;
