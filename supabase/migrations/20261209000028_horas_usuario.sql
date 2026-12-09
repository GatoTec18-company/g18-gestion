-- Cada persona que se paga por horas puede tener su usuario de la app: así entra y ve cuánto le debe la empresa
-- (solo lo suyo, sin poder cambiar nada).
alter table personal_horas add column usuario_id uuid references usuarios(id) on delete set null;
create unique index personal_horas_usuario on personal_horas (usuario_id) where usuario_id is not null;
