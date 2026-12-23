-- Nómina: el personal con sueldo fijo se suma al que se paga por horas (misma lista de personas, tabla personal_horas).
-- Es del negocio: a cada persona se le puede dar plata desde cualquiera de las dos empresas.
alter table personal_horas add column forma_pago text not null default 'horas' check (forma_pago in ('horas', 'quincena', 'mes', 'libre'));
comment on column personal_horas.forma_pago is 'horas = por horas · quincena/mes = sueldo fijo · libre = sin sueldo definido, solo se suma lo que se le da';

-- Sueldo vigente desde el inicio de una quincena o de un mes. Si cambia, lo anterior conserva su valor. Sueldo 0 = dejó de trabajar.
create table personal_sueldos (
  id          uuid primary key default gen_random_uuid(),
  persona_id  uuid not null references personal_horas(id) on delete cascade,
  desde       date not null,
  forma       text not null check (forma in ('quincena', 'mes')),
  sueldo      numeric(14,2) not null check (sueldo >= 0),
  creado_por  uuid references usuarios(id),
  creado_en   timestamptz not null default now(),
  unique (persona_id, desde),
  check (extract(day from desde) = 1 or (forma = 'quincena' and extract(day from desde) = 16))
);
alter table personal_sueldos enable row level security;   -- solo la app desde el servidor
create trigger personal_sueldos_auditoria after insert or update or delete on personal_sueldos for each row execute function auditar();

-- Cada egreso ligado a una persona (persona_horas_id) dice si fue un adelanto o un pago
alter table movimientos add column nomina_tipo text check (nomina_tipo in ('adelanto', 'pago'));
create index movimientos_persona on movimientos (persona_horas_id, fecha) where persona_horas_id is not null;

-- Decir de quién fue un egreso no mueve plata: se permite aunque el mes esté cerrado. Cualquier otro cambio sigue bloqueado.
create or replace function bloquear_mes_cerrado() returns trigger language plpgsql as $$
declare r movimientos;
begin
  if tg_op = 'UPDATE' and to_jsonb(new) - 'persona_horas_id' - 'nomina_tipo' = to_jsonb(old) - 'persona_horas_id' - 'nomina_tipo' then
    return new;
  end if;
  r := coalesce(new, old);
  if exists (select 1 from cierres_mes c where c.empresa_id = r.empresa_id and c.mes = date_trunc('month', r.fecha)::date)
     or (tg_op = 'UPDATE' and exists (select 1 from cierres_mes c where c.empresa_id = old.empresa_id and c.mes = date_trunc('month', old.fecha)::date)) then
    raise exception 'El mes % ya está cerrado', to_char(r.fecha, 'YYYY-MM');
  end if;
  return coalesce(new, old);
end $$;
