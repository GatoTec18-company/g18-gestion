import 'server-only';
import { hoy } from './fechas';
import { exigir } from '@/servidor/comun';

// Mover mercancía: todo entra y sale de la bodega por aquí. Un movimiento no se edita ni se borra; se anula con otro.
export const PREFIJO = { entrada: 'EM', traslado: 'TR', ajuste: 'AI', venta: 'VP', devolucion: 'DV' };
export const numeroInv = d => `${PREFIJO[d.tipo]}-${String(d.numero).padStart(4, '0')}`;
export const MOTIVOS = ['Dañado', 'Perdido o robado', 'Uso de la empresa', 'Regalo o garantía', 'Devolución al proveedor', 'Otro'];

const insertar = async (q, m) => (await q(`insert into inv_movimientos (empresa_id, producto_id, fecha, tipo, cantidad, costo_unitario, seriales, documento, documento_id, origen_id, linea_id, anula_id, nota, usuario_id)
  values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning costo_unitario`, [m.empresa, m.producto, hoy(), m.tipo, m.cantidad, m.costo ?? null, m.seriales ?? null, m.documento,
  m.documentoId ?? null, m.origenId ?? null, m.lineaId ?? null, m.anula ?? null, m.nota ?? null, m.usuario]))[0];

// Aparta (bloquea) las existencias que se van a mover, siempre en el mismo orden para que dos personas no se traben
export async function apartar(q, empresas, productos) {
  await q(`insert into inventario (empresa_id, producto_id) select e, p from unnest($1::uuid[]) e, unnest($2::uuid[]) p order by p, e on conflict do nothing`, [empresas, productos]);
  await q(`select id from inventario where empresa_id = any($1) and producto_id = any($2) order by producto_id, empresa_id for update`, [empresas, productos]);
}

// Costo exacto con el que estaba cada serial, para que al volver a entrar conserve lo que costó: [[costo, [seriales]], …]
export async function porCosto(q, empresa, producto, seriales) {
  const costos = Object.fromEntries((await q(`select distinct on (upper(serial)) upper(serial) s, costo from inv_seriales where empresa_id = $1 and producto_id = $2 and upper(serial) in (select upper(x) from unnest($3::text[]) x)
    order by upper(serial), disponible desc, creado_en desc`, [empresa, producto, seriales])).map(r => [r.s, r.costo]));
  const g = new Map();
  for (const s of seriales) { const c = costos[s.toUpperCase()] ?? null; g.set(c, [...(g.get(c) ?? []), s]); }
  return [...g];
}

// Saca unidades y devuelve los costos con los que salieron: [{ cantidad, costo, seriales }]
export async function sacar(q, m) {
  const [p] = await q(`select p.descripcion, p.maneja_serial, e.nombre, i.existencias from productos p join empresas e on e.id = $1 left join inventario i on i.empresa_id = e.id and i.producto_id = p.id where p.id = $2`, [m.empresa, m.producto]);
  const hay = p.existencias ?? 0;
  exigir(hay >= m.cantidad, `${p.descripcion}: en la bodega de ${p.nombre} ${hay === 0 ? 'no hay ninguna unidad' : hay === 1 ? 'solo hay 1 unidad' : `solo hay ${hay} unidades`} y necesitas ${m.cantidad}. Si llegó mercancía, regístrala primero en Inventario.`);
  let grupos = null;
  if (p.maneja_serial) {
    const [{ faltan }] = await q(`select array_agg(x) faltan from unnest($3::text[]) x where not exists (select 1 from inv_seriales s where s.empresa_id = $1 and s.producto_id = $2 and s.disponible and upper(s.serial) = upper(x))`, [m.empresa, m.producto, m.seriales]);
    exigir(!faltan, `${p.descripcion}: el serial ${faltan?.join(', ')} no está en la bodega de ${p.nombre}.`);
    grupos = await porCosto(q, m.empresa, m.producto, m.seriales);
  }
  const r = await insertar(q, { ...m, cantidad: -m.cantidad, costo: null });
  return grupos ? grupos.map(([costo, seriales]) => ({ cantidad: seriales.length, costo, seriales })) : [{ cantidad: m.cantidad, costo: r.costo_unitario, seriales: null }];
}
export const meter = insertar;

// Anula los movimientos de un documento (documento_id) o de una entrega o devolución de tienda (origen_id)
export async function anularMovimientos(q, { documentoId = null, origenId = null, tipo = null, nota, usuario }) {
  const movs = await q(`select m.*, p.descripcion, e.nombre empresa, p.maneja_serial from inv_movimientos m join productos p on p.id = m.producto_id join empresas e on e.id = m.empresa_id
    where (m.documento_id = $1 or m.origen_id = $2) and m.anula_id is null and ($3::text is null or m.tipo = $3) and not exists (select 1 from inv_movimientos a where a.anula_id = m.id)
    order by (m.cantidad > 0) desc, m.id`, [documentoId, origenId, tipo]);
  if (!movs.length) return 0;
  await apartar(q, [...new Set(movs.map(m => m.empresa_id))], [...new Set(movs.map(m => m.producto_id))]);
  let und = 0;
  for (const m of movs) {                                     // primero sale lo que había entrado (un traslado pasa por las dos bodegas)
    const base = { empresa: m.empresa_id, producto: m.producto_id, tipo: 'anulacion', documento: m.documento, documentoId, origenId, lineaId: m.linea_id, nota, usuario };
    und += Math.abs(m.cantidad);
    if (m.cantidad > 0) {
      const [i] = await q('select existencias from inventario where empresa_id = $1 and producto_id = $2', [m.empresa_id, m.producto_id]);
      const [{ n }] = m.maneja_serial ? await q(`select count(*)::int n from inv_seriales where empresa_id = $1 and producto_id = $2 and disponible and upper(serial) in (select upper(x) from unnest($3::text[]) x)`, [m.empresa_id, m.producto_id, m.seriales]) : [{ n: m.cantidad }];
      exigir(i.existencias >= m.cantidad && n === m.cantidad, `No se puede anular: parte de ${m.descripcion} ya salió de la bodega de ${m.empresa}.`);
      await insertar(q, { ...base, cantidad: -m.cantidad, costo: m.costo_unitario, seriales: m.seriales, anula: m.id });
    } else if (m.maneja_serial) {
      const grupos = await porCosto(q, m.empresa_id, m.producto_id, m.seriales);
      for (const [k, [costo, seriales]] of grupos.entries()) await insertar(q, { ...base, cantidad: seriales.length, costo, seriales, anula: k === 0 ? m.id : null });
    } else await insertar(q, { ...base, cantidad: -m.cantidad, costo: m.costo_unitario, anula: m.id });
  }
  return und;
}

// Anula un documento completo. Si algo se contó después, lo dice: ese conteo ya estaba bien y la anulación lo mueve.
export async function anularDocumento(q, d, motivo, usuario) {
  const doc = numeroInv(d);
  exigir(!d.anulado_en, `${doc} ya está anulado.`);
  const despues = await q(`select distinct p.descripcion from inv_movimientos m join inventario i on i.empresa_id = m.empresa_id and i.producto_id = m.producto_id join productos p on p.id = m.producto_id
    where m.documento_id = $1 and m.anula_id is null and i.contado_en > m.creado_en order by 1 limit 4`, [d.id]);
  const und = await anularMovimientos(q, { documentoId: d.id, nota: `Anulación: ${motivo}`, usuario });
  await q('update inv_documentos set anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1', [d.id, usuario, motivo]);
  return { doc, und, aviso: despues.length ? ` Ojo: ${despues.slice(0, 3).map(x => x.descripcion).join(', ')}${despues.length > 3 ? ' y otros' : ''} se contó después de este documento; revisa que la cantidad sea la correcta.` : '' };
}

// ───────── Tiendas a consignación ─────────
// La bodega solo se descuenta de los productos que ya se contaron; de los demás todavía no se sabe cuántos hay.

export async function salirATienda(q, { entrega, lineas, documento, tienda, usuario }) {
  const de = l => l.bodega_id ?? entrega.empresa_id;
  await apartar(q, [...new Set(lineas.map(de))], [...new Set(lineas.map(l => l.producto_id))]);
  const sinContar = [];
  for (const l of [...lineas].sort((a, b) => (a.producto_id < b.producto_id ? -1 : 1))) {
    const [i] = await q('select contado_en from inventario where empresa_id = $1 and producto_id = $2', [de(l), l.producto_id]);
    if (!i.contado_en) { sinContar.push(l.descripcion); continue; }
    await sacar(q, { empresa: de(l), producto: l.producto_id, tipo: 'tienda_sale', cantidad: l.cantidad, seriales: l.seriales, documento, origenId: entrega.id, lineaId: l.id, nota: `Para ${tienda}`, usuario });
  }
  return sinContar;
}

// Lo que la tienda devuelve en buen estado vuelve a la bodega de la que salió
export async function volverDeTienda(q, { devolucion, documento, tienda, usuario }) {
  const lineas = await q(`select d.*, p.descripcion, p.maneja_serial, l.costo_unitario costo_entrega, coalesce(l.bodega_id, e.empresa_id) bodega,
      (select m.costo_unitario from inv_movimientos m where m.linea_id = l.id and m.tipo = 'tienda_sale' order by m.id desc limit 1) costo_salida
    from consig_devolucion_lineas d join consig_entrega_lineas l on l.id = d.linea_id join consig_entregas e on e.id = l.entrega_id join productos p on p.id = d.producto_id where d.devolucion_id = $1 order by d.producto_id`, [devolucion.id]);
  const buenas = lineas.filter(l => l.estado_fisico === 'bueno'), malas = lineas.filter(l => l.estado_fisico !== 'bueno'), sinContar = [];
  if (buenas.length) await apartar(q, [...new Set(buenas.map(l => l.bodega))], [...new Set(buenas.map(l => l.producto_id))]);
  let und = 0;
  for (const l of buenas) {
    const [i] = await q('select contado_en from inventario where empresa_id = $1 and producto_id = $2', [l.bodega, l.producto_id]);
    if (!i.contado_en) { sinContar.push(l.descripcion); continue; }
    const base = { empresa: l.bodega, producto: l.producto_id, tipo: 'tienda_vuelve', documento, origenId: devolucion.id, lineaId: l.linea_id, nota: `Devuelto por ${tienda}`, usuario };
    const costo = l.costo_salida ?? l.costo_entrega;
    if (l.maneja_serial) for (const [c, seriales] of await porCosto(q, l.bodega, l.producto_id, l.seriales)) await insertar(q, { ...base, cantidad: seriales.length, costo: c ?? costo, seriales });
    else await insertar(q, { ...base, cantidad: l.cantidad, costo });
    und += l.cantidad;
  }
  return { und, sinContar, malas: malas.reduce((s, l) => s + l.cantidad, 0) };
}
