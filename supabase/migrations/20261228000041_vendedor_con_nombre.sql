-- Cuando un vendedor registraba su propia venta, quedaba a nombre de un "empleado" cuyo nombre era un código.
-- Esas ventas pasan al empleado verdadero y se quitan los empleados con código.
update ventas v set vendedor_id = bueno.id
  from empleados malo join empleados bueno on upper(bueno.id::text) = malo.nombre and bueno.empresa_id = malo.empresa_id
  where v.vendedor_id = malo.id;
delete from empleados malo using empleados bueno
  where upper(bueno.id::text) = malo.nombre and bueno.empresa_id = malo.empresa_id
    and not exists (select 1 from ventas v where v.vendedor_id = malo.id);
