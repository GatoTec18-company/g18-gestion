-- =====================================================================
-- Compras en línea (Amazon) que llegan solas desde el correo.
-- Quedan "por registrar el pago" hasta que se elige empresa, cuenta y bolsillo.
-- =====================================================================
create table ajustes (
  clave  text primary key,
  valor  text not null,
  actualizado_en timestamptz not null default now()
);
alter table ajustes enable row level security;   -- solo la app desde el servidor

create table compras (
  id                uuid primary key default gen_random_uuid(),
  tienda            text not null default 'Amazon',
  numero_pedido     text,
  fecha             date not null default current_date,
  producto          text,
  total             numeric(14,2) check (total is null or total >= 0),
  estado            text not null default 'pedido' check (estado in ('pedido', 'enviado', 'entregado', 'cancelado')),
  entrega_estimada  date,
  asunto            text,                      -- asunto del último correo (para revisar si algo no se leyó bien)
  origen            text not null default 'correo' check (origen in ('correo', 'manual')),
  empresa_id        uuid references empresas(id) on delete set null,   -- se define al registrar el pago
  movimiento_id     uuid references movimientos(id) on delete set null,
  pedido_id         uuid references pedidos(id) on delete set null,    -- si fue para un pedido de cliente
  nota              text,
  creado_en         timestamptz not null default now(),
  actualizado_en    timestamptz not null default now()
);
create unique index compras_pedido_uq on compras (tienda, numero_pedido) where numero_pedido is not null;
create index compras_estado_idx on compras (estado, fecha);

-- Correos ya leídos (para no procesar dos veces el mismo)
create table compras_correos (
  correo_id   text primary key,
  compra_id   uuid references compras(id) on delete cascade,
  asunto      text,
  recibido_en timestamptz not null default now()
);

alter table compras enable row level security;
create policy compras_todo on compras for all to authenticated
  using (empresa_id is null or es_miembro(empresa_id)) with check (empresa_id is null or es_miembro(empresa_id));
alter table compras_correos enable row level security;

create trigger compras_auditoria after insert or update or delete on compras
  for each row execute function auditar();
