-- Inventario propio (etapa 1): un solo catálogo para todas las empresas, y existencias, costo y mínimo por empresa.
-- Todo cambio de existencias es un movimiento que no se edita ni se borra; de ahí sale cuánto hay y cuánto vale.

-- ───────── Un solo catálogo: el código no se repite entre empresas ─────────
drop index productos_codigo_uq;
create unique index productos_codigo_uq on productos (upper(codigo));

-- ───────── Lo que tiene cada empresa de cada producto (lo mantiene el trigger de movimientos) ─────────
create table inventario (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references empresas(id),
  producto_id  uuid not null references productos(id) on delete restrict,
  existencias  int not null default 0 check (existencias >= 0),
  valor        numeric(16,2) not null default 0,       -- lo que costó lo que hay; el costo promedio es valor / existencias
  falta_costo  boolean not null default false,         -- hay unidades que entraron sin saber su costo
  minimo       int check (minimo is null or minimo >= 0),   -- avisar con esta cantidad o menos; 0 = no avisar
  contado_en   timestamptz,                            -- último conteo físico (vacío = nunca se ha contado)
  unique (empresa_id, producto_id)
);

-- ───────── Conteos físicos (INV-0001) ─────────
create table inv_conteos (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas(id),
  numero      int not null,
  fecha       date not null,
  origen      text not null default 'pantalla' check (origen in ('pantalla', 'excel')),
  productos   int not null,                            -- cuántos productos se contaron
  nota        text,
  creado_por  uuid references usuarios(id),
  creado_en   timestamptz not null default now(),
  unique (empresa_id, numero)
);

-- ───────── Unidades con serial o IMEI ─────────
create table inv_seriales (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references empresas(id),
  producto_id  uuid not null references productos(id) on delete restrict,
  serial       text not null,
  costo        numeric(14,2) check (costo is null or costo >= 0),
  disponible   boolean not null default true,
  creado_en    timestamptz not null default now()
);
-- El mismo aparato no puede estar dos veces, ni en las dos empresas a la vez
create unique index inv_seriales_uq on inv_seriales (producto_id, upper(serial)) where disponible;
create index inv_seriales_e on inv_seriales (empresa_id, producto_id) where disponible;

-- ───────── Movimientos ─────────
create table inv_movimientos (
  id              bigserial primary key,
  empresa_id      uuid not null references empresas(id),
  producto_id     uuid not null references productos(id) on delete restrict,
  fecha           date not null,
  tipo            text not null check (tipo in ('inicial', 'conteo', 'costo')),
  cantidad        int not null,                        -- + entra, − sale; 0 solo al corregir un costo
  costo_unitario  numeric(14,2) check (costo_unitario is null or costo_unitario >= 0),
  seriales        text[],
  valor           numeric(16,2) not null default 0,    -- lo que cambió el valor del inventario (lo pone el trigger)
  quedan          int not null default 0,              -- existencias después del movimiento (lo pone el trigger)
  documento       text not null,
  conteo_id       uuid references inv_conteos(id) on delete restrict,
  nota            text,
  usuario_id      uuid references usuarios(id),
  creado_en       timestamptz not null default now(),
  check ((tipo = 'costo') = (cantidad = 0))
);
create index inv_movimientos_p on inv_movimientos (empresa_id, producto_id, id);

create function inv_aplicar() returns trigger language plpgsql as $$
declare i inventario; con_serial boolean; n int; nuevo numeric(16,2); falta boolean; hay int;
begin
  insert into inventario (empresa_id, producto_id) values (new.empresa_id, new.producto_id) on conflict do nothing;
  select * into i from inventario where empresa_id = new.empresa_id and producto_id = new.producto_id for update;
  select maneja_serial into con_serial from productos where id = new.producto_id;
  hay := i.existencias + new.cantidad;
  if hay < 0 then raise exception 'No hay suficientes unidades en el inventario'; end if;
  if con_serial and (new.seriales is null or (new.cantidad <> 0 and cardinality(new.seriales) <> abs(new.cantidad))) then
    raise exception 'Este producto necesita el serial de cada unidad del inventario';
  end if;

  if con_serial then
    if new.cantidad > 0 then
      insert into inv_seriales (empresa_id, producto_id, serial, costo) select new.empresa_id, new.producto_id, s, new.costo_unitario from unnest(new.seriales) s;
    else
      if new.cantidad < 0 then
        update inv_seriales set disponible = false where empresa_id = new.empresa_id and producto_id = new.producto_id and disponible and upper(serial) in (select upper(s) from unnest(new.seriales) s);
      else
        update inv_seriales set costo = new.costo_unitario where empresa_id = new.empresa_id and producto_id = new.producto_id and disponible and upper(serial) in (select upper(s) from unnest(new.seriales) s);
      end if;
      get diagnostics n = row_count;
      if n <> cardinality(new.seriales) then raise exception 'Hay un serial que no está en el inventario'; end if;
    end if;
    -- Con serial, el valor es la suma del costo exacto de cada unidad
    select coalesce(sum(costo), 0), coalesce(bool_or(costo is null), false) into nuevo, falta
      from inv_seriales where empresa_id = new.empresa_id and producto_id = new.producto_id and disponible;
  elsif new.tipo = 'costo' then
    if new.costo_unitario is null then raise exception 'Falta el costo'; end if;
    nuevo := round(new.costo_unitario * i.existencias, 2); falta := false;
  elsif new.cantidad > 0 then
    nuevo := i.valor + round(coalesce(new.costo_unitario, 0) * new.cantidad, 2);
    falta := i.falta_costo or new.costo_unitario is null;
  else
    -- Lo que sale se lleva el costo promedio
    nuevo := case when hay = 0 then 0 else round(i.valor * hay / i.existencias, 2) end;
    falta := i.falta_costo and hay > 0;
    new.costo_unitario := case when i.falta_costo then null else round(i.valor / i.existencias, 2) end;
  end if;

  new.valor := nuevo - i.valor; new.quedan := hay;
  update inventario set existencias = hay, valor = nuevo, falta_costo = falta where id = i.id;
  return new;
end $$;
create trigger inv_movimientos_aplicar before insert on inv_movimientos for each row execute function inv_aplicar();

create function inv_inmutable() returns trigger language plpgsql as $$
begin
  raise exception 'Los movimientos de inventario no se cambian: se corrigen con otro movimiento';
end $$;
create trigger inv_movimientos_inmutable before update or delete on inv_movimientos for each row execute function inv_inmutable();
create trigger inv_conteos_inmutable before update or delete on inv_conteos for each row execute function inv_inmutable();
create trigger inv_movimientos_mes_cerrado before insert on inv_movimientos for each row execute function bloquear_mes_cerrado_doc();

-- Historial: los conteos y los cambios de mínimo (las existencias ya tienen su propio registro)
create trigger inv_conteos_auditoria after insert on inv_conteos for each row execute function auditar();
create trigger inventario_auditoria after update of minimo on inventario for each row when (old.minimo is distinct from new.minimo) execute function auditar();

-- Solo la app desde el servidor
alter table inventario enable row level security;
alter table inv_conteos enable row level security;
alter table inv_seriales enable row level security;
alter table inv_movimientos enable row level security;
