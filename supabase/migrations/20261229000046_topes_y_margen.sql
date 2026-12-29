-- Finanzas etapas 3 y 4: tope mensual por categoría de gasto y margen aproximado para estimar la utilidad.
-- Quedan vacíos: nada cambia hasta que alguien los escriba.
alter table categorias_gasto add column tope numeric(14,2) check (tope > 0);
alter table empresas add column margen_estimado numeric(5,2) check (margen_estimado > 0 and margen_estimado < 100);   -- de cada $100 vendidos, cuánto queda después del costo
