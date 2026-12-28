-- Finanzas etapa 1: contar la caja cuando se quiera y pasar plata entre cuentas.
-- No cambia ningún movimiento ni conteo que ya exista.
alter table cuadres_caja add column billetes jsonb;                                        -- cuántos de cada billete, si se contó así
alter table cuadres_caja add column ajuste_id uuid references movimientos(id) on delete set null;   -- el ajuste que se confirmó
alter table cuadres_caja add column envio uuid unique;                                     -- evita guardar dos veces; vacío en los del cierre de mes
create index cuadres_caja_cuenta on cuadres_caja (cuenta_id, creado_en desc);
-- Un traslado son dos movimientos, uno que sale y uno que entra, y nunca más de dos
create unique index movimientos_traslado on movimientos (traslado_id, tipo) where traslado_id is not null;
