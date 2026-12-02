import crypto from 'node:crypto';
import { transaccion, uno } from '@/lib/db';
import { procesarCorreo } from '@/lib/comprasCorreo';
import { revalidateTag } from 'next/cache';
import { after } from 'next/server';
import { revisarAvisos } from '@/lib/push';

export const dynamic = 'force-dynamic';

// Recibe los correos de Amazon que manda el programa instalado en Gmail.
// Se protege con la clave que genera el administrador en Configuración → Compras por correo.
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');

async function claveValida(token) {
  if (!token || String(token).length < 20) return false;
  const a = await uno(`select valor from ajustes where clave = 'token_correo'`);
  if (!a) return false;
  const x = Buffer.from(hash(token)), y = Buffer.from(a.valor);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}


export async function POST(req) {
  let datos;
  try { datos = await req.json(); } catch { return Response.json({ error: 'JSON no válido' }, { status: 400 }); }
  if (!(await claveValida(datos?.clave))) return Response.json({ error: 'Clave no válida' }, { status: 401 });
  // se anota cada revisión (aunque no haya correos nuevos) para saber que el programa de Gmail sigue corriendo solo
  await uno(`insert into ajustes (clave, valor) values ('correo_ultima_revision', now()::text)
             on conflict (clave) do update set valor = excluded.valor, actualizado_en = now() returning 1`);
  const correos = Array.isArray(datos.correos) ? datos.correos.slice(0, 30) : [];
  const r = { recibidos: correos.length, nuevos: 0, actualizados: 0, ignorados: 0, repetidos: 0 };

  await transaccion(async q => {
    for (const c of correos) {
      const id = String(c.id ?? '').slice(0, 100);
      if (!id) { r.ignorados++; continue; }
      const de = String(c.de ?? '').slice(0, 200), asunto = String(c.asunto ?? '').slice(0, 250), texto = String(c.texto ?? '').slice(0, 30000);
      const recibido = c.fecha && !isNaN(Date.parse(c.fecha)) ? new Date(c.fecha).toISOString() : null;
      const [ya] = await q('select texto from compras_correos where correo_id = $1', [id]);
      if (ya?.texto) { r.repetidos++; continue; }
      // se guarda el correo (o se completa si antes llegó sin texto) y luego se vuelve a armar la compra
      if (ya) await q('update compras_correos set de = $2, fecha = $3, texto = $4, asunto = $5 where correo_id = $1', [id, de, recibido, texto, asunto]);
      else await q('insert into compras_correos (correo_id, de, fecha, texto, asunto) values ($1,$2,$3,$4,$5)', [id, de, recibido, texto, asunto]);
      const res = await procesarCorreo(q, id);
      r[res]++;
    }
  });
  revalidateTag('alertas');
  // aprovecha que el programa de Gmail llama cada 15 minutos para mandar los avisos nuevos al teléfono
  after(() => revisarAvisos().catch(e => console.error('avisos', e?.message)));
  return Response.json(r);
}
