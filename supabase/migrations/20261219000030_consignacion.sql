-- Mercancía en consignación: le dejamos productos (por unidad) a otra tienda, que entra a la app con su usuario,
-- marca lo que vendió y reporta los pagos; nosotros verificamos cada pago.

create table consignatarios (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas(id),             -- empresa dueña de la mercancía
  nombre      text not null,
  telefono    text,
  nota        text,
  usuario_id  uuid unique references usuarios(id) on delete set null,   -- con este usuario entra a ver su panel
  activo      boolean not null default true,
  creado_en   timestamptz not null default now()
);

create table consignacion_pagos (
  id              uuid primary key default gen_random_uuid(),
  consignatario_id uuid not null references consignatarios(id) on delete restrict,
  fecha           date not null,
  monto           numeric(14,2) not null check (monto > 0),
  medio           text,                    -- transferencia, efectivo, Nequi…
  referencia      text,
  nota            text,
  estado          text not null default 'por_verificar' check (estado in ('por_verificar', 'verificado', 'rechazado')),
  reportado_por   uuid references usuarios(id),
  reportado_en    timestamptz not null default now(),
  verificado_por  uuid references usuarios(id),
  verificado_en   timestamptz,
  motivo_rechazo  text,
  movimiento_id   uuid references movimientos(id) on delete set null   -- ingreso en el Libro diario, si se registró
);
create index consignacion_pagos_c on consignacion_pagos (consignatario_id, estado);

-- Cada unidad: en_tienda → vendido (por pagar) → pago_reportado → pagado. O devuelto.
create table consignacion_items (
  id              uuid primary key default gen_random_uuid(),
  consignatario_id uuid not null references consignatarios(id) on delete restrict,
  producto        text not null,
  referencia      text,                    -- serial, IMEI o código de la unidad
  costo           numeric(14,2) not null check (costo > 0),        -- lo que la tienda nos paga por la unidad
  precio_venta    numeric(14,2) check (precio_venta is null or precio_venta > 0),   -- nuestro precio de venta (guía)
  estado          text not null default 'en_tienda' check (estado in ('en_tienda', 'vendido', 'pago_reportado', 'pagado', 'devuelto')),
  enviado_en      date not null default current_date,
  vendido_en      date,
  devuelto_en     date,
  pago_id         uuid references consignacion_pagos(id) on delete set null,
  nota            text,
  creado_en       timestamptz not null default now()
);
create index consignacion_items_c on consignacion_items (consignatario_id, estado);

-- Trazabilidad de cada unidad: quién hizo qué y cuándo
create table consignacion_eventos (
  id          bigserial primary key,
  item_id     uuid not null references consignacion_items(id) on delete cascade,
  evento      text not null,
  detalle     text,
  usuario_id  uuid references usuarios(id),
  fecha       timestamptz not null default now()
);
create index consignacion_eventos_item on consignacion_eventos (item_id, fecha);

-- El comprobante del pago que sube la tienda
alter table comprobantes add column consignacion_pago_id uuid references consignacion_pagos(id) on delete cascade;
alter table comprobantes drop constraint if exists comprobantes_check;
alter table comprobantes add constraint comprobantes_check check (num_nonnulls(movimiento_id, pedido_id, venta_id, factura_id, consignacion_pago_id) = 1);
create index comprobantes_cons_idx on comprobantes (consignacion_pago_id) where consignacion_pago_id is not null;

alter table consignatarios enable row level security;        -- solo la app desde el servidor
alter table consignacion_pagos enable row level security;
alter table consignacion_items enable row level security;
alter table consignacion_eventos enable row level security;
create trigger consignatarios_auditoria after insert or update or delete on consignatarios for each row execute function auditar();
create trigger consignacion_pagos_auditoria after insert or update or delete on consignacion_pagos for each row execute function auditar();
create trigger consignacion_items_auditoria after insert or update or delete on consignacion_items for each row execute function auditar();
