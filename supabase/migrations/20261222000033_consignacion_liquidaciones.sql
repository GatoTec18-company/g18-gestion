-- Consignación etapa 3: liquidaciones (LIQ) y recaudos (RC).
-- Una liquidación toma las ventas aprobadas que aún no se han liquidado (cada línea se liquida una sola vez)
-- y calcula lo que la tienda nos debe según su modelo (precio pactado o comisión), con IVA y retención.
-- Un recaudo es plata que la tienda nos paga: se reporta, se verifica (y puede entrar al Libro diario)
-- y se aplica a las liquidaciones más antiguas con saldo.

create table consig_liquidaciones (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),
  numero            int not null,
  consignatario_id  uuid not null references consignatarios(id) on delete restrict,
  fecha             date not null,
  corte             date not null,                 -- ventas aprobadas con fecha hasta este día
  vence             date not null,
  modelo            text not null check (modelo in ('precio', 'comision')),
  comision_pct      numeric(5,2),
  iva_pct           numeric(5,2) not null default 0,
  retencion_pct     numeric(5,2) not null default 0,
  unidades          int not null,
  venta_bruta       numeric(14,2) not null,        -- lo que la tienda vendió (precio − descuento)
  valor_pactado     numeric(14,2) not null,        -- unidades × precio pactado
  comision          numeric(14,2) not null default 0,
  subtotal          numeric(14,2) not null,        -- base: pactado, o venta − comisión
  iva               numeric(14,2) not null default 0,
  retencion         numeric(14,2) not null default 0,
  total             numeric(14,2) not null check (total > 0),
  estado            text not null default 'emitida' check (estado in ('emitida', 'anulada')),
  observaciones     text,
  creado_por        uuid references usuarios(id),
  creado_en         timestamptz not null default now(),
  anulado_por       uuid references usuarios(id),
  anulado_en        timestamptz,
  motivo_anulacion  text,
  unique (empresa_id, numero),
  check (estado <> 'anulada' or motivo_anulacion is not null)
);
create index consig_liquidaciones_c on consig_liquidaciones (consignatario_id, estado);

alter table consig_venta_lineas add constraint consig_venta_lineas_liq_fk foreign key (liquidacion_id) references consig_liquidaciones(id);
create index consig_venta_lineas_liq on consig_venta_lineas (liquidacion_id) where liquidacion_id is not null;

create table consig_recaudos (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),
  numero            int not null,
  consignatario_id  uuid not null references consignatarios(id) on delete restrict,
  fecha             date not null,
  monto             numeric(14,2) not null check (monto > 0),
  medio             text not null check (medio in ('efectivo', 'transferencia', 'consignacion', 'otro')),
  referencia        text,
  origen            text not null check (origen in ('tienda', 'empresa')),
  estado            text not null default 'reportado' check (estado in ('reportado', 'verificado', 'rechazado', 'anulado')),
  nota              text,
  movimiento_id     uuid references movimientos(id) on delete set null,   -- ingreso en el Libro diario, si se registró
  reportado_por     uuid references usuarios(id),
  reportado_en      timestamptz not null default now(),
  verificado_por    uuid references usuarios(id),
  verificado_en     timestamptz,
  motivo_rechazo    text,
  anulado_por       uuid references usuarios(id),
  anulado_en        timestamptz,
  motivo_anulacion  text,
  unique (empresa_id, numero),
  check (estado <> 'rechazado' or motivo_rechazo is not null),
  check (estado <> 'anulado' or motivo_anulacion is not null)
);
create index consig_recaudos_c on consig_recaudos (consignatario_id, estado);

-- Qué parte de cada recaudo verificado pagó cada liquidación
create table consig_aplicaciones (
  id               uuid primary key default gen_random_uuid(),
  recaudo_id       uuid not null references consig_recaudos(id) on delete cascade,
  liquidacion_id   uuid not null references consig_liquidaciones(id) on delete cascade,
  monto            numeric(14,2) not null check (monto > 0),
  creado_en        timestamptz not null default now(),
  unique (recaudo_id, liquidacion_id)
);
create index consig_aplicaciones_l on consig_aplicaciones (liquidacion_id);

-- Nunca aplicar más de lo que vale el recaudo ni más de lo que debe la liquidación
create function consig_aplicacion_tope() returns trigger language plpgsql as $$
declare r numeric; l numeric;
begin
  select r2.monto - coalesce((select sum(monto) from consig_aplicaciones where recaudo_id = new.recaudo_id), 0) into r from consig_recaudos r2 where r2.id = new.recaudo_id;
  select l2.total - coalesce((select sum(monto) from consig_aplicaciones where liquidacion_id = new.liquidacion_id), 0) into l from consig_liquidaciones l2 where l2.id = new.liquidacion_id;
  if r < -0.004 or l < -0.004 then raise exception 'El pago aplicado supera lo que queda del recaudo o de la liquidación'; end if;
  return null;
end $$;
create constraint trigger consig_aplicaciones_tope after insert or update on consig_aplicaciones
  deferrable initially deferred for each row execute function consig_aplicacion_tope();

-- Saldos
create view v_consig_liquidaciones as
select l.*, coalesce(a.pagado, 0) pagado, l.total - coalesce(a.pagado, 0) saldo
from consig_liquidaciones l left join (select liquidacion_id, sum(monto) pagado from consig_aplicaciones group by 1) a on a.liquidacion_id = l.id;

create view v_consig_recaudos as
select r.*, coalesce(a.aplicado, 0) aplicado, r.monto - coalesce(a.aplicado, 0) sin_aplicar
from consig_recaudos r left join (select recaudo_id, sum(monto) aplicado from consig_aplicaciones group by 1) a on a.recaudo_id = r.id;

-- Mes cerrado, auditoría, seguridad
create trigger consig_liquidaciones_mes_cerrado before insert or update of fecha, empresa_id or delete on consig_liquidaciones
  for each row execute function bloquear_mes_cerrado_doc();
create trigger consig_recaudos_mes_cerrado before insert or update of fecha, empresa_id or delete on consig_recaudos
  for each row execute function bloquear_mes_cerrado_doc();
alter table consig_liquidaciones enable row level security;
alter table consig_recaudos enable row level security;
alter table consig_aplicaciones enable row level security;
create trigger consig_liquidaciones_auditoria after insert or update or delete on consig_liquidaciones for each row execute function auditar();
create trigger consig_recaudos_auditoria after insert or update or delete on consig_recaudos for each row execute function auditar();
create trigger consig_aplicaciones_auditoria after insert or update or delete on consig_aplicaciones for each row execute function auditar();

-- Soporte del pago
alter table comprobantes add column consig_recaudo_id uuid references consig_recaudos(id) on delete cascade;
alter table comprobantes drop constraint if exists comprobantes_check;
alter table comprobantes add constraint comprobantes_check
  check (num_nonnulls(movimiento_id, pedido_id, venta_id, factura_id, consignacion_pago_id, consig_entrega_id, consig_devolucion_id, consig_recaudo_id) = 1);
create index comprobantes_consig_rc_idx on comprobantes (consig_recaudo_id) where consig_recaudo_id is not null;
