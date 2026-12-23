-- Empleados de una tienda en consignación: cada uno entra con su usuario, ve la mercancía y reporta ventas.
-- La cuenta de la tienda (liquidaciones, pagos, saldos) sigue siendo solo del usuario ligado en consignatarios.usuario_id.
create table consig_empleados (
  id                uuid primary key default gen_random_uuid(),
  consignatario_id  uuid not null references consignatarios(id) on delete cascade,
  usuario_id        uuid not null unique references usuarios(id) on delete cascade,   -- un usuario trabaja en una sola tienda
  activo            boolean not null default true,
  creado_en         timestamptz not null default now()
);
create index consig_empleados_tienda on consig_empleados (consignatario_id);
alter table consig_empleados enable row level security;   -- solo la app desde el servidor
create trigger consig_empleados_auditoria after insert or update or delete on consig_empleados for each row execute function auditar();
