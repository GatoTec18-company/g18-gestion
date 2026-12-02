-- Meta de ventas conjunta: una sola meta por mes para las dos empresas (G18 + Gatotec),
-- que se compara contra la suma de lo que venden las dos.
create table metas_conjuntas (
  mes          date primary key check (mes = date_trunc('month', mes)::date),
  meta_ventas  numeric(14,2) not null check (meta_ventas > 0)
);
alter table metas_conjuntas enable row level security;   -- solo la app desde el servidor

-- Las metas que ya había por empresa pasan a la conjunta (sumadas por mes)
insert into metas_conjuntas (mes, meta_ventas)
select mes, sum(meta_ventas) from metas_mes group by mes having sum(meta_ventas) > 0;
