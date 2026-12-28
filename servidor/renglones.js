import 'server-only';
import { monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { costoPromedio, leerSeriales } from '@/lib/inventario';
import { anularDocumento, apartar, meter, numeroInv, sacar } from '@/lib/inventarioMov';
import { guardarDatosProducto } from '@/lib/productos';
import { exigir } from './comun';

// Ayudas de los formularios con productos (inventario y ventas). No son acciones: se usan desde ellas.
export const uuid = v => /^[0-9a-f-]{36}$/i.test(String(v ?? ''));
export const unidades = v => { const s = String(v).trim(); exigir(/^\d{1,6}$/.test(s), `"${s.slice(0, 20)}" no es una cantidad válida: escribe solo números enteros.`); return Number(s); };
export const plata = (v, que) => { if (!texto(v)) return null; const n = monto(v); exigir(n !== null && n >= 0, `${que} no es válido.`); return n; };
export const corto = (v, n) => texto(v)?.slice(0, n) ?? null;

// Renglones del formulario: [{ id | nuevo:{…}, cantidad, seriales, costo, estaba_en_cero }]
export async function leerRenglones(q, fd, { entra, conCosto, empresa, venta = false, libre = false }) {
  let filas;
  try { filas = JSON.parse(String(fd.get('lineas'))); } catch { filas = null; }
  exigir(Array.isArray(filas) && filas.length, 'Agrega al menos un producto.');
  exigir(filas.length <= 200, 'Máximo 200 productos por documento.');
  const out = [];
  for (const [k, f] of filas.entries()) {
    const n = `Renglón ${k + 1}`;
    let p;
    if (entra && f?.nuevo) {
      const d = new FormData();
      for (const c of ['codigo', 'descripcion', 'precio_ref']) d.set(c, String(f.nuevo[c] ?? ''));
      if (f.costo) d.set('costo_ref', String(f.costo));
      if (f.nuevo.maneja_serial) d.set('maneja_serial', 'on');
      exigir(texto(f.nuevo.descripcion), `${n}: escribe el nombre del producto nuevo.`);
      const r = await guardarDatosProducto(q, d, { empresa, conCosto });
      [p] = await q('select * from productos where id = $1', [r.id]);
      f.estaba_en_cero = true;
    } else if (libre && f?.libre) {
      const descripcion = corto(f.descripcion, 200);
      exigir(descripcion?.length > 2, `${n}: escribe qué se vendió.`);
      p = { id: null, descripcion, maneja_serial: false, costo_ref: null };
    } else {
      exigir(uuid(f?.id), `${n}: elige un producto de la lista.`);
      [p] = await q('select * from productos where id = $1', [f.id]);
      exigir(p?.activo, `${n}: el producto no existe o está inactivo.`);
    }
    exigir(!p.id || !out.some(x => x.p.id === p.id), `${p.descripcion} está dos veces. Déjalo en un solo renglón.`);
    let seriales = p.maneja_serial ? (Array.isArray(f.seriales) ? f.seriales.map(String).map(s => s.trim()).filter(Boolean) : leerSeriales(f.seriales)) : null;
    if (venta && seriales && !seriales.length && texto(f.cantidad)) seriales = null;   // sin contar en la bodega: no hay de dónde escoger el serial
    if (seriales) {
      exigir(seriales.length, `${p.descripcion}: faltan los seriales.`);
      exigir(new Set(seriales.map(s => s.toUpperCase())).size === seriales.length, `${p.descripcion}: hay un serial repetido.`);
    }
    const cantidad = seriales ? seriales.length : texto(f.cantidad) ? unidades(f.cantidad) : 0;
    exigir(cantidad > 0, `${p.descripcion}: escribe la cantidad.`);
    const precio = venta ? plata(f.precio, `El precio de ${p.descripcion}`) : null;
    exigir(!venta || precio > 0, `${p.descripcion}: escribe a cuánto se vendió cada unidad.`);
    out.push({ p, cantidad, seriales, precio, costo: conCosto ? plata(f.costo, `El costo de ${p.descripcion}`) : null, enCero: f.estaba_en_cero === true });
  }
  return out;
}

export const nuevoDocumento = async (q, ctx, tipo, d) => {
  const [{ n }] = await q('select siguiente_numero($1, $2) n', [ctx.empresaId, `inv_${tipo}`]);
  const [r] = await q(`insert into inv_documentos (empresa_id, tipo, numero, fecha, destino_id, compra_id, proveedor, factura, motivo, nota, creado_por, venta_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
    [ctx.empresaId, tipo, n, d.fecha ?? hoy(), d.destino ?? null, d.compra ?? null, d.proveedor ?? null, d.factura ?? null, d.motivo ?? null, d.nota ?? null, ctx.usuario.id, d.venta ?? null]);
  return { ...r, doc: numeroInv(r) };
};
// Producto que nunca se ha contado y del que se sabe que no había ninguno: desde ahora lleva sus existencias al día
export const quedaContado = (q, empresa, lineas) => q(`update inventario set contado_en = now() where empresa_id = $1 and producto_id = any($2) and contado_en is null and existencias = 0`, [empresa, lineas.filter(l => l.enCero).map(l => l.p.id)]);

// Suma la mercancía a la bodega (EM). No registra ningún pago.
export async function entrarABodega(q, ctx, lineas, datos) {
  const d = await nuevoDocumento(q, ctx, 'entrada', datos);
  await apartar(q, [ctx.empresaId], lineas.map(l => l.p.id));
  await quedaContado(q, ctx.empresaId, lineas);
  for (const l of lineas) {
    const [i] = await q('select existencias, valor, falta_costo from inventario where empresa_id = $1 and producto_id = $2', [ctx.empresaId, l.p.id]);
    await meter(q, { empresa: ctx.empresaId, producto: l.p.id, tipo: 'entrada', cantidad: l.cantidad, costo: l.costo ?? costoPromedio(i) ?? l.p.costo_ref, seriales: l.seriales, documento: d.doc, documentoId: d.id, usuario: ctx.usuario.id });
    // El costo de referencia queda con lo último que se pagó
    if (l.costo !== null && l.costo !== l.p.costo_ref) await q('update productos set costo_ref = $2 where id = $1', [l.p.id, l.costo]);
  }
  return d;
}

// Guarda qué se vendió (VP) y lo descuenta de la bodega. No toca la caja.
export async function guardarVendidos(q, ctx, { fecha, venta = null, nota = null, lineas }) {
  let sin = 0;
  const d = await nuevoDocumento(q, ctx, 'venta', { fecha, venta, nota });
  const deCatalogo = lineas.filter(l => l.p.id).map(l => l.p.id);
  if (deCatalogo.length) await apartar(q, [ctx.empresaId], deCatalogo);
  for (const [k, l] of lineas.entries()) {
    // Solo descuenta si el producto ya se había contado para el día de la venta: un conteo posterior ya no incluye lo que se vendió antes
    const [i] = l.p.id ? await q(`select contado_en is not null and (contado_en at time zone 'America/Bogota')::date <= $3::date cuenta from inventario where empresa_id = $1 and producto_id = $2`, [ctx.empresaId, l.p.id, fecha]) : [{ cuenta: false }];
    let costo = l.p.costo_ref === null ? null : Number(l.p.costo_ref) * l.cantidad;
    if (i.cuenta) {
      exigir(!l.p.maneja_serial || l.seriales, `${l.p.descripcion}: marca el serial que se vendió. Si no aparece, no está en la bodega de esta empresa.`);
      const g = await sacar(q, { empresa: ctx.empresaId, producto: l.p.id, tipo: 'venta', cantidad: l.cantidad, seriales: l.seriales, documento: d.doc, documentoId: d.id, usuario: ctx.usuario.id });
      costo = g.some(x => x.costo === null) ? null : g.reduce((s, x) => s + Number(x.costo) * x.cantidad, 0);
    } else sin++;
    await q(`insert into inv_venta_lineas (documento_id, orden, producto_id, descripcion, cantidad, precio, costo_total, seriales, descontado) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [d.id, k + 1, l.p.id, l.p.id ? null : l.p.descripcion, l.cantidad, l.precio, costo, l.seriales, i.cuenta]);
  }
  return { d, sin };
}

// Devuelve los productos a la bodega y, si la empresa lleva la caja venta por venta, quita lo que esa venta había sumado
export async function deshacer(q, venta, motivo, usuario) {
  const [d] = await q('select * from inv_documentos where venta_id = $1 and anulado_en is null for update', [venta]);
  await q(`delete from movimientos where venta_pago_id in (select id from venta_pagos where venta_id = $1 and forma not in ('financiada', 'credito_directo'))`, [venta]);
  return d ? anularDocumento(q, d, motivo, usuario) : null;
}

// Una venta con un cambio o una devolución encima no se anula: primero se anula esa devolución
export async function sinDevoluciones(q, venta) {
  const [r] = await q(`select d.numero, d.tipo, x.venta_id = $1 original from venta_devoluciones x join inv_documentos d on d.id = x.documento_id where (x.venta_id = $1 or x.cambio_id = $1) and x.anulada_en is null order by x.creado_en desc limit 1`, [venta]);
  exigir(!r, r?.original ? `Esta venta tiene la devolución ${numeroInv(r)}. Anula primero la devolución.` : `Esta venta salió del cambio ${r && numeroInv(r)}. Anula el cambio y se anulan las dos cosas.`);
}
export const nombreProductos = lineas => lineas.map(l => `${l.cantidad > 1 ? `${l.cantidad} × ` : ''}${l.p.descripcion}${l.seriales ? ` (${l.seriales.join(', ')})` : ''}`).join(' + ').slice(0, 300);
