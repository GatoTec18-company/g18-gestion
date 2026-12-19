-- Consignación por documentos (etapa 1): catálogo de productos, consignatarios ligados a terceros,
-- entregas con autorización y acta de recepción, y un kardex inmutable del que sale el inventario consignado.
-- Las tablas por unidad de la versión anterior (consignacion_items, _pagos, _eventos) quedan sin uso
-- hasta que las etapas de ventas y recaudos las reemplacen; no se borran todavía.

-- ───────── Consignatarios: datos comerciales ─────────
alter table consignatarios
  add column codigo        text,
  add column tercero_id    uuid references terceros(id) on delete restrict,   -- NIT, teléfono, correo y dirección
  add column ciudad        text,
  add column contacto      text,                                              -- persona responsable en la tienda
  add column condiciones   text,                                              -- condiciones comerciales pactadas
  add column modelo        text not null default 'precio' check (modelo in ('precio', 'comision')),
  add column comision_pct  numeric(5,2) check (comision_pct is null or comision_pct between 0 and 100),
  add column iva_pct       numeric(5,2) not null default 0 check (iva_pct between 0 and 100),
  add column retencion_pct numeric(5,2) not null default 0 check (retencion_pct between 0 and 100),
  add column plazo_dias    int not null default 30 check (plazo_dias between 0 and 365);

-- Código para las tiendas que ya existen: CS-001, CS-002… por empresa
update consignatarios c set codigo = 'CS-' || lpad(x.n::text, 3, '0')
from (select id, row_number() over (partition by empresa_id order by creado_en) n from consignatarios) x where x.id = c.id;
alter table consignatarios alter column codigo set not null;
create unique index consignatarios_codigo_uq on consignatarios (empresa_id, upper(codigo));
create unique index consignatarios_tercero_uq on consignatarios (empresa_id, tercero_id) where tercero_id is not null;
alter table consignatarios add constraint consignatarios_comision check (modelo <> 'comision' or comision_pct is not null);

-- ───────── Catálogo de productos ─────────
create table productos (
  id             uuid primary key default gen_random_uuid(),
  empresa_id     uuid not null references empresas(id),
  codigo         text not null,
  descripcion    text not null,
  referencia     text,                           -- marca, modelo, color…
  costo_ref      numeric(14,2) check (costo_ref is null or costo_ref >= 0),
  precio_ref     numeric(14,2) check (precio_ref is null or precio_ref >= 0),
  maneja_serial  boolean not null default false, -- si es true, cada unidad entregada lleva su serial o IMEI
  activo         boolean not null default true,
  creado_en      timestamptz not null default now()
);
create unique index productos_codigo_uq on productos (empresa_id, upper(codigo));
create index productos_desc_idx on productos (empresa_id, lower(descripcion));

-- ───────── Entregas en consignación (ENT) ─────────
create table consig_entregas (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),
  numero            int not null,
  consignatario_id  uuid not null references consignatarios(id) on delete restrict,
  fecha             date not null,
  bodega            text,                         -- bodega u origen de la mercancía (dato del documento)
  entrega_nombre    text,                         -- quién entrega
  recibe_nombre     text,                         -- quién recibe en la tienda
  observaciones     text,
  estado            text not null default 'borrador' check (estado in ('borrador', 'autorizada', 'recibida', 'anulada')),
  creado_por        uuid references usuarios(id),
  creado_en         timestamptz not null default now(),
  autorizado_por    uuid references usuarios(id),
  autorizado_en     timestamptz,
  recibido_por      uuid references usuarios(id),
  recibido_en       timestamptz,
  recepcion_nota    text,                         -- diferencias que reporta la tienda al recibir
  anulado_por       uuid references usuarios(id),
  anulado_en        timestamptz,
  motivo_anulacion  text,
  unique (empresa_id, numero),
  check (estado <> 'anulada' or motivo_anulacion is not null),
  check (estado in ('borrador', 'anulada') or autorizado_en is not null)
);
create index consig_entregas_c on consig_entregas (consignatario_id, estado);

create table consig_entrega_lineas (
  id               uuid primary key default gen_random_uuid(),
  entrega_id       uuid not null references consig_entregas(id) on delete cascade,
  orden            int not null,
  producto_id      uuid not null references productos(id) on delete restrict,
  cantidad         int not null check (cantidad > 0 and cantidad <= 10000),
  costo_unitario   numeric(14,2) not null check (costo_unitario >= 0),
  precio_pactado   numeric(14,2) not null check (precio_pactado > 0),   -- lo que la tienda nos paga por unidad (o base de la comisión)
  precio_sugerido  numeric(14,2) check (precio_sugerido is null or precio_sugerido > 0),
  seriales         text[],
  check (seriales is null or cardinality(seriales) = cantidad),
  unique (entrega_id, orden)
);
create index consig_entrega_lineas_p on consig_entrega_lineas (producto_id);

-- ───────── Kardex: cada movimiento de mercancía consignada. No se edita ni se borra. ─────────
create table consig_kardex (
  id                bigserial primary key,
  empresa_id        uuid not null references empresas(id),
  consignatario_id  uuid not null references consignatarios(id) on delete restrict,
  producto_id       uuid not null references productos(id) on delete restrict,
  linea_id          uuid not null references consig_entrega_lineas(id) on delete restrict,  -- línea de entrega de la que sale
  fecha             date not null,
  tipo              text not null check (tipo in ('entrega', 'venta', 'devolucion', 'ajuste', 'reversion')),
  cantidad          int not null check (cantidad <> 0),   -- + suma a lo que tiene la tienda, − resta
  documento         text not null,                        -- ENT-0001, RV-0003…
  doc_id            uuid not null,
  nota              text,
  usuario_id        uuid references usuarios(id),
  creado_en         timestamptz not null default now()
);
create index consig_kardex_c on consig_kardex (consignatario_id, producto_id);
create index consig_kardex_l on consig_kardex (linea_id);

create function consig_kardex_inmutable() returns trigger language plpgsql as $$
begin
  raise exception 'El kardex de consignación no se modifica: registre una reversión';
end $$;
create trigger consig_kardex_inmutable before update or delete on consig_kardex
  for each row execute function consig_kardex_inmutable();

-- Lo que queda de cada línea de entrega: nunca puede quedar negativo
create function consig_kardex_saldo() returns trigger language plpgsql as $$
declare s int;
begin
  select coalesce(sum(cantidad), 0) into s from consig_kardex where linea_id = new.linea_id;
  if s < 0 then raise exception 'La cantidad supera lo que queda de esa entrega en la tienda'; end if;
  return null;
end $$;
create constraint trigger consig_kardex_saldo after insert on consig_kardex
  deferrable initially deferred for each row execute function consig_kardex_saldo();

-- ───────── Mes cerrado: los documentos y el kardex tampoco se pueden fechar ni cambiar en él ─────────
create function bloquear_mes_cerrado_doc() returns trigger language plpgsql as $$
begin
  if (tg_op <> 'DELETE' and exists (select 1 from cierres_mes c where c.empresa_id = new.empresa_id and c.mes = date_trunc('month', new.fecha)::date))
     or (tg_op <> 'INSERT' and exists (select 1 from cierres_mes c where c.empresa_id = old.empresa_id and c.mes = date_trunc('month', old.fecha)::date)) then
    raise exception 'El mes % ya está cerrado', to_char(coalesce(new.fecha, old.fecha), 'YYYY-MM');
  end if;
  return coalesce(new, old);
end $$;
create trigger consig_entregas_mes_cerrado before insert or update of fecha, empresa_id or delete on consig_entregas
  for each row execute function bloquear_mes_cerrado_doc();
create trigger consig_kardex_mes_cerrado before insert on consig_kardex
  for each row execute function bloquear_mes_cerrado_doc();

-- ───────── Inventario consignado (calculado del kardex) ─────────
create view v_consig_inventario as
select k.empresa_id, k.consignatario_id, k.producto_id,
       sum(k.cantidad) filter (where k.tipo = 'entrega')                                   as entregado,
       -sum(k.cantidad) filter (where k.tipo = 'venta')                                    as vendido,
       -sum(k.cantidad) filter (where k.tipo = 'devolucion')                               as devuelto,
       sum(k.cantidad) filter (where k.tipo in ('ajuste', 'reversion'))                    as ajustado,
       sum(k.cantidad)                                                                     as disponible,
       sum(k.cantidad * l.precio_pactado)                                                  as valor_pactado,
       sum(k.cantidad * l.costo_unitario)                                                  as valor_costo
from consig_kardex k join consig_entrega_lineas l on l.id = k.linea_id
group by k.empresa_id, k.consignatario_id, k.producto_id;

-- ───────── Adjuntos de las entregas ─────────
alter table comprobantes add column consig_entrega_id uuid references consig_entregas(id) on delete cascade;
alter table comprobantes drop constraint if exists comprobantes_check;
alter table comprobantes add constraint comprobantes_check
  check (num_nonnulls(movimiento_id, pedido_id, venta_id, factura_id, consignacion_pago_id, consig_entrega_id) = 1);
create index comprobantes_consig_ent_idx on comprobantes (consig_entrega_id) where consig_entrega_id is not null;

alter table productos enable row level security;
alter table consig_entregas enable row level security;
alter table consig_entrega_lineas enable row level security;
alter table consig_kardex enable row level security;
create trigger productos_auditoria after insert or update or delete on productos for each row execute function auditar();
create trigger consig_entregas_auditoria after insert or update or delete on consig_entregas for each row execute function auditar();
create trigger consig_entrega_lineas_auditoria after insert or update or delete on consig_entrega_lineas for each row execute function auditar();
