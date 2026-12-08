-- Horas con 4 decimales: 4 h 40 min = 4,6667 h (con 2 decimales el valor del turno se corría unos pesos)
alter table registro_horas alter column horas type numeric(7,4);
