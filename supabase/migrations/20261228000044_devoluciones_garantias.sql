-- Ventas y compras, etapa 4: cambios y devoluciones desde la venta original (DV) y seguimiento de garantías (GA).
alter type forma_pago_venta add value if not exists 'cambio';      -- lo que se cubre con el producto que el cliente devolvió (no es plata)

-- La mercancía que devuelve un cliente entra a la bodega con su propio documento
alter table inv_documentos drop constraint inv_documentos_tipo_check;
alter table inv_documentos add constraint inv_documentos_tipo_check check (tipo in ('entrada', 'traslado', 'ajuste', 'venta', 'devolucion'));
alter table inv_movimientos drop constraint inv_movimientos_tipo_check;
alter table inv_movimientos add constraint inv_movimientos_tipo_check check (tipo in
  ('inicial', 'conteo', 'costo', 'entrada', 'traslado_sale', 'traslado_entra', 'ajuste', 'tienda_sale', 'tienda_vuelve', 'venta', 'devolucion', 'anulacion'));

create table venta_devoluciones (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id),
  documento_id      uuid not null unique references inv_documentos(id),        -- de aquí sale el número DV
  venta_id          uuid not null references ventas(id),                       -- la venta original
  fecha             date not null,
  total             numeric(14,2) not null check (total > 0),                  -- lo que se le reconoce al cliente
  con_cambio        numeric(14,2) not null default 0 check (con_cambio >= 0),  -- la parte que usó en otros productos
  cambio_id         uuid references ventas(id),                                -- la venta de esos productos
  reembolso         numeric(14,2) not null default 0 check (reembolso >= 0),   -- plata que se le devolvió
  movimiento_id     uuid references movimientos(id) on delete set null,        -- su egreso en el Libro diario
  descontado        numeric(14,2) not null default 0 check (descontado >= 0),  -- se resta de lo que falta por cobrar de la venta
  venta_pago_id     uuid references venta_pagos(id),
  motivo            text not null,
  creado_por        uuid references usuarios(id),
  creado_en         timestamptz not null default now(),
  envio             uuid not null unique,                                      -- un doble toque no la guarda dos veces
  anulada_en        timestamptz,
  anulada_por       uuid references usuarios(id),
  motivo_anulacion  text,
  check (total = con_cambio + reembolso + descontado),
  check ((con_cambio > 0) = (cambio_id is not null)),
  check ((descontado > 0) = (venta_pago_id is not null))
);
create index venta_devoluciones_venta on venta_devoluciones (venta_id);
create index venta_devoluciones_fecha on venta_devoluciones (empresa_id, fecha);
create unique index venta_devoluciones_mov on venta_devoluciones (movimiento_id) where movimiento_id is not null;

create table venta_devolucion_lineas (
  id             uuid primary key default gen_random_uuid(),
  devolucion_id  uuid not null references venta_devoluciones(id),
  linea_id       uuid not null references inv_venta_lineas(id),
  cantidad       int not null check (cantidad > 0),
  valor          numeric(14,2) not null check (valor >= 0),      -- lo reconocido por todas las unidades
  costo_total    numeric(16,2) check (costo_total >= 0),         -- lo que habían costado; vacío = no se sabe
  seriales       text[],
  bueno          boolean not null,                               -- falso: dañado, no vuelve a la bodega
  volvio         boolean not null,                               -- entró a la bodega
  check (seriales is null or cardinality(seriales) = cantidad),
  check (bueno or not volvio)
);
create index venta_devolucion_lineas_dev on venta_devolucion_lineas (devolucion_id);
create index venta_devolucion_lineas_lin on venta_devolucion_lineas (linea_id);

create trigger venta_devoluciones_auditoria after insert or update or delete on venta_devoluciones for each row execute function auditar();
create trigger venta_devoluciones_mes_cerrado before insert or update of fecha, empresa_id, anulada_en or delete on venta_devoluciones for each row execute function bloquear_mes_cerrado_doc();
alter table venta_devoluciones enable row level security;        -- solo la app desde el servidor
alter table venta_devolucion_lineas enable row level security;

-- Lo devuelto que se descuenta de lo que debe la entidad (o el cliente). La venta original no se toca.
alter table venta_pagos add column devuelto numeric(14,2) not null default 0 check (devuelto >= 0 and devuelto <= monto);
create or replace view v_cuentas_por_cobrar with (security_invoker = true) as
with rec as (
  select venta_pago_id, sum(monto) recibido, max(fecha) ultima, (array_agg(cuenta_id order by fecha desc))[1] cuenta_id
  from cobros group by 1
), base as (
  select v.empresa_id, vp.id as venta_pago_id, v.id as venta_id, v.fecha as fecha_venta,
         v.numero_factura, t.nombre as cliente, t.documento, t.telefono, e.nombre as vendedor,
         vp.forma, ef.nombre as entidad, vp.detalle, vp.referencia, v.producto, vp.monto,
         vp.recibido_previo + coalesce(rec.recibido, 0) as recibido,
         vp.monto - vp.devuelto - vp.recibido_previo - coalesce(rec.recibido, 0) as pendiente,
         vp.fecha_estimada_pago,
         coalesce(rec.ultima, vp.fecha_recibido_previo) as fecha_pago_real,
         cu.nombre as cuenta_pago,
         vp.aplicado_en_factura, vp.aplicado_en,
         v.revision, v.revisado_en, v.nota_revision, v.registrado_por, v.creado_en
  from venta_pagos vp
  join ventas v on v.id = vp.venta_id
  left join rec on rec.venta_pago_id = vp.id
  left join cuentas cu on cu.id = rec.cuenta_id
  left join terceros t on t.id = v.cliente_id
  left join empleados e on e.id = v.vendedor_id
  left join entidades_financiacion ef on ef.id = vp.entidad_id
  where vp.forma in ('financiada', 'credito_directo')
)
select base.*,
  case
    when revision = 'rechazada' then 'rechazada'
    when revision = 'pendiente' then 'por_confirmar'
    when pendiente > 0 then 'esperando_pago'
    when recibido = 0 and monto > 0 then 'cerrada'               -- se devolvió completa: no hay nada que cobrar ni que aplicar
    when not aplicado_en_factura then 'por_facturar'
    else 'cerrada'
  end as etapa,
  case
    when revision = 'rechazada' then 'Rechazada'
    when revision = 'pendiente' then 'Por confirmar'
    when pendiente <= 0 and recibido = 0 and monto > 0 then 'Devuelta'
    when pendiente <= 0 and aplicado_en_factura then 'Aplicado en factura'
    when pendiente <= 0 then 'Pagado: falta aplicar en factura'
    when fecha_estimada_pago is null then 'Por confirmar'
    when fecha_estimada_pago < current_date then 'Vencido'
    when fecha_estimada_pago <= current_date + 1 then 'Por vencer'
    else 'En plazo'
  end as estado
from base;

-- ───────── Garantías ─────────
create table garantias (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references empresas(id),
  numero       int not null,                                     -- GA-0001
  fecha        date not null,                                    -- cuándo se recibió
  venta_id     uuid references ventas(id),                       -- vacío: se vendió antes de llevar las ventas aquí
  producto     text not null,
  serial       text,
  comprado_en  date,
  cliente_id   uuid references terceros(id),
  falla        text not null,
  entrega_con  text,                                             -- con qué llegó: cargador, caja…
  proveedor    text,                                             -- a quién se le mandó
  prometida    date,                                             -- para cuándo se le dijo al cliente
  estado       text not null default 'recibida' check (estado in ('recibida', 'proveedor', 'lista', 'entregada')),
  resultado    text check (resultado in ('reparado', 'cambiado', 'plata', 'no_cubre', 'sin_falla')),
  creado_por   uuid references usuarios(id),
  creado_en    timestamptz not null default now(),
  movido_en    timestamptz not null default now(),               -- último paso
  envio        uuid not null unique,
  unique (empresa_id, numero),
  check (estado <> 'entregada' or resultado is not null)
);
create index garantias_abiertas on garantias (empresa_id, estado);
create index garantias_venta on garantias (venta_id) where venta_id is not null;
create table garantia_pasos (
  id           bigserial primary key,
  garantia_id  uuid not null references garantias(id),
  estado       text not null,
  nota         text,
  usuario_id   uuid references usuarios(id),
  creado_en    timestamptz not null default now()
);
create index garantia_pasos_g on garantia_pasos (garantia_id);
create trigger garantias_auditoria after insert or update or delete on garantias for each row execute function auditar();
alter table garantias enable row level security;
alter table garantia_pasos enable row level security;
