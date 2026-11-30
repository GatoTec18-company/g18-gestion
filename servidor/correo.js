'use server';
import crypto from 'node:crypto';
import { sql, transaccion } from '@/lib/db';
import { releerTodo } from '@/lib/comprasCorreo';
import { accion, exigir } from './comun';

// Vuelve a leer todos los correos guardados (por si cambió la forma de leerlos). No toca las compras con pago registrado.
export const releerCorreos = accion('configuracion', async ctx => {
  exigir(ctx.esAdmin, 'Solo el administrador puede hacer esto.');
  const r = await transaccion(q => releerTodo(q), ctx.usuario.id);
  return { ok: true, mensaje: `Listo: ${r.nuevos} compras, ${r.actualizados} actualizaciones y ${r.ignorados} correos ignorados (publicidad y otros).` };
});

// Genera la clave secreta con la que el programa de Gmail se identifica. Se guarda solo su huella (hash).
export const generarClaveCorreo = accion('configuracion', async ctx => {
  exigir(ctx.esAdmin, 'Solo el administrador puede conectar el correo.');
  const clave = crypto.randomBytes(24).toString('base64url');
  const huella = crypto.createHash('sha256').update(clave).digest('hex');
  await sql(`insert into ajustes (clave, valor) values ('token_correo', $1)
             on conflict (clave) do update set valor = excluded.valor, actualizado_en = now()`, [huella]);
  return { ok: true, mensaje: 'Clave nueva generada.', clave };
});
