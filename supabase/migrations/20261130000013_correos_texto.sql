-- Se guarda el texto de cada correo de Amazon para poder volver a leerlo si cambia el formato
alter table compras_correos
  add column de     text,
  add column fecha  timestamptz,
  add column texto  text;
