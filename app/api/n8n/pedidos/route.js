import crypto from 'node:crypto';
import { sql, uno } from '@/lib/db';
import { pedidosDeCliente } from '@/lib/pedidosCliente';

export const dynamic = 'force-dynamic';

// Consulta para la IA de WhatsApp (n8n): con el teléfono del cliente devuelve sus pedidos.
// Se protege con la clave que genera el administrador en Configuración → Asistente WhatsApp (n8n).
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');

async function claveValida(req) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (token.length < 20) return false;
  const a = await uno(`select valor from ajustes where clave = 'token_n8n'`);
  if (!a) return false;
  const x = Buffer.from(hash(token)), y = Buffer.from(a.valor);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export async function POST(req) {
  if (!(await claveValida(req))) return Response.json({ error: 'Clave no válida' }, { status: 401 });
  let datos;
  try { datos = await req.json(); } catch { return Response.json({ error: 'JSON no válido' }, { status: 400 }); }
  const r = await pedidosDeCliente(sql, datos?.telefono);
  if (!r) return Response.json({ error: 'Falta el teléfono del cliente (campo "telefono")' }, { status: 400 });
  return Response.json(r);
}
