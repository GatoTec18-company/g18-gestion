-- Inventario etapa 2: entradas de mercancía (EM), traslados entre empresas (TR) y daños o pérdidas (AI),
-- y la mercancía que va y vuelve de las tiendas a consignación. Nada de esto toca la caja ni el Libro diario.

create table inv_documentos (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),          -- la bodega que recibe (entrada) o de la que sale
  tipo              text not null check (tipo in ('entrada', 'traslado', 'ajuste')),
  numero            int not null,
  fecha             date not null,
  destino_id        uuid references empresas(id),                   -- traslado: la empresa que recibe
  compra_id         uuid references compras(id) on delete set null, -- entrada: la compra en línea que llegó
  proveedor         text,
  factura           text,
  motivo            text,
  nota              text,
  creado_por        uuid references usuarios(id),
  creado_en         timestamptz not null default now(),
  anulado_por       uuid references usuarios(id),
  anulado_en        timestamptz,
  motivo_anulacion  text,
  unique (empresa_id, tipo, numero),
  check ((tipo = 'traslado') = (destino_id is not null)),
  check (destino_id is null or destino_id <> empresa_id),
  check (tipo <> 'ajuste' or motivo is not null),
  check ((anulado_en is null) = (motivo_anulacion is null))
);
-- Una compra se recibe una sola vez
create unique index inv_documentos_compra_uq on inv_documentos (compra_id) where compra_id is not null and anulado_en is null;
create trigger inv_documentos_auditoria after insert or update or delete on inv_documentos for each row execute function auditar();
alter table inv_documentos enable row level security;   -- solo la app desde el servidor

alter table inv_movimientos drop constraint inv_movimientos_tipo_check;
alter table inv_movimientos add constraint inv_movimientos_tipo_check check (tipo in
  ('inicial', 'conteo', 'costo', 'entrada', 'traslado_sale', 'traslado_entra', 'ajuste', 'tienda_sale', 'tienda_vuelve', 'anulacion'));
alter table inv_movimientos
  add column documento_id uuid references inv_documentos(id) on delete restrict,
  add column origen_id    uuid,                                                          -- entrega o devolución de consignación
  add column linea_id     uuid references consig_entrega_lineas(id) on delete restrict,  -- línea de la entrega a la tienda
  add column anula_id     bigint references inv_movimientos(id);
create unique index inv_movimientos_anula_uq on inv_movimientos (anula_id) where anula_id is not null;   -- nada se anula dos veces
create index inv_movimientos_doc on inv_movimientos (documento_id) where documento_id is not null;
create index inv_movimientos_origen on inv_movimientos (origen_id) where origen_id is not null;

-- De qué bodega sale cada línea de una entrega a tienda (vacío = la de la empresa de la entrega)
alter table consig_entrega_lineas add column bodega_id uuid references empresas(id);

-- Igual que antes, con dos cambios: al anular una entrada sale con el costo con el que entró,
-- y lo que sale con serial dice cuánto costó.
create or replace function inv_aplicar() returns trigger language plpgsql as $$
declare i inventario; con_serial boolean; n int; nuevo numeric(16,2); falta boolean; hay int; costo_ser numeric;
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
        with salen as (update inv_seriales set disponible = false where empresa_id = new.empresa_id and producto_id = new.producto_id and disponible
          and upper(serial) in (select upper(s) from unnest(new.seriales) s) returning costo)
        select count(*), case when bool_or(costo is null) then null else round(avg(costo), 2) end into n, costo_ser from salen;
        new.costo_unitario := costo_ser;
      else
        update inv_seriales set costo = new.costo_unitario where empresa_id = new.empresa_id and producto_id = new.producto_id and disponible and upper(serial) in (select upper(s) from unnest(new.seriales) s);
        get diagnostics n = row_count;
      end if;
      if n <> cardinality(new.seriales) then raise exception 'Hay un serial que no está en el inventario'; end if;
    end if;
    select coalesce(sum(costo), 0), coalesce(bool_or(costo is null), false) into nuevo, falta
      from inv_seriales where empresa_id = new.empresa_id and producto_id = new.producto_id and disponible;
  elsif new.tipo = 'costo' then
    if new.costo_unitario is null then raise exception 'Falta el costo'; end if;
    nuevo := round(new.costo_unitario * i.existencias, 2); falta := false;
  elsif new.cantidad > 0 then
    nuevo := i.valor + round(coalesce(new.costo_unitario, 0) * new.cantidad, 2);
    falta := i.falta_costo or new.costo_unitario is null;
  elsif new.tipo = 'anulacion' and new.costo_unitario is not null then
    nuevo := case when hay = 0 then 0 else greatest(i.valor + round(new.costo_unitario * new.cantidad, 2), 0) end;
    falta := i.falta_costo and hay > 0;
  else
    nuevo := case when hay = 0 then 0 else round(i.valor * hay / i.existencias, 2) end;
    falta := i.falta_costo and hay > 0;
    new.costo_unitario := case when i.falta_costo then null else round(i.valor / i.existencias, 2) end;
  end if;

  new.valor := nuevo - i.valor; new.quedan := hay;
  update inventario set existencias = hay, valor = nuevo, falta_costo = falta where id = i.id;
  return new;
end $$;
