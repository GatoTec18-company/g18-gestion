-- Primas y otros extras: cuentan como gasto de nómina, pero no se descuentan del sueldo ni de las horas de la persona.
alter table movimientos drop constraint movimientos_nomina_tipo_check;
alter table movimientos add constraint movimientos_nomina_tipo_check check (nomina_tipo in ('adelanto', 'pago', 'extra'));
