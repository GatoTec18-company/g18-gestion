import crypto from 'node:crypto';
import { transaccion, uno } from '@/lib/db';
import { leerCorreoAmazon, ORDEN_ESTADO } from '@/lib/amazon';
import { revalidateTag } from 'next/cache';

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

const bogota = iso => new Date(new Date(iso).getTime() - 5 * 3600e3).toISOString().slice(0, 10);

export async function POST(req) {
  let datos;
  try { datos = await req.json(); } catch { return Response.json({ error: 'JSON no válido' }, { status: 400 }); }
  if (!(await claveValida(datos?.clave))) return Response.json({ error: 'Clave no válida' }, { status: 401 });
  const correos = Array.isArray(datos.correos) ? datos.correos.slice(0, 30) : [];
  const r = { recibidos: correos.length, nuevos: 0, actualizados: 0, ignorados: 0, repetidos: 0 };

  await transaccion(async q => {
    for (const c of correos) {
      const id = String(c.id ?? '').slice(0, 100);
      if (!id) { r.ignorados++; continue; }
      if ((await q('select 1 from compras_correos where correo_id = $1', [id])).length) { r.repetidos++; continue; }
      const fecha = c.fecha && !isNaN(Date.parse(c.fecha)) ? bogota(c.fecha) : new Date().toISOString().slice(0, 10);
      const l = leerCorreoAmazon({ de: c.de, asunto: c.asunto, texto: c.texto, fecha });
      if (!l) { r.ignorados++; await q('insert into compras_correos (correo_id, asunto) values ($1,$2)', [id, String(c.asunto ?? '').slice(0, 250)]); continue; }
      const [ex] = await q(`select * from compras where tienda = 'Amazon' and numero_pedido = $1`, [l.numero]);
      let compraId;
      if (!ex) {
        const [n] = await q(`insert into compras (numero_pedido, fecha, producto, total, estado, entrega_estimada, asunto) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
          [l.numero, fecha, l.producto, l.total, l.estado, l.entrega, l.asunto]);
        compraId = n.id; r.nuevos++;
      } else {
        const estado = ex.estado === 'cancelado' || ORDEN_ESTADO[l.estado] >= ORDEN_ESTADO[ex.estado] ? (ex.estado === 'cancelado' ? ex.estado : l.estado) : ex.estado;
        await q(`update compras set estado = $2, producto = coalesce(producto, $3), total = coalesce(total, $4),
                   entrega_estimada = coalesce($5, entrega_estimada), asunto = $6, actualizado_en = now() where id = $1`,
          [ex.id, estado, l.producto, l.total, l.entrega, l.asunto]);
        compraId = ex.id; r.actualizados++;
      }
      await q('insert into compras_correos (correo_id, compra_id, asunto) values ($1,$2,$3)', [id, compraId, l.asunto]);
    }
  });
  revalidateTag('alertas');
  return Response.json(r);
}
