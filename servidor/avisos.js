'use server';
import { sql } from '@/lib/db';
import { enviarA, sembrarAvisos } from '@/lib/push';
import { accion, exigir } from './comun';

// Activa los avisos en este teléfono o computador: guarda la suscripción y manda un aviso de prueba
export const guardarSuscripcion = accion(null, async (ctx, fd) => {
  let s;
  try { s = JSON.parse(String(fd.get('suscripcion') ?? '')); } catch { s = null; }
  exigir(s && /^https:\/\//.test(s.endpoint ?? '') && s.keys?.p256dh && s.keys?.auth, 'El teléfono no entregó los datos para los avisos. Intenta de nuevo.');
  const dispositivo = String(fd.get('dispositivo') ?? '').slice(0, 120) || null;
  await sql(`insert into suscripciones_push (usuario_id, endpoint, p256dh, auth, dispositivo) values ($1,$2,$3,$4,$5)
             on conflict (endpoint) do update set usuario_id = excluded.usuario_id, p256dh = excluded.p256dh, auth = excluded.auth, dispositivo = excluded.dispositivo`,
    [ctx.usuario.id, s.endpoint, s.keys.p256dh, s.keys.auth, dispositivo]);
  const pendientes = await sembrarAvisos(ctx.usuario.id);
  await enviarA(ctx.usuario.id, {
    titulo: '✅ Avisos activados', url: '/alertas', total: pendientes,
    cuerpo: pendientes ? `Tienes ${pendientes} alerta${pendientes === 1 ? '' : 's'} pendiente${pendientes === 1 ? '' : 's'}. Desde ahora te aviso apenas pase algo nuevo.`
      : 'No tienes alertas pendientes. Te aviso apenas pase algo nuevo.',
  }, s.endpoint);
  return { ok: true, mensaje: 'Listo: los avisos quedaron activos en este dispositivo. Te debió llegar uno de prueba.' };
});

export const quitarSuscripcion = accion(null, async (ctx, fd) => {
  await sql('delete from suscripciones_push where usuario_id = $1 and endpoint = $2', [ctx.usuario.id, String(fd.get('endpoint') ?? '')]);
  return { ok: true, mensaje: 'Se apagaron los avisos en este dispositivo.' };
});

export const probarAviso = accion(null, async ctx => {
  const n = await enviarA(ctx.usuario.id, { titulo: '🔔 Prueba de G18', cuerpo: 'Así te van a llegar las alertas.', url: '/alertas' });
  exigir(n > 0, 'No se pudo mandar: activa los avisos de nuevo en este dispositivo.');
  return { ok: true, mensaje: `Aviso de prueba enviado a ${n} dispositivo${n === 1 ? '' : 's'}.` };
});
