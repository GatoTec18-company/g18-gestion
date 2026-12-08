-- Personal que se paga por horas (ej. Mateo): se anotan las horas de cada día que viene,
-- se valoran con el valor hora (salario mínimo ÷ horas del mes) y se registra lo que se le paga.
-- Es del negocio (no de una empresa): se le puede pagar desde cualquiera de las dos.
create table personal_horas (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null unique,
  valor_hora  numeric(12,2) check (valor_hora is null or valor_hora > 0),   -- vacío = el valor hora general
  activo      boolean not null default true,
  creado_en   timestamptz not null default now()
);

create table registro_horas (
  id             uuid primary key default gen_random_uuid(),
  persona_id     uuid not null references personal_horas(id) on delete cascade,
  fecha          date not null,
  entrada        time,
  salida         time,
  horas          numeric(5,2) not null check (horas > 0 and horas <= 24),
  valor_hora     numeric(12,2) not null check (valor_hora > 0),   -- el de ese día (si después cambia el mínimo, lo viejo no cambia)
  nota           text,
  registrado_por uuid references usuarios(id),
  creado_en      timestamptz not null default now()
);
create index registro_horas_persona_fecha on registro_horas (persona_id, fecha);

-- Pagos: egresos del Libro diario ligados a la persona
alter table movimientos add column persona_horas_id uuid references personal_horas(id) on delete set null;

alter table personal_horas enable row level security;   -- solo la app desde el servidor
alter table registro_horas enable row level security;

-- Valores para calcular la hora: salario mínimo y horas de trabajo al mes (jornada de 42 h a la semana = 210 h)
insert into ajustes (clave, valor) values ('salario_minimo', '1750955'), ('horas_mes', '210') on conflict (clave) do nothing;

do $$ begin
  create trigger registro_horas_auditoria after insert or update or delete on registro_horas for each row execute function auditar();
  create trigger personal_horas_auditoria after insert or update or delete on personal_horas for each row execute function auditar();
exception when undefined_function then null; end $$;
