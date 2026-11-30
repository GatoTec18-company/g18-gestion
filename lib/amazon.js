// Lee un correo de Amazon y saca: número de pedido, estado, producto, total y fecha de entrega.
// Formato real (Amazon.com en español, Colombia):
//   Asunto "Pedido 2 productos: Computadoras" · "Enviado 1 producto: Cámaras" · "En reparto: Pedido #111-…"
//   · "Entregado: …" · "Reembolso del pedido 111-…"
//   Cuerpo: "Llega el 7 de diciembre" · "Pedido n.º 111-5923271-7121831" · "Total (I.V.A. Incluido): 154030.46 COP"
// Ojo: todos los correos traen la barra "Comprados Enviados En reparto Entregados", así que el estado sale del ASUNTO.
const MESES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12,
  jan: 1, apr: 4, aug: 8, dec: 12 };
// Remitentes de Amazon que hablan de pedidos (los demás son publicidad, encuestas o avisos de la cuenta)
const REMITENTES = /auto-confirm|shipment-tracking|order-update|payments-messages|return@|returns@|delivery-notification|shipping/i;

export const ORDEN_ESTADO = { pedido: 1, enviado: 2, entregado: 3, cancelado: 4 };

function tipoDe(asunto) {
  const a = asunto.trim().toLowerCase();
  if (/^reembolso|refund/.test(a)) return 'reembolso';
  if (/cancelad|cancelled|canceled/.test(a)) return 'cancelado';
  if (/^entregad|delivered/.test(a)) return 'entregado';
  if (/^enviad|^en reparto|shipped|out for delivery/.test(a)) return 'enviado';
  if (/^pedido|^tu pedido|order/.test(a)) return 'pedido';
  return null;
}

// "1.234.567" · "1,234,567" · "1.234.567,00" · "154030.46" · "514,583.87" → entero en pesos
export function numeroCOP(s) {
  let v = String(s ?? '').trim();
  if (!/\d/.test(v)) return null;
  v = v.replace(/[.,](\d{1,2})$/, '');          // quita centavos
  v = v.replace(/[^\d]/g, '');
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function totalDe(texto) {
  const pats = [
    /total[^\n\d]{0,40}\n?\s*([\d][\d.,]*)\s*COP/gi,      // "Total (I.V.A. Incluido):\n154030.46 COP"
    /total[^\n\d]{0,40}?(?:COP|\$)\s*([\d][\d.,]*)/gi,   // "Total: COP 1.234.567" · "Total: $ 89.900"
    /total\s+del\s+pedido[^\d]{0,30}?([\d][\d.,]*)/gi,
  ];
  for (const p of pats) {
    const m = [...texto.matchAll(p)].map(x => numeroCOP(x[1])).filter(Boolean);
    if (m.length) return m[m.length - 1];
  }
  return null;
}

function productoDe(asunto, texto) {
  const q = asunto.match(/["“«]([^"”»]{3,})["”»]/);
  if (q) return q[1].trim().slice(0, 200);
  const p = texto.match(/Producto:\s*(.+?)(?:\s{2,}|\s+Cantidad:|\n|$)/i);
  if (p) return p[1].trim().slice(0, 200);
  // "Pedido 2 productos: Computadoras" → "2 productos: Computadoras"
  const c = asunto.match(/^(?:pedido|enviados?|entregados?)\s+(\d+\s+productos?:\s*.+)$/i);
  return c ? c[1].trim().slice(0, 200) : null;
}

function entregaDe(texto, fechaCorreo) {
  if (/\bllega hoy\b/i.test(texto)) return fechaCorreo;
  const m = texto.match(/(?:llega|llegar[áa]|entrega(?:\s+estimada)?|arriving)[^\n]{0,40}?(\d{1,2})\s+(?:de\s+)?([a-záéíóú]{3,})/i);
  if (!m) return null;
  const mes = MESES[m[2].slice(0, 3).toLowerCase()];
  const dia = Number(m[1]);
  if (!mes || dia < 1 || dia > 31) return null;
  let anio = Number(fechaCorreo.slice(0, 4));
  if (mes < Number(fechaCorreo.slice(5, 7)) - 6) anio++;     // diciembre → enero del año siguiente
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

// correo: { de, asunto, texto, fecha: 'AAAA-MM-DD' } → null si no es de un pedido
export function leerCorreoAmazon(correo) {
  const de = String(correo.de ?? '');
  if (!/amazon/i.test(de) || !REMITENTES.test(de)) return null;
  const asunto = String(correo.asunto ?? '').replace(/[‎‏]/g, '');
  const texto = String(correo.texto ?? '').slice(0, 40000);
  const tipo = tipoDe(asunto);
  if (!tipo) return null;
  const numero = (asunto.match(/\b(\d{3}-\d{7}-\d{7})\b/) ?? texto.match(/\b(\d{3}-\d{7}-\d{7})\b/))?.[1];
  if (!numero) return null;
  if (tipo === 'reembolso') {
    const m = texto.match(/reembolso de\s*COP\s*([\d.,]+)/i) ?? texto.match(/COP\s*([\d.,]+)/i);
    return { numero, estado: null, reembolso: m ? numeroCOP(m[1]) : null, producto: productoDe('', texto), total: null, entrega: null, asunto: asunto.slice(0, 250) };
  }
  const usd = texto.match(/total[^\n\d]{0,40}\n?\s*([\d][\d.,]*)\s*USD/i);   // compras enviadas a EE. UU. vienen en dólares
  return { numero, estado: tipo, producto: productoDe(asunto, texto),
    total: tipo === 'pedido' || tipo === 'enviado' ? totalDe(texto) : null, dolares: usd ? usd[1] : null,
    entrega: entregaDe(texto, correo.fecha), asunto: asunto.slice(0, 250) };
}
