import 'server-only';
import { sql } from './db';
import { hoy } from './fechas';
import { Aviso, exigir } from '@/servidor/comun';
import { codigoLibre } from './productos';

export const numeroConteo = n => `INV-${String(n).padStart(4, '0')}`;
export const TIPOS_MOV = { inicial: ['Conteo inicial', 'azul'], conteo: ['Conteo', 'gris'], costo: ['Corrección de costo', 'ambar'],
  entrada: ['Entrada', 'verde'], traslado_sale: ['Traslado: sale', 'azul'], traslado_entra: ['Traslado: entra', 'azul'], ajuste: ['Daño o pérdida', 'rojo'],
  tienda_sale: ['Va a una tienda', 'ambar'], tienda_vuelve: ['Vuelve de una tienda', 'verde'], venta: ['Venta', 'verde'], devolucion: ['Devuelto por un cliente', 'azul'], anulacion: ['Anulación', 'gris'] };
// A dónde lleva el documento de un movimiento
export const enlaceMov = (m, ctx) => (m.documento_id ? `/inventario/doc/${m.documento_id}` : !m.origen_id || !['consignacion', 'consignacion_ver', 'consignacion_autorizar'].some(ctx.puede) ? null
  : m.documento.startsWith('ENT') ? `/consignacion/entregas/${m.origen_id}` : `/consignacion/doc/dev/${m.origen_id}`);
export const puedeVerInventario = ctx => ctx.puede('inventario') || ctx.puede('inventario_ver');
export const empresasInventario = ctx => [...new Set([...ctx.empresasCon('inventario'), ...ctx.empresasCon('inventario_ver')])];

// Avisa cuando queda el mínimo o menos. Sin mínimo escrito, avisa solo al agotarse; con mínimo 0 no avisa nunca.
export const AVISA = `(p.activo and i.contado_en is not null and i.minimo is distinct from 0 and i.existencias <= coalesce(i.minimo, 0))`;

// El catálogo completo con lo que tiene esta empresa de cada producto
export async function bodega(empresa) {
  const filas = await sql(`select p.*, coalesce(i.existencias, 0) existencias, coalesce(i.valor, 0) valor, coalesce(i.falta_costo, false) falta_costo, i.minimo, i.contado_en,
      coalesce(${AVISA}, false) avisa, coalesce((select sum(v.disponible) from v_consig_inventario v where v.producto_id = p.id and v.empresa_id = $1), 0)::int en_tiendas,
      (select array_agg(s.serial order by s.serial) from inv_seriales s where s.empresa_id = $1 and s.producto_id = p.id and s.disponible) seriales
    from productos p left join inventario i on i.producto_id = p.id and i.empresa_id = $1 order by p.activo desc, p.descripcion, p.codigo`, [empresa]);
  return filas.map(p => ({ ...p, costo: costoPromedio(p), estado: !p.contado_en ? 'sin' : p.existencias === 0 ? 'agotado' : p.avisa ? 'pocas' : 'disponible' }));
}
export const costoPromedio = i => (i.existencias > 0 && !i.falta_costo ? Number(i.valor) / i.existencias : null);
export const ESTADO_BODEGA = { sin: ['Sin contar', 'gris'], agotado: ['Agotado', 'rojo'], pocas: ['Quedan pocas', 'ambar'], disponible: ['Disponible', 'verde'] };

export const leerSeriales = v => String(v ?? '').split(/[\r\n,;]+/).map(s => s.trim()).filter(Boolean);

// Registra un conteo físico: lo contado reemplaza lo que decía el sistema, y la diferencia queda como movimiento.
// lineas: [{ producto_id, contado, seriales, costo, visto }]. visto = lo que decía el sistema en la pantalla.
export async function registrarConteo(q, { empresa, usuario, lineas, origen = 'pantalla', nota = null }) {
  exigir(lineas.length, 'No escribiste ninguna cantidad.');
  const ids = lineas.map(l => l.producto_id);
  await q(`insert into inventario (empresa_id, producto_id) select $1, x from unnest($2::uuid[]) x order by x on conflict do nothing`, [empresa, ids]);
  const actual = Object.fromEntries((await q(`select i.*, p.codigo, p.descripcion, p.maneja_serial, p.costo_ref from inventario i join productos p on p.id = i.producto_id
    where i.empresa_id = $1 and i.producto_id = any($2) order by i.producto_id for update of i`, [empresa, ids])).map(i => [i.producto_id, i]));
  const enBodega = {};
  for (const s of await q(`select producto_id, serial from inv_seriales where empresa_id = $1 and producto_id = any($2) and disponible`, [empresa, ids])) (enBodega[s.producto_id] ??= []).push(s.serial);

  const [{ n: numero }] = await q(`select siguiente_numero($1, 'inv_conteo') n`, [empresa]);
  const [{ id: conteo }] = await q(`insert into inv_conteos (empresa_id, numero, fecha, origen, productos, nota, creado_por) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [empresa, numero, hoy(), origen, lineas.length, nota, usuario]);
  const movs = [];
  let entraron = 0, salieron = 0, sinCosto = 0;
  for (const l of lineas) {
    const i = actual[l.producto_id];
    exigir(i, 'Uno de los productos ya no existe. Vuelve a abrir la página.');
    if (l.visto !== undefined && l.visto !== i.existencias) throw new Aviso(`${i.descripcion}: mientras contabas pasó de ${l.visto} a ${i.existencias} unidades. Vuelve a abrir la página y revísalo.`);
    const costo = l.costo ?? costoPromedio(i) ?? i.costo_ref ?? null;
    const mov = (cantidad, seriales) => {
      movs.push({ producto_id: l.producto_id, tipo: i.contado_en ? 'conteo' : 'inicial', cantidad, costo: cantidad > 0 ? costo : null, seriales });
      if (cantidad > 0) { entraron += cantidad; if (costo === null) sinCosto++; } else salieron -= cantidad;
    };
    if (i.maneja_serial) {
      const de = new Set((enBodega[l.producto_id] ?? []).map(s => s.toUpperCase())), a = new Set(l.seriales.map(s => s.toUpperCase()));
      if (a.size !== l.seriales.length) throw new Aviso(`${i.descripcion}: hay un serial repetido.`);
      const salen = (enBodega[l.producto_id] ?? []).filter(s => !a.has(s.toUpperCase())), entran = l.seriales.filter(s => !de.has(s.toUpperCase()));
      if (salen.length) mov(-salen.length, salen);
      if (entran.length) mov(entran.length, entran);
    } else if (l.contado !== i.existencias) mov(l.contado - i.existencias, null);
  }
  if (movs.length) await q(`insert into inv_movimientos (empresa_id, producto_id, fecha, tipo, cantidad, costo_unitario, seriales, documento, conteo_id, nota, usuario_id)
    select $1, x.producto_id, $2, x.tipo, x.cantidad, x.costo, x.seriales, $3, $4, $5, $6
    from json_to_recordset($7) x(orden int, producto_id uuid, tipo text, cantidad int, costo numeric, seriales text[]) order by x.orden`,
    [empresa, hoy(), numeroConteo(numero), conteo, nota, usuario, JSON.stringify(movs.map((m, orden) => ({ orden, ...m })))]);
  await q(`update inventario set contado_en = now() where empresa_id = $1 and producto_id = any($2)`, [empresa, ids]);
  return { numero: numeroConteo(numero), contados: lineas.length, entraron, salieron, sinCosto };
}

// ───────── Carga desde Excel ─────────
const NORM = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const plata = v => { const s = String(v).replace(/[$\s]/g, ''); if (!/^\d[\d.,]*$/.test(s)) return NaN; const n = Number(s.replace(/\./g, '').replace(',', '.')); return n < 1e12 ? n : NaN; };
const entero = v => (/^\d{1,6}$/.test(String(v).trim()) ? Number(v) : NaN);
const SI = { si: true, s: true, x: true, no: false, n: false };

// Revisa las filas sin guardar nada: qué se crea, qué cambia, qué se cuenta y qué está mal.
export async function revisarCarga(q, empresa, filas, conCosto) {
  const cat = await q(`select p.*, coalesce(i.existencias, 0) existencias, i.minimo, i.contado_en,
    exists (select 1 from consig_entrega_lineas l where l.producto_id = p.id) or exists (select 1 from inv_movimientos m where m.producto_id = p.id) usado
    from productos p left join inventario i on i.producto_id = p.id and i.empresa_id = $1`, [empresa]);
  const porCodigo = new Map(cat.map(p => [p.codigo.toUpperCase(), p])), porNombre = new Map(cat.map(p => [NORM(p.descripcion), p]));
  // Excel suele quitar los ceros de adelante de un código de barras: 0123 llega como 123
  const sinCeros = new Map();
  for (const p of cat) if (/^0+\d+$/.test(p.codigo)) { const k = p.codigo.replace(/^0+/, ''); sinCeros.set(k, sinCeros.has(k) ? null : p); }
  const errores = [], plan = [], vistos = new Map(), nombres = new Map(), seriales = new Map();
  for (const f of filas) {
    const mal = m => errores.push({ fila: f.fila, mensaje: m });
    const t = k => String(f[k] ?? '').trim();
    let codigo = t('codigo').toUpperCase();
    const descripcion = t('descripcion').slice(0, 160);
    if (/^\d+([.,]\d+)?E\+?\d+$/.test(codigo)) { mal(`Excel dañó el código (${codigo}). Pon esa columna como texto y escríbelo completo.`); continue; }
    if (codigo.length > 30) { mal('El código tiene más de 30 letras o números.'); continue; }
    const p = codigo ? porCodigo.get(codigo) ?? sinCeros.get(codigo) ?? null : null;
    if (p) codigo = p.codigo.toUpperCase();
    if (!p && !descripcion) { mal('Falta la descripción del producto nuevo.'); continue; }
    if (!codigo && porNombre.has(NORM(descripcion))) { mal(`Ya existe "${descripcion}" con el código ${porNombre.get(NORM(descripcion)).codigo}. Escribe ese código en la fila.`); continue; }
    if (codigo ? vistos.has(codigo) : nombres.has(NORM(descripcion))) { mal(`Está repetido: también sale en la fila ${codigo ? vistos.get(codigo) : nombres.get(NORM(descripcion))}.`); continue; }
    if (codigo) vistos.set(codigo, f.fila); else nombres.set(NORM(descripcion), f.fila);

    const antes = errores.length;
    const leer = (k, fn, que) => { if (!t(k)) return null; const v = fn(t(k)); if (Number.isNaN(v)) mal(`${que} no se entiende: "${t(k).slice(0, 30)}".`); return v; };
    const costo = conCosto ? leer('costo', plata, 'El costo') : null, precio = leer('precio', plata, 'El precio');
    const minimo = leer('minimo', entero, 'El mínimo'); let cantidad = leer('cantidad', entero, 'La cantidad');
    const ser = leerSeriales(t('seriales'));
    let maneja = t('maneja_serial') ? SI[NORM(t('maneja_serial'))] : undefined;
    if (t('maneja_serial') && maneja === undefined) mal('En "Maneja serial" escribe Sí o No.');
    if (p && maneja !== undefined && maneja !== p.maneja_serial && p.usado) mal(`El producto ya tiene movimientos: no se puede cambiar si maneja serial.`);
    maneja ??= p ? p.maneja_serial : ser.length > 0;
    if (ser.length && !maneja) mal('Trae seriales, pero el producto no maneja serial.');
    if (maneja && ser.length) { if (cantidad !== null && cantidad !== ser.length) mal(`Dice ${cantidad} unidades, pero trae ${ser.length} seriales.`); cantidad = ser.length; }
    else if (maneja && cantidad > 0) mal(`Faltan los seriales de las ${cantidad} unidades.`);
    for (const s of ser) { const k = `${codigo || NORM(descripcion)}|${s.toUpperCase()}`; if (seriales.has(k)) mal(`El serial ${s} está repetido.`); seriales.set(k, 1); }
    if (errores.length > antes) continue;
    const nuevo = { descripcion: descripcion || p?.descripcion, referencia: t('referencia').slice(0, 120) || p?.referencia || null, costo_ref: costo ?? p?.costo_ref ?? null,
      precio_ref: precio ?? p?.precio_ref ?? null, maneja_serial: maneja };
    const cambia = p ? Object.keys(nuevo).some(k => nuevo[k] !== p[k]) || (minimo !== null && minimo !== p.minimo) : true;
    if (p && !cambia && cantidad === null) continue;         // fila de la plantilla que nadie llenó
    plan.push({ fila: f.fila, id: p?.id ?? null, codigo: p?.codigo ?? codigo, ...nuevo, minimo, cantidad, seriales: ser, costo, cambia, antes: p?.contado_en ? p.existencias : null });
  }
  // Un aparato no puede estar en las dos empresas
  const conSerial = plan.filter(l => l.id && l.seriales.length);
  if (conSerial.length) for (const r of await q(`select s.producto_id, s.serial from inv_seriales s where s.disponible and s.empresa_id <> $1 and s.producto_id = any($2)`, [empresa, conSerial.map(l => l.id)])) {
    const l = conSerial.find(x => x.id === r.producto_id && x.seriales.some(s => s.toUpperCase() === r.serial.toUpperCase()));
    if (l) errores.push({ fila: l.fila, mensaje: `El serial ${r.serial} está en la bodega de la otra empresa.` });
  }
  return { errores: errores.sort((a, b) => a.fila - b.fila), plan };
}

export async function aplicarCarga(q, { empresa, usuario, plan }) {
  for (const l of plan) if (!l.codigo) l.codigo = await codigoLibre(q, empresa);
  const campos = 'x(codigo text, descripcion text, referencia text, costo_ref numeric, precio_ref numeric, maneja_serial boolean, id uuid)';
  const nuevos = plan.filter(l => !l.id), cambian = plan.filter(l => l.id && l.cambia);
  if (nuevos.length) {
    const r = await q(`insert into productos (empresa_id, codigo, descripcion, referencia, costo_ref, precio_ref, maneja_serial)
      select $1, x.codigo, x.descripcion, x.referencia, x.costo_ref, x.precio_ref, x.maneja_serial from json_to_recordset($2) ${campos} returning id, codigo`, [empresa, JSON.stringify(nuevos)]);
    const id = new Map(r.map(x => [x.codigo, x.id]));
    for (const l of nuevos) l.id = id.get(l.codigo);
  }
  if (cambian.length) await q(`update productos p set descripcion = x.descripcion, referencia = x.referencia, costo_ref = x.costo_ref, precio_ref = x.precio_ref, maneja_serial = x.maneja_serial
    from json_to_recordset($1) ${campos} where p.id = x.id and (p.descripcion, p.referencia, p.costo_ref, p.precio_ref, p.maneja_serial) is distinct from (x.descripcion, x.referencia, x.costo_ref, x.precio_ref, x.maneja_serial)`, [JSON.stringify(cambian)]);
  const min = plan.filter(l => l.minimo !== null);
  if (min.length) await q(`insert into inventario (empresa_id, producto_id, minimo) select $1, x.id, x.minimo from json_to_recordset($2) x(id uuid, minimo int)
    on conflict (empresa_id, producto_id) do update set minimo = excluded.minimo`, [empresa, JSON.stringify(min)]);
  const contadas = plan.filter(l => l.cantidad !== null);
  const conteo = contadas.length ? await registrarConteo(q, { empresa, usuario, origen: 'excel', nota: 'Cargado desde Excel',
    lineas: contadas.map(l => ({ producto_id: l.id, contado: l.cantidad, seriales: l.seriales, costo: l.costo })) }) : null;
  return { nuevos: nuevos.length, cambian: cambian.length, conteo };
}
