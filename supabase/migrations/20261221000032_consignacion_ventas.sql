-- Consignación etapa 2: reportes de venta (RV), devoluciones (DEV) y conciliaciones (AJ).
-- Todo sale de una línea de entrega concreta. Lo reportado sin aprobar queda "comprometido";
-- el kardex solo se mueve cuando la empresa aprueba, recibe o autoriza.

-- ───────── Reportes de venta (RV) ─────────
create table consig_ventas (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),
  numero            int not null,
  consignatario_id  uuid not null references consignatarios(id) on delete restrict,
  fecha             date not null,
  origen            text not null check (origen in ('tienda', 'empresa', 'conciliacion')),
  estado            text not null default 'reportado' check (estado in ('reportado', 'aprobado', 'rechazado', 'anulado')),
  observaciones     text,
  reportado_por     uuid references usuarios(id),
  reportado_en      timestamptz not null default now(),
  revisado_por      uuid references usuarios(id),
  revisado_en       timestamptz,
  motivo_rechazo    text,
  anulado_por       uuid references usuarios(id),
  anulado_en        timestamptz,
  motivo_anulacion  text,
  unique (empresa_id, numero),
  check (estado <> 'rechazado' or motivo_rechazo is not null),
  check (estado <> 'anulado' or motivo_anulacion is not null)
);
create index consig_ventas_c on consig_ventas (consignatario_id, estado);

create table consig_venta_lineas (
  id              uuid primary key default gen_random_uuid(),
  venta_id        uuid not null references consig_ventas(id) on delete cascade,
  linea_id        uuid not null references consig_entrega_lineas(id) on delete restrict,
  producto_id     uuid not null references productos(id) on delete restrict,
  cantidad        int not null check (cantidad > 0),
  precio_venta    numeric(14,2) not null check (precio_venta > 0),     -- precio real al que vendió la tienda (por unidad)
  descuento       numeric(14,2) not null default 0 check (descuento >= 0),   -- valor total de la línea
  impuesto        numeric(14,2) not null default 0 check (impuesto >= 0),    -- valor total de la línea
  precio_pactado  numeric(14,2) not null,                               -- copiado de la entrega
  seriales        text[],
  liquidacion_id  uuid,                                                 -- la etapa de liquidaciones lo llena (una sola vez)
  check (seriales is null or cardinality(seriales) = cantidad),
  check (descuento <= cantidad * precio_venta)
);
create index consig_venta_lineas_v on consig_venta_lineas (venta_id);
create index consig_venta_lineas_l on consig_venta_lineas (linea_id);

-- ───────── Devoluciones (DEV) ─────────
create table consig_devoluciones (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),
  numero            int not null,
  consignatario_id  uuid not null references consignatarios(id) on delete restrict,
  fecha             date not null,
  motivo            text not null,
  origen            text not null check (origen in ('tienda', 'empresa')),
  estado            text not null default 'registrada' check (estado in ('registrada', 'recibida', 'anulada')),
  observaciones     text,
  registrado_por    uuid references usuarios(id),
  registrado_en     timestamptz not null default now(),
  recibido_por      uuid references usuarios(id),
  recibido_en       timestamptz,
  recepcion_nota    text,
  anulado_por       uuid references usuarios(id),
  anulado_en        timestamptz,
  motivo_anulacion  text,
  unique (empresa_id, numero),
  check (estado <> 'anulada' or motivo_anulacion is not null)
);
create index consig_devoluciones_c on consig_devoluciones (consignatario_id, estado);

create table consig_devolucion_lineas (
  id              uuid primary key default gen_random_uuid(),
  devolucion_id   uuid not null references consig_devoluciones(id) on delete cascade,
  linea_id        uuid not null references consig_entrega_lineas(id) on delete restrict,
  producto_id     uuid not null references productos(id) on delete restrict,
  cantidad        int not null check (cantidad > 0),
  estado_fisico   text not null check (estado_fisico in ('bueno', 'averiado', 'incompleto')),
  seriales        text[],
  nota            text,
  check (seriales is null or cardinality(seriales) = cantidad)
);
create index consig_devolucion_lineas_d on consig_devolucion_lineas (devolucion_id);
create index consig_devolucion_lineas_l on consig_devolucion_lineas (linea_id);

-- ───────── Conciliaciones (AJ): conteo físico contra el sistema ─────────
create table consig_conciliaciones (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),
  numero            int not null,
  consignatario_id  uuid not null references consignatarios(id) on delete restrict,
  fecha             date not null,
  estado            text not null default 'abierta' check (estado in ('abierta', 'autorizada', 'anulada')),
  contado_por       text,                                -- quién hizo el conteo físico
  observaciones     text,
  creado_por        uuid references usuarios(id),
  creado_en         timestamptz not null default now(),
  autorizado_por    uuid references usuarios(id),
  autorizado_en     timestamptz,
  venta_id          uuid references consig_ventas(id),   -- reporte de venta creado por los faltantes que se cobran
  anulado_por       uuid references usuarios(id),
  anulado_en        timestamptz,
  motivo_anulacion  text,
  unique (empresa_id, numero),
  check (estado <> 'anulada' or motivo_anulacion is not null)
);
create index consig_conciliaciones_c on consig_conciliaciones (consignatario_id, estado);

create table consig_conciliacion_lineas (
  id               uuid primary key default gen_random_uuid(),
  conciliacion_id  uuid not null references consig_conciliaciones(id) on delete cascade,
  linea_id         uuid not null references consig_entrega_lineas(id) on delete restrict,
  producto_id      uuid not null references productos(id) on delete restrict,
  esperado         int not null check (esperado >= 0),    -- lo que el sistema dice que hay al contar
  fisico           int not null check (fisico >= 0),      -- lo que se contó
  diferencia       int generated always as (fisico - esperado) stored,
  tratamiento      text not null default 'ajuste' check (tratamiento in ('ajuste', 'cobro')),  -- faltante: lo asumimos o se le cobra a la tienda
  seriales         text[],                                -- seriales faltantes
  nota             text,
  check (tratamiento = 'ajuste' or fisico < esperado)
);
create index consig_conciliacion_lineas_c on consig_conciliacion_lineas (conciliacion_id);

-- Mes cerrado y auditoría
create trigger consig_ventas_mes_cerrado before insert or update of fecha, empresa_id or delete on consig_ventas
  for each row execute function bloquear_mes_cerrado_doc();
create trigger consig_devoluciones_mes_cerrado before insert or update of fecha, empresa_id or delete on consig_devoluciones
  for each row execute function bloquear_mes_cerrado_doc();
create trigger consig_conciliaciones_mes_cerrado before insert or update of fecha, empresa_id or delete on consig_conciliaciones
  for each row execute function bloquear_mes_cerrado_doc();

alter table consig_ventas enable row level security;
alter table consig_venta_lineas enable row level security;
alter table consig_devoluciones enable row level security;
alter table consig_devolucion_lineas enable row level security;
alter table consig_conciliaciones enable row level security;
alter table consig_conciliacion_lineas enable row level security;
create trigger consig_ventas_auditoria after insert or update or delete on consig_ventas for each row execute function auditar();
create trigger consig_venta_lineas_auditoria after insert or update or delete on consig_venta_lineas for each row execute function auditar();
create trigger consig_devoluciones_auditoria after insert or update or delete on consig_devoluciones for each row execute function auditar();
create trigger consig_devolucion_lineas_auditoria after insert or update or delete on consig_devolucion_lineas for each row execute function auditar();
create trigger consig_conciliaciones_auditoria after insert or update or delete on consig_conciliaciones for each row execute function auditar();
create trigger consig_conciliacion_lineas_auditoria after insert or update or delete on consig_conciliacion_lineas for each row execute function auditar();

-- Fotos de las devoluciones
alter table comprobantes add column consig_devolucion_id uuid references consig_devoluciones(id) on delete cascade;
alter table comprobantes drop constraint if exists comprobantes_check;
alter table comprobantes add constraint comprobantes_check
  check (num_nonnulls(movimiento_id, pedido_id, venta_id, factura_id, consignacion_pago_id, consig_entrega_id, consig_devolucion_id) = 1);
create index comprobantes_consig_dev_idx on comprobantes (consig_devolucion_id) where consig_devolucion_id is not null;

-- Estado de cada línea de entrega: en kardex, comprometido (ventas reportadas y devoluciones registradas sin cerrar) y libre
create view v_consig_lineas as
select l.id linea_id, l.entrega_id, e.empresa_id, e.consignatario_id, l.producto_id, l.cantidad entregado, l.precio_pactado, l.precio_sugerido, l.costo_unitario, l.seriales,
       coalesce((select sum(k.cantidad) from consig_kardex k where k.linea_id = l.id), 0)::int disponible,
       coalesce((select sum(vl.cantidad) from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id where vl.linea_id = l.id and v.estado = 'reportado'), 0)::int venta_pendiente,
       coalesce((select sum(dl.cantidad) from consig_devolucion_lineas dl join consig_devoluciones d on d.id = dl.devolucion_id where dl.linea_id = l.id and d.estado = 'registrada'), 0)::int devolucion_pendiente
from consig_entrega_lineas l join consig_entregas e on e.id = l.entrega_id
where e.estado in ('autorizada', 'recibida');

-- Seriales que ya no están libres en la tienda (vendidos, reportados, devueltos o ajustados como faltantes)
create view v_consig_seriales_usados as
select vl.linea_id, s serial from consig_venta_lineas vl join consig_ventas v on v.id = vl.venta_id, unnest(vl.seriales) s where v.estado in ('reportado', 'aprobado')
union all
select dl.linea_id, s from consig_devolucion_lineas dl join consig_devoluciones d on d.id = dl.devolucion_id, unnest(dl.seriales) s where d.estado in ('registrada', 'recibida')
union all
select cl.linea_id, s from consig_conciliacion_lineas cl join consig_conciliaciones c on c.id = cl.conciliacion_id, unnest(cl.seriales) s
  where c.estado = 'autorizada' and cl.tratamiento = 'ajuste';
