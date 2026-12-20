-- Consignación etapa 5: cierre de la relación por período y limpieza del módulo anterior.
-- Un cierre (CIE-0001) congela todo lo de un consignatario con fecha hasta el corte: ningún documento
-- de ese período se puede crear, cambiar ni anular mientras el cierre esté vigente. Para corregir algo,
-- quien autoriza consignación reabre el cierre (con motivo) y se vuelve a cerrar después.

create table consig_cierres (
  id                  uuid primary key default gen_random_uuid(),
  empresa_id          uuid not null references empresas(id),
  numero              int not null,
  consignatario_id    uuid not null references consignatarios(id) on delete restrict,
  desde               date,                        -- día siguiente al cierre anterior (null: desde el principio)
  hasta               date not null,               -- fecha de corte
  estado              text not null default 'cerrado' check (estado in ('cerrado', 'reabierto')),
  resumen             jsonb not null,              -- foto de los números al cerrar (para el acta)
  salvedad            text,                        -- por qué se cerró con saldo o ventas sin liquidar
  creado_por          uuid references usuarios(id),
  creado_en           timestamptz not null default now(),
  reabierto_por       uuid references usuarios(id),
  reabierto_en        timestamptz,
  motivo_reapertura   text,
  unique (empresa_id, numero),
  check (desde is null or desde <= hasta),
  check (estado <> 'reabierto' or motivo_reapertura is not null)
);
create index consig_cierres_c on consig_cierres (consignatario_id, estado, hasta);
-- un solo cierre vigente por consignatario y fecha de corte
create unique index consig_cierres_uq on consig_cierres (consignatario_id, hasta) where estado = 'cerrado';

-- Candado: nada con fecha dentro de un período cerrado se crea, cambia ni borra
create function consig_bloquear_cerrado() returns trigger language plpgsql as $$
declare h date;
begin
  if tg_op <> 'INSERT' then
    select max(hasta) into h from consig_cierres where consignatario_id = old.consignatario_id and estado = 'cerrado';
    if h is not null and old.fecha <= h then
      raise exception 'El período de consignación hasta el % ya está cerrado para este consignatario: reábrelo para corregir', to_char(h, 'DD/MM/YYYY');
    end if;
  end if;
  if tg_op <> 'DELETE' then
    select max(hasta) into h from consig_cierres where consignatario_id = new.consignatario_id and estado = 'cerrado';
    if h is not null and new.fecha <= h then
      raise exception 'El período de consignación hasta el % ya está cerrado para este consignatario: usa una fecha posterior', to_char(h, 'DD/MM/YYYY');
    end if;
  end if;
  return coalesce(new, old);
end $$;

create trigger consig_entregas_periodo before insert or update or delete on consig_entregas for each row execute function consig_bloquear_cerrado();
create trigger consig_ventas_periodo before insert or update or delete on consig_ventas for each row execute function consig_bloquear_cerrado();
create trigger consig_devoluciones_periodo before insert or update or delete on consig_devoluciones for each row execute function consig_bloquear_cerrado();
create trigger consig_conciliaciones_periodo before insert or update or delete on consig_conciliaciones for each row execute function consig_bloquear_cerrado();
create trigger consig_liquidaciones_periodo before insert or update or delete on consig_liquidaciones for each row execute function consig_bloquear_cerrado();
create trigger consig_recaudos_periodo before insert or update or delete on consig_recaudos for each row execute function consig_bloquear_cerrado();
create trigger consig_kardex_periodo before insert on consig_kardex for each row execute function consig_bloquear_cerrado();

alter table consig_cierres enable row level security;
create trigger consig_cierres_auditoria after insert or update or delete on consig_cierres for each row execute function auditar();

-- ───────── Limpieza: el módulo por unidad que se reemplazó en la etapa 1 ─────────
-- Solo se borra si de verdad está vacío (en la nube tenía 0 unidades y 0 pagos).
do $$
begin
  if exists (select 1 from consignacion_items) or exists (select 1 from consignacion_pagos) then
    raise exception 'consignacion_items o consignacion_pagos tienen datos: revisar antes de borrar';
  end if;
end $$;
delete from comprobantes where consignacion_pago_id is not null;
alter table comprobantes drop constraint if exists comprobantes_check;
alter table comprobantes drop column consignacion_pago_id;
alter table comprobantes add constraint comprobantes_check
  check (num_nonnulls(movimiento_id, pedido_id, venta_id, factura_id, consig_entrega_id, consig_devolucion_id, consig_recaudo_id) = 1);
drop table consignacion_eventos;
drop table consignacion_items;
drop table consignacion_pagos;
