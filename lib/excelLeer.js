// Lee en el navegador un archivo de Excel (.xlsx) o CSV y devuelve las filas del inventario.
const NORM = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const COLUMNAS = {
  codigo: ['codigo', 'codigo de barras', 'cod', 'sku', 'ean', 'upc'], descripcion: ['descripcion', 'producto', 'nombre', 'articulo', 'nombre del producto', 'descripcion del producto'],
  referencia: ['referencia', 'ref', 'marca', 'modelo', 'marca modelo color'], maneja_serial: ['maneja serial', 'maneja serial si no', 'maneja serial imei'],
  costo: ['costo', 'costo unitario', 'costo por unidad', 'precio de costo', 'precio costo', 'precio de compra', 'valor costo'],
  precio: ['precio', 'precio de venta', 'precio venta', 'pvp', 'venta', 'valor venta'], minimo: ['minimo', 'avisar con', 'avisar cuando queden', 'existencia minima', 'stock minimo'],
  cantidad: ['cantidad', 'cantidad contada', 'existencias', 'existencia', 'stock', 'unidades', 'cant', 'inventario'], seriales: ['seriales', 'serial', 'imei', 'serial o imei', 'seriales o imei'],
};

async function descomprimir(buf) {
  const v = new DataView(buf), b = new Uint8Array(buf), archivos = {};
  let f = b.length - 22; while (f >= 0 && v.getUint32(f, true) !== 0x06054b50) f--;
  if (f < 0) throw new Error('No es un archivo de Excel válido. Ábrelo en Excel y guárdalo de nuevo como .xlsx.');
  let p = v.getUint32(f + 16, true);
  for (let n = v.getUint16(f + 10, true); n > 0; n--) {
    const metodo = v.getUint16(p + 10, true), largo = v.getUint32(p + 20, true), real = v.getUint32(p + 24, true), ln = v.getUint16(p + 28, true), pos = v.getUint32(p + 42, true);
    const nombre = new TextDecoder().decode(b.subarray(p + 46, p + 46 + ln));
    if (/^\/?xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i.test(nombre)) {
      if (real > 60e6) throw new Error('El archivo es demasiado grande.');
      const ini = pos + 30 + v.getUint16(pos + 26, true) + v.getUint16(pos + 28, true), datos = b.subarray(ini, ini + largo);
      archivos[nombre.replace(/^\//, '')] = () => (metodo === 0 ? Promise.resolve(new TextDecoder().decode(datos)) : new Response(new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
    }
    p += 46 + ln + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return archivos;
}

async function filasXlsx(buf) {
  const a = await descomprimir(buf), xml = async n => new DOMParser().parseFromString(await a[n](), 'application/xml');
  const de = (n, t) => [...n.getElementsByTagNameNS('*', t)];
  const libro = await xml('xl/workbook.xml'), rels = await xml('xl/_rels/workbook.xml.rels');
  const hojas = de(libro, 'sheet').filter(h => !['hidden', 'veryHidden'].includes(h.getAttribute('state')));
  const id = [...hojas[0].attributes].find(x => x.localName === 'id' && x.name !== 'sheetId').value;
  const destino = de(rels, 'Relationship').find(r => r.getAttribute('Id') === id).getAttribute('Target').replace(/^\/?(xl\/)?/, 'xl/');
  const textoDe = n => de(n, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const comunes = a['xl/sharedStrings.xml'] ? de(await xml('xl/sharedStrings.xml'), 'si').map(textoDe) : [];
  return de(await xml(destino), 'row').map((r, j) => {
    const fila = { n: Number(r.getAttribute('r')) || j + 1, v: [] };
    de(r, 'c').forEach((c, k) => {
      const col = (c.getAttribute('r') ?? '').replace(/\d+/g, ''), i = col ? [...col].reduce((s, l) => s * 26 + l.charCodeAt(0) - 64, 0) - 1 : k;
      const t = c.getAttribute('t'), v = de(c, 'v')[0]?.textContent ?? '';
      // Los números de Excel llegan con punto decimal: se pasan a coma, como se escriben aquí
      fila.v[i] = t === 's' ? comunes[Number(v)] ?? '' : t === 'inlineStr' ? textoDe(c) : t === 'str' || t === 'e' ? v : v === '' ? '' : String(Number(v)).replace('.', ',');
    });
    return fila;
  });
}

function filasCsv(buf) {
  let s = new TextDecoder('utf-8').decode(buf); if (s.includes('\ufffd')) s = new TextDecoder('windows-1252').decode(buf);
  s = s.replace(/^\ufeff/, '');
  const linea = s.split(/\r?\n/, 1)[0], sep = [';', '\t', ','].sort((x, y) => linea.split(y).length - linea.split(x).length)[0];
  const filas = []; let f = [], c = '', dentro = false;
  for (let i = 0; i < s.length; i++) {
    const x = s[i];
    if (dentro) { if (x === '"') { if (s[i + 1] === '"') { c += '"'; i++; } else dentro = false; } else c += x; }
    else if (x === '"' && c === '') dentro = true;
    else if (x === sep) { f.push(c); c = ''; }
    else if (x === '\n' || x === '\r') { if (x === '\r' && s[i + 1] === '\n') i++; f.push(c); filas.push(f); f = []; c = ''; }
    else c += x;
  }
  if (c || f.length) { f.push(c); filas.push(f); }
  return filas.map((v, j) => ({ n: j + 1, v }));
}

export async function leerExcel(archivo) {
  if (/\.xls$/i.test(archivo.name)) throw new Error('Ese archivo es de un Excel antiguo (.xls). Ábrelo y guárdalo como .xlsx.');
  if (archivo.size > 10e6) throw new Error('El archivo pesa más de 10 MB.');
  const buf = await archivo.arrayBuffer(), esZip = new Uint8Array(buf, 0, Math.min(2, buf.byteLength)).join() === '80,75';
  const crudas = esZip ? await filasXlsx(buf) : filasCsv(buf);
  // Los títulos pueden no estar en la primera fila: se buscan en las primeras 15
  const ubicar = f => { const c = {}; f.v.forEach((t, i) => { const k = Object.keys(COLUMNAS).find(k => COLUMNAS[k].includes(NORM(t))); if (k && !(k in c)) c[k] = i; }); return c; };
  const j = crudas.slice(0, 15).findIndex(f => { const c = ubicar(f); return ('descripcion' in c || 'codigo' in c) && Object.keys(c).length >= 2; });
  if (j < 0) throw new Error('No encontré los títulos de las columnas. Debe haber al menos "Código" o "Descripción" y otra, como "Cantidad". Usa la plantilla.');
  const col = ubicar(crudas[j]);
  const filas = crudas.slice(j + 1).map(f => ({ fila: f.n, ...Object.fromEntries(Object.entries(col).map(([k, i]) => [k, String(f.v[i] ?? '').trim()])) }))
    .filter(f => Object.keys(col).some(k => f[k]));
  if (!filas.length) throw new Error('El archivo no tiene productos debajo de los títulos.');
  return { filas, columnas: Object.keys(col) };
}
