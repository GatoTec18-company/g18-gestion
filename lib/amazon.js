// Lee un correo de Amazon y saca: número de pedido, estado, producto, total y fecha de entrega.
// Es tolerante: si algo no se entiende queda vacío y se completa a mano en la app.
const MESES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12,
  jan: 1, apr: 4, aug: 8, dec: 12 };

export const ORDEN_ESTADO = { pedido: 1, enviado: 2, entregado: 3, cancelado: 4 };

function estadoDe(texto) {
  const t = texto.toLowerCase();
  if (/cancelad|cancelled|canceled|cancelaci/.test(t)) return 'cancelado';
  if (/entregad|delivered|fue entregado|ha sido entregado/.test(t)) return 'entregado';
  if (/enviad|shipped|en camino|ha salido|out for delivery|en reparto/.test(t)) return 'enviado';
  if (/pedido|order|compra|confirmaci/.test(t)) return 'pedido';
  return null;
}

// "1.234.567" · "1,234,567" · "1.234.567,00" · "1234567.00" → 1234567
export function numeroCOP(s) {
  let v = String(s ?? '').trim();
  if (!/\d/.test(v)) return null;
  v = v.replace(/[.,](\d{2})$/, '');          // quita centavos
  v = v.replace(/[^\d]/g, '');
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function totalDe(texto) {
  const pats = [
    /total\s+(?:del\s+)?pedido[^\d]{0,30}?([\d][\d.,]*)/gi,
    /order\s+total[^\d]{0,30}?([\d][\d.,]*)/gi,
    /total[^\d\n]{0,25}?(?:COP|\$|US\$)\s*([\d][\d.,]*)/gi,
  ];
  for (const p of pats) {
    const m = [...texto.matchAll(p)].map(x => numeroCOP(x[1])).filter(Boolean);
    if (m.length) return m[m.length - 1];
  }
  return null;
}

function productoDe(asunto, texto) {
  const q = asunto.match(/["“«']([^"”»']{3,})["”»']/);
  if (q) return q[1].trim().slice(0, 200);
  const l = texto.match(/(?:art[ií]culo|producto|item)s?\s*[:\n]\s*([^\n]{4,160})/i);
  return l ? l[1].trim() : null;
}

function entregaDe(texto, fechaCorreo) {
  const m = texto.match(/(?:llega|llegar[áa]|entrega(?:\s+estimada)?|arriving|delivery)[^\n]{0,60}?(\d{1,2})\s+(?:de\s+)?([a-záéíóú]{3,})/i);
  if (!m) return null;
  const mes = MESES[m[2].slice(0, 3).toLowerCase()];
  const dia = Number(m[1]);
  if (!mes || dia < 1 || dia > 31) return null;
  let anio = Number(fechaCorreo.slice(0, 4));
  if (mes < Number(fechaCorreo.slice(5, 7)) - 6) anio++;     // diciembre → enero del año siguiente
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

// correo: { de, asunto, texto, fecha: 'AAAA-MM-DD' }
export function leerCorreoAmazon(correo) {
  const de = String(correo.de ?? '').toLowerCase();
  if (!de.includes('amazon')) return null;
  const asunto = String(correo.asunto ?? '');
  const texto = String(correo.texto ?? '').slice(0, 40000);
  const numero = (asunto.match(/\b(\d{3}-\d{7}-\d{7})\b/) ?? texto.match(/\b(\d{3}-\d{7}-\d{7})\b/))?.[1];
  if (!numero) return null;                    // publicidad u otros correos: se ignoran
  const estado = estadoDe(`${asunto}\n${texto.slice(0, 600)}`) ?? 'pedido';
  return { numero, estado, producto: productoDe(asunto, texto), total: totalDe(texto), entrega: entregaDe(texto, correo.fecha), asunto: asunto.slice(0, 250) };
}
