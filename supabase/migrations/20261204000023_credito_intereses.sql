-- Pagos de créditos: qué parte fue interés (no baja la deuda) y qué parte fue capital.
-- Cuota variable (aproximada) y tasa de interés opcional para sugerir los intereses.
alter table movimientos
  add column interes numeric(14,2) check (interes is null or (interes >= 0 and interes <= monto and credito_id is not null));

alter table creditos
  add column cuota_variable boolean not null default false,          -- la cuota cambia cada mes (la registrada es aproximada)
  add column tasa           numeric(7,4) check (tasa is null or (tasa >= 0 and tasa < 100)),   -- en %
  add column tasa_periodo   text check (tasa_periodo in ('mensual', 'anual'));

-- El saldo baja solo con el capital; los intereses se suman aparte.
-- Los pagos pueden salir de cualquiera de las dos empresas (se suman todos los del crédito).
drop view v_creditos;
create view v_creditos with (security_invoker = true) as
select c.*,
       coalesce((select sum(monto) from credito_cargos g where g.credito_id = c.id), 0) as cargos,
       coalesce((select sum(monto - coalesce(interes, 0)) from movimientos m where m.credito_id = c.id and m.tipo = 'egreso'), 0) as pagado,
       coalesce((select sum(coalesce(interes, 0)) from movimientos m where m.credito_id = c.id and m.tipo = 'egreso'), 0) as intereses,
       c.saldo_inicial
         + coalesce((select sum(monto) from credito_cargos g where g.credito_id = c.id), 0)
         - coalesce((select sum(monto - coalesce(interes, 0)) from movimientos m where m.credito_id = c.id and m.tipo = 'egreso'), 0) as saldo
from creditos c;
