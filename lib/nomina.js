import 'server-only';
import { sql } from './db';
import { hoy as hoyCol } from './fechas';

export const FORMAS = { quincena: 'Sueldo por quincena', mes: 'Sueldo por mes', horas: 'Por horas', libre: 'Sin sueldo definido' };

// Egresos que son nómina: los de una categoría de nómina y los ligados a una persona (alias m, cg)
export const ES_NOMINA = `m.tipo = 'egreso' and m.clase = 'operacion' and (cg.tipo = 'nomina' or m.persona_horas_id is not null)`;

const ultimoDia = ym => { const [a, m] = ym.split('-').map(Number); return `${ym}-${new Date(Date.UTC(a, m, 0)).getUTCDate()}`; };
const mesSiguiente = ym => { const [a, m] = ym.split('-').map(Number); return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`; };

// La quincena o el mes al que pertenece un día
export function periodoDe(dia, forma) {
  const ym = dia.slice(0, 7);
  if (forma === 'mes') return { desde: `${ym}-01`, hasta: ultimoDia(ym) };
  return dia.slice(8) < '16' ? { desde: `${ym}-01`, hasta: `${ym}-15` } : { desde: `${ym}-16`, hasta: ultimoDia(ym) };
}
export function periodoSiguiente(p, forma) {
  const ym = p.desde.slice(0, 7);
  return periodoDe(forma === 'quincena' && p.desde.endsWith('01') ? `${ym}-16` : `${mesSiguiente(ym)}-01`, forma);
}

// Quincenas o meses que la persona ha ganado hasta hoy (incluye completo el que va corriendo)
export function periodosGanados(sueldos, hoy) {
  const filas = [...sueldos].sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
  const r = [];
  filas.forEach((s, i) => {
    const tope = filas[i + 1]?.desde;
    for (let p = periodoDe(s.desde, s.forma); p.desde <= hoy && (!tope || p.desde < tope); p = periodoSiguiente(p, s.forma))
      if (Number(s.sueldo) > 0) r.push({ ...p, forma: s.forma, sueldo: Number(s.sueldo) });
  });
  return r;
}

// Cuenta de una persona con sueldo fijo: lo ganado − lo entregado, separando lo que viene de antes de la quincena o mes actual.
// Lo entregado antes del primer sueldo (y de las primeras horas) no se descuenta: esa plata es de cuando no se llevaba la cuenta.
export function cuentaPersona(p, sueldos, entregas, horas = []) {
  const hoy = hoyCol();
  if (!sueldos.length || !['quincena', 'mes'].includes(p.forma_pago)) return null;
  const orden = [...sueldos].sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
  const corte = [orden[0].desde, ...horas.map(h => h.fecha)].sort()[0];
  const forma = orden.filter(s => s.desde <= hoy).at(-1)?.forma ?? p.forma_pago;   // la que rige hoy (puede haber un cambio programado)
  const actual = periodoDe(hoy, forma);
  const ganados = periodosGanados(orden, hoy);
  const cuentan = entregas.filter(x => x.fecha >= corte && x.nomina_tipo !== 'extra');
  const suma = (l, f) => l.reduce((s, x) => s + Number(f(x)), 0);
  const antes = suma(ganados.filter(g => g.desde < actual.desde), g => g.sueldo) + suma(horas.filter(h => h.fecha < actual.desde), h => h.valor)
    - suma(cuentan.filter(x => x.fecha < actual.desde), x => x.monto);
  const sueldo = suma(ganados.filter(g => g.desde >= actual.desde), g => g.sueldo) + suma(horas.filter(h => h.fecha >= actual.desde), h => h.valor);
  const delPeriodo = cuentan.filter(x => x.fecha >= actual.desde);
  const adelantos = suma(delPeriodo.filter(x => x.nomina_tipo === 'adelanto'), x => x.monto);
  const pagos = suma(delPeriodo.filter(x => x.nomina_tipo !== 'adelanto'), x => x.monto);
  return { corte, forma, actual, ganados, antes: Math.round(antes), sueldo: Math.round(sueldo), adelantos, pagos, falta: Math.round(antes + sueldo - adelantos - pagos) };
}

// Todas las personas (o una) con su sueldo, lo que se les ha entregado y su cuenta
export async function personalNomina(personaId = null) {
  const [personas, sueldos, entregas, horas] = await Promise.all([
    sql('select * from personal_horas where $1::uuid is null or id = $1 order by activo desc, nombre', [personaId]),
    sql('select * from personal_sueldos where $1::uuid is null or persona_id = $1 order by desde', [personaId]),
    sql(`select m.id, m.persona_horas_id persona_id, m.fecha, m.monto, m.concepto, m.nomina_tipo, 'caja' origen, split_part(e.nombre, ' ', 1) empresa, m.creado_en
           from movimientos m join empresas e on e.id = m.empresa_id
           where m.tipo = 'egreso' and m.persona_horas_id is not null and ($1::uuid is null or m.persona_horas_id = $1)
         union all
         select id, persona_id, fecha, monto, nota, null, 'fuera', null, creado_en from pagos_horas_fuera where $1::uuid is null or persona_id = $1
         order by fecha desc, creado_en desc`, [personaId]),
    sql('select persona_id, fecha, horas * valor_hora valor from registro_horas where $1::uuid is null or persona_id = $1', [personaId]),
  ]);
  const de = (l, id) => l.filter(x => x.persona_id === id);
  return personas.map(p => {
    const s = de(sueldos, p.id), en = de(entregas, p.id), h = de(horas, p.id);
    const cuenta = cuentaPersona(p, s, en, h);
    const falta = cuenta ? cuenta.falta
      : p.forma_pago === 'horas' ? Math.round(h.reduce((x, r) => x + Number(r.valor), 0) - en.filter(r => r.nomina_tipo !== 'extra').reduce((x, r) => x + Number(r.monto), 0)) : null;
    return { ...p, sueldos: s, sueldo: s.at(-1) ?? null, entregas: en, cuenta, falta };
  });
}

// Personas para elegir en "¿A quién?" del Libro diario
export const personasNomina = (incluir = null) =>
  sql('select id, nombre from personal_horas where activo or id = $1 order by nombre', [incluir]);

// De quién habla el concepto de un egreso ("ADELANTO YOLMAN" → YOLMAN). Solo si es una sola persona.
const limpio = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
export function sugerirPersona(concepto, personas) {
  const palabras = limpio(concepto).split(/[^A-Z0-9]+/);
  const hay = personas.filter(p => palabras.includes(limpio(p.nombre).split(/\s+/)[0]));
  return hay.length === 1 ? hay[0].id : null;
}
export const sugerirTipo = concepto => (/\bPRIMAS?\b|BONIFIC|AGUINALDO/.test(limpio(concepto)) ? 'extra' : /ADELANT|ANTICIP|\bVALE\b/.test(limpio(concepto)) ? 'adelanto' : 'pago');
