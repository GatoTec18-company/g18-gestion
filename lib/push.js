import 'server-only';
import crypto from 'node:crypto';
import webpush from 'web-push';
import { sql } from './db';
import { puede } from './permisos';
import { alertas } from './alertas';

// Avisos al teléfono: cuando aparece una alerta nueva (pago por vencer, compra de Amazon sin registrar,
// pedido atrasado, plata de una entidad que no llegó…) le llega una notificación a cada persona que activó los avisos.
// Se revisa cada vez que corre el programa de Gmail (cada 15 minutos).

const HORA_INICIO = 7, HORA_FIN = 21;   // no se avisa de noche: lo pendiente llega en la mañana
const MAX_SEPARADAS = 3;                 // con más alertas nuevas a la vez se manda un solo resumen

// Claves VAPID: se crean solas la primera vez y quedan guardadas en la base
export async function clavesPush() {
  const leer = () => sql(`select clave, valor from ajustes where clave in ('vapid_publica', 'vapid_privada')`);
  let filas = await leer();
  if (filas.length < 2) {
    const k = webpush.generateVAPIDKeys();
    await sql(`insert into ajustes (clave, valor) values ('vapid_publica', $1), ('vapid_privada', $2) on conflict (clave) do nothing`, [k.publicKey, k.privateKey]);
    filas = await leer();
  }
  const m = Object.fromEntries(filas.map(f => [f.clave, f.valor]));
  return { publica: m.vapid_publica, privada: m.vapid_privada };
}

// Manda un aviso a todos los teléfonos de una persona (o a uno solo). Borra las suscripciones que ya no existen.
export async function enviarA(usuarioId, aviso, endpoint = null) {
  const subs = await sql(`select id, endpoint, p256dh, auth from suscripciones_push where usuario_id = $1 and ($2::text is null or endpoint = $2)`, [usuarioId, endpoint]);
  if (!subs.length) return 0;
  const { publica, privada } = await clavesPush();
  let enviados = 0;
  await Promise.all(subs.map(async s => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(aviso),
        { vapidDetails: { subject: 'https://g18-gestion.vercel.app', publicKey: publica, privateKey: privada }, TTL: 12 * 3600, urgency: 'high' });
      enviados++;
      await sql('update suscripciones_push set usado_en = now() where id = $1', [s.id]);
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await sql('delete from suscripciones_push where id = $1', [s.id]);
      else console.error('aviso push', e?.statusCode, e?.body ?? e?.message);
    }
  }));
  return enviados;
}

// Todas las alertas que ve una persona, en todas sus empresas (sin repetir las compartidas)
async function alertasDe(usuarioId) {
  const emp = await sql(`select m.empresa_id id, m.rol, m.permisos from miembros m where m.user_id = $1 and m.activo`, [usuarioId]);
  const conPermiso = k => emp.filter(x => puede(x.rol, x.permisos ?? {}, k)).map(x => x.id);
  const listas = await Promise.all(emp.map(x => alertas({ usuario: { id: usuarioId }, empresa: { id: x.id }, puede: k => puede(x.rol, x.permisos ?? {}, k), empresasCon: conPermiso })));
  const porClave = new Map();
  for (const a of listas.flat()) porClave.set(crypto.createHash('sha1').update(`${a.nivel}|${a.texto}`).digest('base64url').slice(0, 20), a);
  return porClave;
}

// Marca las alertas actuales como ya avisadas (al activar los avisos, para no mandar de golpe todo lo viejo)
export async function sembrarAvisos(usuarioId) {
  const actuales = await alertasDe(usuarioId);
  if (actuales.size) await sql(`insert into avisos_enviados (usuario_id, clave) select $1, unnest($2::text[]) on conflict do nothing`, [usuarioId, [...actuales.keys()]]);
  return actuales.size;
}

const horaColombia = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));

// Revisa las alertas de todas las personas con avisos activos y les manda solo lo nuevo
export async function revisarAvisos() {
  const h = horaColombia();
  if (h < HORA_INICIO || h >= HORA_FIN) return { omitido: 'de noche' };
  const usuarios = await sql('select distinct usuario_id from suscripciones_push');
  const r = { personas: usuarios.length, avisos: 0 };
  for (const { usuario_id: u } of usuarios) {
    try {
      const actuales = await alertasDe(u);
      const claves = [...actuales.keys()];
      // lo que ya se resolvió se olvida (si vuelve a pasar, se avisa otra vez)
      await sql('delete from avisos_enviados where usuario_id = $1 and not (clave = any($2::text[]))', [u, claves]);
      // se anotan primero: si dos revisiones corren a la vez, solo una avisa
      const nuevas = (await sql(`insert into avisos_enviados (usuario_id, clave) select $1, unnest($2::text[]) on conflict do nothing returning clave`, [u, claves]))
        .map(f => actuales.get(f.clave));
      if (!nuevas.length) continue;
      const total = actuales.size;
      if (nuevas.length <= MAX_SEPARADAS) {
        for (const a of nuevas) r.avisos += await enviarA(u, { titulo: `${a.icono} ${a.texto}`, cuerpo: a.detalle ?? '', url: a.href ?? '/alertas', total });
      } else {
        r.avisos += await enviarA(u, { titulo: `🔔 ${nuevas.length} alertas nuevas en G18`, url: '/alertas', total,
          cuerpo: nuevas.slice(0, 3).map(a => `${a.icono} ${a.texto}`).join('\n') + (nuevas.length > 3 ? `\n…y ${nuevas.length - 3} más` : '') });
      }
    } catch (e) { console.error('revisar avisos', u, e?.message); }
  }
  return r;
}
