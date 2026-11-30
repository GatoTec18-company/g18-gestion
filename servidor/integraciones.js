'use server';
import crypto from 'node:crypto';
import { sql } from '@/lib/db';
import { accion, exigir } from './comun';

// Clave con la que n8n (la IA de WhatsApp) consulta los pedidos. Se guarda solo su huella (hash).
export const generarClaveN8n = accion('configuracion', async ctx => {
  exigir(ctx.esAdmin, 'Solo el administrador puede hacer esto.');
  const clave = crypto.randomBytes(24).toString('base64url');
  await sql(`insert into ajustes (clave, valor) values ('token_n8n', $1)
             on conflict (clave) do update set valor = excluded.valor, actualizado_en = now()`, [crypto.createHash('sha256').update(clave).digest('hex')]);
  return { ok: true, mensaje: 'Clave nueva generada.', clave };
});

export const desconectarN8n = accion('configuracion', async ctx => {
  exigir(ctx.esAdmin, 'Solo el administrador puede hacer esto.');
  await sql(`delete from ajustes where clave = 'token_n8n'`);
  return { ok: true, mensaje: 'Desconectado: n8n ya no puede consultar los pedidos.' };
});
