-- Corrección: borrar una compra NO debe borrar sus correos (se necesitan para volver a leerlos)
alter table compras_correos drop constraint compras_correos_compra_id_fkey;
alter table compras_correos add constraint compras_correos_compra_id_fkey
  foreign key (compra_id) references compras(id) on delete set null;
