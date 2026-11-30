-- Compras que ya estaban registradas en el Libro diario (se pagaron antes o se anotaron a mano):
-- quedan completadas sin crear otro egreso, para no cobrar dos veces.
alter table compras add column pago_aparte boolean not null default false;
