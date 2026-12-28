// Subir la base a Supabase y respaldarla.
// Lee la conexión de la nube de .env.nube.local (NUBE_DATABASE_URL), que NO va al repositorio.
//
//   node scripts/nube.mjs probar     → prueba la conexión
//   node scripts/nube.mjs migrar     → crea/actualiza las tablas en Supabase (supabase/migrations)
//   node scripts/nube.mjs copiar     → copia TODOS los datos del Mac a Supabase (reemplaza lo que haya allá) y verifica
//   node scripts/nube.mjs respaldo   → descarga una copia de los datos de la nube a respaldos/nube_<fecha>.json.gz
//   node scripts/nube.mjs diario     → respaldo del día en respaldos/diarios (si ya está hecho, no hace nada)
//   node scripts/nube.mjs programar  → deja el respaldo diario automático en este Mac (12:30 y 18:30, y al iniciar sesión)
//   node scripts/nube.mjs restaurar <archivo>  → carga un respaldo en la base local g18_restaurada y comprueba que quedó igual.
//                                      No toca la nube. Para llevarlo a la nube: node scripts/nube.mjs copiar --desde g18_restaurada
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

pg.types.setTypeParser(1082, v => v);
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = f => Object.fromEntries(fs.readFileSync(path.join(RAIZ, f), 'utf8').split('\n')
  .filter(l => /^[A-Z_]+=/.test(l)).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
if (!fs.existsSync(path.join(RAIZ, '.env.nube.local'))) {
  console.error('Falta el archivo .env.nube.local con NUBE_DATABASE_URL=… (la conexión "Session pooler" de Supabase).');
  process.exit(1);
}
const NUBE = leer('.env.nube.local').NUBE_DATABASE_URL;
const LOCAL_BASE = leer('.env.local').DATABASE_URL;
const otraBase = b => LOCAL_BASE.replace(/\/[^/]+$/, `/${b}`);
const desde = process.argv.includes('--desde') ? process.argv[process.argv.indexOf('--desde') + 1] : null;
if (desde !== null && !/^g18_[a-z_]+$/.test(desde ?? '')) { console.error('Falta el nombre de la base después de --desde.'); process.exit(1); }
const LOCAL = desde ? otraBase(desde) : LOCAL_BASE;
const nubeLocal = /@(127\.0\.0\.1|localhost)[:/]/.test(NUBE); // solo para ensayos en el Mac
const nube = () => new pg.Client({ connectionString: NUBE, ssl: nubeLocal ? false : { rejectUnauthorized: false } });
const local = () => new pg.Client({ connectionString: LOCAL });
const host = new URL(NUBE).host;

// Tablas de la app (sin vistas), con sus columnas normales (sin columnas calculadas)
async function tablas(c) {
  const r = await c.query(`
    select t.table_name, array_agg(c.column_name::text order by c.ordinal_position) columnas
    from information_schema.tables t
    join information_schema.columns c on c.table_schema = t.table_schema and c.table_name = t.table_name
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.is_generated = 'NEVER'
    group by t.table_name order by t.table_name`);
  return r.rows;
}

// Cada fila como texto JSON hecho por Postgres: conserva la hora exacta y los archivos adjuntos (fotos y PDF)
const filasTexto = async (c, t) => (await c.query({ rowMode: 'array',
  text: `select row_to_json(x)::text from (select ${t.columnas.map(pg.escapeIdentifier).join(', ')} from public.${pg.escapeIdentifier(t.table_name)}) x` })).rows.map(r => r[0]);

async function probar() {
  const c = nube(); await c.connect();
  const r = await c.query('select version(), current_user');
  console.log('Conectado a', host, '·', r.rows[0].version.slice(0, 16), '· usuario', r.rows[0].current_user);
  await c.end();
}

async function migrar() {
  const c = nube(); await c.connect();
  try {
    await c.query(`create table if not exists public._migraciones (nombre text primary key, aplicada_en timestamptz not null default now());
                   alter table public._migraciones enable row level security;`);
    // Postgres que no es Supabase (Neon u otro): crear antes lo mínimo que Supabase trae
    const tieneAuth = (await c.query(`select 1 from pg_namespace where nspname = 'auth'`)).rowCount > 0;
    if (!tieneAuth) {
      await c.query(fs.readFileSync(path.join(RAIZ, 'supabase/nube/00_compat_postgres.sql'), 'utf8'));
      console.log('  ✓ compatibilidad (no es Supabase): roles y esquema auth creados');
    }
    const hechas = new Set((await c.query('select nombre from public._migraciones')).rows.map(r => r.nombre));
    const dir = path.join(RAIZ, 'supabase/migrations');
    const pendientes = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort().filter(f => !hechas.has(f));
    for (const f of pendientes) {
      await c.query('begin');
      try {
        await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));
        await c.query('insert into public._migraciones (nombre) values ($1)', [f]);
        await c.query('commit');
        console.log('  ✓', f);
      } catch (e) { await c.query('rollback'); throw new Error(`Falló ${f}: ${e.message}`); }
    }
    console.log(pendientes.length ? `Base en la nube al día (${pendientes.length} migraciones aplicadas).` : 'La base en la nube ya estaba al día.');
  } finally { await c.end(); }
}

// Contadores (ids numéricos) al día después de cargar datos: sin esto, el siguiente registro chocaría con uno viejo
async function contadores(c) {
  const seqs = (await c.query(`select s.relname seq, t.relname tabla, a.attname col from pg_class s
    join pg_depend d on d.objid = s.oid join pg_class t on t.oid = d.refobjid
    join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
    where s.relkind = 'S' and s.relnamespace = 'public'::regnamespace`)).rows;
  for (const s of seqs) {
    await c.query(`select setval('public.${s.seq}', coalesce((select max(${pg.escapeIdentifier(s.col)}) from public.${pg.escapeIdentifier(s.tabla)}), 0) + 1, false)`);
  }
}

async function copiar() {
  if (!process.argv.includes('--si')) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const r = await rl.question(`Esto REEMPLAZA todos los datos de ${host} por los de tu Mac (base ${new URL(LOCAL).pathname.slice(1)}). Escribe COPIAR para continuar: `);
    rl.close();
    if (r.trim() !== 'COPIAR') return console.log('Cancelado.');
  }
  const l = local(), n = nube();
  await l.connect(); await n.connect();
  try {
    const enLocal = await tablas(l);
    const enNube = new Set((await tablas(n)).map(t => t.table_name));
    const faltan = enLocal.filter(t => !enNube.has(t.table_name) && !t.table_name.startsWith('_'));
    if (faltan.length) throw new Error(`En Supabase faltan tablas (${faltan.map(t => t.table_name).join(', ')}). Ejecuta primero: node scripts/nube.mjs migrar`);
    const copiar = enLocal.filter(t => enNube.has(t.table_name) && t.table_name !== '_migraciones');
    const nombre = t => `public.${pg.escapeIdentifier(t.table_name)}`;

    await n.query('begin');
    // Sin triggers mientras se copia (no repartir bolsillos dos veces, no renumerar, no auditar, no bloquear meses cerrados).
    // No se usa session_replication_role porque Neon no lo permite.
    for (const t of copiar) await n.query(`alter table ${nombre(t)} disable trigger user`);
    // Las tablas dependen unas de otras en círculo: se quitan las relaciones, se cargan los datos y se vuelven a poner.
    // Al ponerlas, la base comprueba que todo cuadre; si algo falla, se deshace todo y la nube queda como estaba.
    const relaciones = (await n.query(`select conrelid::regclass::text tabla, quote_ident(conname) nombre, pg_get_constraintdef(oid) def
      from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace and conparentid = 0`)).rows;
    for (const x of relaciones) await n.query(`alter table ${x.tabla} drop constraint ${x.nombre}`);
    await n.query(`truncate ${copiar.map(nombre).join(', ')}`);
    for (const t of copiar) {
      const cols = t.columnas.map(pg.escapeIdentifier).join(', ');
      const filas = await filasTexto(l, t);
      for (let i = 0; i < filas.length; i += 500) {
        await n.query(`insert into public.${pg.escapeIdentifier(t.table_name)} (${cols})
                       select ${cols} from json_populate_recordset(null::public.${pg.escapeIdentifier(t.table_name)}, $1)`,
          [`[${filas.slice(i, i + 500).join(',')}]`]);
      }
      console.log(`  ${t.table_name}: ${filas.length}`);
    }
    await contadores(n);
    for (const x of relaciones) await n.query(`alter table ${x.tabla} add constraint ${x.nombre} ${x.def}`);
    for (const t of copiar) await n.query(`alter table ${nombre(t)} enable trigger user`);
    await n.query('commit');

    // Verificación: mismas filas y mismos totales
    let ok = true;
    for (const t of copiar) {
      const q = `select count(*)::int n from public.${pg.escapeIdentifier(t.table_name)}`;
      const [a, b] = [(await l.query(q)).rows[0].n, (await n.query(q)).rows[0].n];
      if (a !== b) { ok = false; console.log(`  ✗ ${t.table_name}: Mac ${a} · nube ${b}`); }
    }
    const tot = `select coalesce(sum(case tipo when 'ingreso' then monto else -monto end), 0)::text s from movimientos`;
    const [sa, sb] = [(await l.query(tot)).rows[0].s, (await n.query(tot)).rows[0].s];
    if (sa !== sb) { ok = false; console.log(`  ✗ saldo total: Mac ${sa} · nube ${sb}`); }
    const bol = `select coalesce(sum(monto), 0)::text s from movimiento_bolsillos`;
    const [ba, bb] = [(await l.query(bol)).rows[0].s, (await n.query(bol)).rows[0].s];
    if (ba !== bb) { ok = false; console.log(`  ✗ bolsillos: Mac ${ba} · nube ${bb}`); }
    console.log(ok ? `✓ Copia verificada: ${copiar.length} tablas, saldo total ${Number(sa).toLocaleString('es-CO')}.` : '✗ La copia no cuadra; revisa los mensajes.');
    if (!ok) process.exitCode = 1;
  } catch (e) {
    await n.query('rollback').catch(() => {});
    throw e;
  } finally { await l.end(); await n.end(); }
}

// Lee toda la nube en un mismo instante (nada queda a medias si alguien está registrando) y la guarda comprimida
async function guardar(archivo) {
  const c = nube(); await c.connect();
  const cuenta = {};
  try {
    await c.query('begin isolation level repeatable read read only');
    const partes = [];
    for (const t of await tablas(c)) {
      const filas = await filasTexto(c, t);
      cuenta[t.table_name] = filas.length;
      partes.push(`${JSON.stringify(t.table_name)}:[${filas.join(',')}]`);
    }
    await c.query('commit');
    fs.mkdirSync(path.dirname(archivo), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${archivo}.parcial`, zlib.gzipSync(`{"origen":${JSON.stringify(host)},"fecha":"${new Date().toISOString()}","tablas":{${partes.join(',')}}}`), { mode: 0o600 });
  } finally { await c.end(); }
  // Se vuelve a leer del disco antes de darlo por bueno
  const { tablas: leidas } = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${archivo}.parcial`)));
  for (const [t, n] of Object.entries(cuenta)) if (leidas[t]?.length !== n) throw new Error(`El respaldo quedó incompleto en ${t}.`);
  if (!cuenta.usuarios || !cuenta.movimientos) throw new Error('El respaldo salió vacío.');
  fs.renameSync(`${archivo}.parcial`, archivo);
  return Object.values(cuenta).reduce((s, n) => s + n, 0);
}

async function respaldo() {
  const archivo = path.join(RAIZ, 'respaldos', `nube_${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}.json.gz`);
  const n = await guardar(archivo);
  console.log('Respaldo de la nube guardado en', path.relative(RAIZ, archivo), `(${n} registros)`);
}

const DIARIOS = path.join(RAIZ, 'respaldos/diarios');
async function diario() {
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const archivo = path.join(DIARIOS, `diario_${hoy}.json.gz`);
  const sello = () => new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' });
  if (fs.existsSync(archivo)) return;
  // Al despertar, el Mac puede tardar en tener internet: se intenta varias veces
  for (let i = 1; ; i++) {
    try { console.log(sello(), '✓', path.basename(archivo), await guardar(archivo), 'registros'); break; }
    catch (e) {
      console.error(sello(), `intento ${i}:`, e.message);
      if (i < 4) { await new Promise(r => setTimeout(r, i * 60_000)); continue; }
      try { execFileSync('osascript', ['-e', 'display notification "No se pudo guardar el respaldo de hoy. Revisa el internet; se intentará de nuevo más tarde." with title "G18 Gestión"']); } catch {}
      process.exitCode = 1; return;
    }
  }
  // Se conservan los últimos 30 y el primero de cada mes. Solo borra archivos creados por este mismo proceso.
  const todos = fs.readdirSync(DIARIOS).filter(f => /^diario_\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort();
  const primeros = new Set(Object.values(todos.reduce((m, f) => ({ [f.slice(7, 14)]: f, ...m }), {})));
  for (const f of todos.slice(0, -30)) if (!primeros.has(f)) fs.unlinkSync(path.join(DIARIOS, f));
}

function programar() {
  const id = 'com.g18gestion.respaldo';
  const plist = path.join(os.homedir(), 'Library/LaunchAgents', `${id}.plist`);
  const x = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const hora = (h, m) => `<dict><key>Hour</key><integer>${h}</integer><key>Minute</key><integer>${m}</integer></dict>`;
  fs.mkdirSync(DIARIOS, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(plist), { recursive: true });
  fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${id}</string>
  <key>ProgramArguments</key><array><string>${x(process.execPath)}</string><string>${x(path.join(RAIZ, 'scripts/nube.mjs'))}</string><string>diario</string></array>
  <key>StartCalendarInterval</key><array>${hora(12, 30)}${hora(18, 30)}</array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${x(path.join(DIARIOS, 'registro.log'))}</string>
  <key>StandardErrorPath</key><string>${x(path.join(DIARIOS, 'registro.log'))}</string>
</dict></plist>
`);
  const dominio = `gui/${process.getuid()}`;
  try { execFileSync('launchctl', ['bootout', `${dominio}/${id}`], { stdio: 'ignore' }); } catch {}
  execFileSync('launchctl', ['bootstrap', dominio, plist]);
  console.log('Respaldo diario programado: 12:30, 18:30 y al iniciar sesión. Para quitarlo:', `launchctl bootout ${dominio}/${id} y borrar ${plist}`);
}

async function restaurar() {
  const origen = process.argv[3];
  if (!origen) throw new Error('Falta el archivo: node scripts/nube.mjs restaurar respaldos/diarios/diario_AAAA-MM-DD.json.gz');
  const { fecha, tablas: datos } = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.resolve(origen))));
  // Los respaldos anteriores guardaban los archivos adjuntos en otro formato
  const valor = v => (v?.type === 'Buffer' && Array.isArray(v.data) ? `\\x${Buffer.from(v.data).toString('hex')}` : v);
  const BASE = 'g18_restaurada';
  const adm = new pg.Client({ connectionString: otraBase('postgres') }); await adm.connect();
  try { await adm.query(`drop database if exists ${BASE} with (force)`); await adm.query(`create database ${BASE}`); } finally { await adm.end(); }
  const c = new pg.Client({ connectionString: otraBase(BASE) }); await c.connect();
  try {
    // Misma estructura que tenía la nube ese día
    await c.query('create table public._migraciones (nombre text primary key, aplicada_en timestamptz not null default now()); alter table public._migraciones enable row level security;');
    await c.query(fs.readFileSync(path.join(RAIZ, 'supabase/nube/00_compat_postgres.sql'), 'utf8'));
    for (const { nombre } of [...datos._migraciones].sort((a, b) => (a.nombre < b.nombre ? -1 : 1))) {
      await c.query(fs.readFileSync(path.join(RAIZ, 'supabase/migrations', path.basename(nombre)), 'utf8'));
    }
    const destino = await tablas(c);
    const faltan = Object.keys(datos).filter(t => !destino.some(d => d.table_name === t));
    if (faltan.length) throw new Error(`El respaldo trae tablas que no existen: ${faltan.join(', ')}`);
    await c.query('begin');
    await c.query('set local session_replication_role = replica'); // sin triggers ni orden de llaves mientras carga
    await c.query(`truncate ${destino.map(t => `public.${pg.escapeIdentifier(t.table_name)}`).join(', ')} cascade`);
    for (const t of destino) {
      const cols = t.columnas.map(pg.escapeIdentifier).join(', '), nombre = `public.${pg.escapeIdentifier(t.table_name)}`;
      const filas = (datos[t.table_name] ?? []).map(f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, valor(v)])));
      for (let i = 0; i < filas.length; i += 500) {
        await c.query(`insert into ${nombre} (${cols}) overriding system value select ${cols} from json_populate_recordset(null::${nombre}, $1)`, [JSON.stringify(filas.slice(i, i + 500))]);
      }
    }
    await contadores(c);
    await c.query('commit');
    // Prueba: cada registro restaurado debe ser idéntico al del archivo
    let malas = 0, total = 0;
    // (la misma hora puede venir escrita en UTC o en hora de Colombia, y un mismo número con o sin decimales)
    const igual = v => (typeof v === 'number' ? String(v) : typeof v !== 'string' ? v
      : /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(v) && !Number.isNaN(Date.parse(v)) ? `hora ${Date.parse(v)}`
      : /^-?\d{1,13}(\.\d{1,4})?$/.test(v) ? String(Number(v)) : v);
    const orden = o => (Array.isArray(o) ? o.map(orden) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map(k => [k, orden(o[k])])) : igual(o));
    const limpio = f => JSON.stringify(orden(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, valor(v)]))));
    for (const t of destino) {
      const suyas = f => Object.fromEntries(t.columnas.map(k => [k, f[k] ?? null])); // sin las columnas que la base calcula sola
      const a = (datos[t.table_name] ?? []).map(f => limpio(suyas(f))).sort(), b = (await filasTexto(c, t)).map(x => limpio(JSON.parse(x))).sort();
      total += a.length;
      const dif = a.length !== b.length ? Math.abs(a.length - b.length) : a.filter((x, i) => x !== b[i]).length;
      if (dif) { malas++; console.log(`  ✗ ${t.table_name}: ${dif} registros distintos`); if (process.argv.includes('--detalle')) { const i = a.findIndex((x, j) => x !== b[j]), A = JSON.parse(a[i] ?? '{}'), B = JSON.parse(b[i] ?? '{}'); console.log('     campos:', Object.keys({ ...A, ...B }).filter(k => JSON.stringify(A[k]) !== JSON.stringify(B[k])).join(', ')); } }
    }
    const huerfanas = await llavesRotas(c);
    if (malas || huerfanas) throw new Error('La restauración no quedó igual al respaldo; revisa los mensajes.');
    console.log(`✓ Respaldo del ${new Date(fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' })} restaurado en ${BASE}: ${destino.length} tablas y ${total} registros, idénticos.`);
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
}
// Ningún registro puede apuntar a otro que no exista
async function llavesRotas(c) {
  const fks = (await c.query(`select conrelid::regclass::text hija, confrelid::regclass::text madre, conname,
      array(select attname::text from unnest(conkey) with ordinality k(n, o) join pg_attribute on attrelid = conrelid and attnum = n order by o) ch,
      array(select attname::text from unnest(confkey) with ordinality k(n, o) join pg_attribute on attrelid = confrelid and attnum = n order by o) cm
    from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`)).rows;
  let malas = 0;
  for (const f of fks) {
    const n = (await c.query(`select count(*)::int n from ${f.hija} h where ${f.ch.map(k => `h."${k}" is not null`).join(' and ')}
      and not exists (select 1 from ${f.madre} m where ${f.ch.map((k, i) => `m."${f.cm[i]}" = h."${k}"`).join(' and ')})`)).rows[0].n;
    if (n) { malas++; console.log(`  ✗ ${f.conname}: ${n} registros sin su relación`); }
  }
  return malas;
}

const cmds = { probar, migrar, copiar, respaldo, diario, programar, restaurar };
const cmd = process.argv[2];
if (!cmds[cmd]) { console.log('Uso: node scripts/nube.mjs ' + Object.keys(cmds).join('|')); process.exit(1); }
try { await cmds[cmd](); } catch (e) { console.error('Error:', e.message); process.exit(1); }
