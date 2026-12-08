-- Pagos de horas que no salen de la caja del Libro diario: los que se hicieron antes de usar el sistema
-- (vienen de la hoja "Registro HORAS") o que se pagaron por fuera. Solo bajan lo que se le debe a la persona.
create table pagos_horas_fuera (
  id          uuid primary key default gen_random_uuid(),
  persona_id  uuid not null references personal_horas(id) on delete cascade,
  fecha       date not null,
  monto       numeric(14,2) not null check (monto > 0),
  nota        text,
  registrado_por uuid references usuarios(id),
  creado_en   timestamptz not null default now()
);
create index pagos_horas_fuera_persona on pagos_horas_fuera (persona_id, fecha);
alter table pagos_horas_fuera enable row level security;   -- solo la app desde el servidor
create trigger pagos_horas_fuera_auditoria after insert or update or delete on pagos_horas_fuera for each row execute function auditar();
