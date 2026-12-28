import 'server-only';

// Crea un archivo de Excel (.xlsx) de una hoja, sin depender de programas de terceros.
// Un .xlsx es un ZIP con varios XML; aquí van sin comprimir.
const TABLA = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = TABLA[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const letra = i => String.fromCharCode(65 + i);

function zip(archivos) {
  const partes = [], central = []; let pos = 0;
  for (const [nombre, texto] of archivos) {
    const n = Buffer.from(nombre), d = Buffer.from(texto), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x21, 8); h.writeUInt32LE(crc(d), 10); h.writeUInt32LE(d.length, 14); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(n.length, 22);
    const c = Buffer.alloc(14); c.writeUInt32LE(pos, 10);
    partes.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, d);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, c, n);
    pos += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central), fin = Buffer.alloc(18);
  fin.writeUInt16LE(archivos.length, 4); fin.writeUInt16LE(archivos.length, 6); fin.writeUInt32LE(cd.length, 8); fin.writeUInt32LE(pos, 12);
  return Buffer.concat([...partes, cd, Buffer.from('PK\x05\x06', 'latin1'), fin]);
}

// columnas: [{ t: título, ancho, texto: true si nunca es un número (códigos, seriales) }]; filas: arreglos en el mismo orden
export function crearExcel(hoja, columnas, filas) {
  const celda = (v, i, r, estilo) => v === null || v === undefined || v === '' ? ''
    : typeof v === 'number' ? `<c r="${letra(i)}${r}"><v>${v}</v></c>` : `<c r="${letra(i)}${r}" t="inlineStr" s="${estilo}"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', ns = 'http://schemas.openxmlformats.org', m = `${ns}/spreadsheetml/2006/main`, rel = `${ns}/officeDocument/2006/relationships`;
  return zip([
    ['[Content_Types].xml', `${xml}<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `${xml}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${xml}<workbook xmlns="${m}" xmlns:r="${rel}"><sheets><sheet name="${esc(hoja)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${xml}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${xml}<styleSheet xmlns="${m}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF5C400"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf numFmtId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="49" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `${xml}<worksheet xmlns="${m}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho}" customWidth="1"${c.texto ? ' style="2"' : ''}/>`).join('')}</cols><sheetData><row r="1">${columnas.map((c, i) => celda(c.t, i, 1, 1)).join('')}</row>${filas.map((f, j) => `<row r="${j + 2}">${f.map((v, i) => celda(v, i, j + 2, columnas[i].texto ? 2 : 0)).join('')}</row>`).join('')}</sheetData></worksheet>`],
  ]);
}
