-- Avisos al teléfono (notificaciones push de la app instalada en la pantalla de inicio).
-- Cada teléfono o computador que activa los avisos guarda aquí su suscripción.
create table suscripciones_push (
  id          uuid primary key default gen_random_uuid(),
  usuario_id  uuid not null references usuarios(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  dispositivo text,
  creado_en   timestamptz not null default now(),
  usado_en    timestamptz
);
create index on suscripciones_push (usuario_id);
alter table suscripciones_push enable row level security;   -- solo la app desde el servidor

-- Alertas que ya se avisaron a cada persona (para no repetirlas). Cuando una alerta se resuelve se borra de aquí,
-- y si vuelve a aparecer se avisa de nuevo.
create table avisos_enviados (
  usuario_id uuid not null references usuarios(id) on delete cascade,
  clave      text not null,
  enviado_en timestamptz not null default now(),
  primary key (usuario_id, clave)
);
alter table avisos_enviados enable row level security;
