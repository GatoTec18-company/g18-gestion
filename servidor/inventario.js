'use server';
import { redirect } from 'next/navigation';
import { transaccion } from '@/lib/db';
import { monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { anularMovimientos, apartar, meter, MOTIVOS, numeroInv, sacar } from '@/lib/inventarioMov';
import { aplicarCarga, costoPromedio, leerSeriales, registrarConteo, revisarCarga } from '@/lib/inventario';
import { guardarDatosProducto } from '@/lib/productos';
import { accion, exigir } from './comun';

const uuid = v => /^[0-9a-f-]{36}$/i.test(String(v ?? ''));
const unidades = v => { const s = String(v).trim(); exigir(/^\d{1,6}$/.test(s), `"${s.slice(0, 20)}" no es una cantidad válida: escribe solo números enteros.`); return Number(s); };
const plata = (v, que) => { if (!texto(v)) return null; const n = monto(v); exigir(n !== null && n >= 0, `${que} no es válido.`); return n; };
const resumen = r => `${r.numero}: ${r.contados} ${r.contados === 1 ? 'producto contado' : 'productos contados'}${r.entraron ? `, entran ${r.entraron} ${r.entraron === 1 ? 'unidad' : 'unidades'}` : ''}${r.salieron ? `, salen ${r.salieron} ${r.salieron === 1 ? 'unidad' : 'unidades'}` : ''}${!r.entraron && !r.salieron ? ', todo cuadra con el sistema' : ''}.`;

// Crear o cambiar un producto del catálogo; el mínimo es de la empresa en pantalla
export const guardarProductoInventario = accion('inventario', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  const minimo = texto(fd.get('minimo')) ? unidades(fd.get('minimo')) : null;
  const r = await transaccion(async q => {
    let producto = null;
    if (id) {
      exigir(uuid(id), 'Producto no válido.');
      [producto] = await q('select * from productos where id = $1 for update', [id]);
      exigir(producto, 'Producto no encontrado.');
      if (producto.activo && fd.get('activo') !== 'on') {
        const [hay] = await q('select 1 from inventario where producto_id = $1 and existencias > 0 limit 1', [id]);
        exigir(!hay, 'Todavía hay unidades en la bodega de alguna de las empresas: no se puede desactivar.');
      }
    }
    const p = await guardarDatosProducto(q, fd, { producto, empresa: ctx.empresaId, conCosto: ctx.puede('inventario_costos') });
    if (producto || minimo !== null) await q(`insert into inventario (empresa_id, producto_id, minimo) values ($1,$2,$3) on conflict (empresa_id, producto_id) do update set minimo = excluded.minimo`, [ctx.empresaId, p.id, minimo]);
    return p;
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Producto ${r.codigo} ${id ? 'actualizado' : 'creado. Ahora cuéntalo en "Contar la bodega"'}.` };
});

// Conteo en pantalla: solo se guardan los productos donde se escribió algo
export const guardarConteo = accion('inventario', async (ctx, fd) => {
  const lineas = [];
  for (const [k, v] of fd.entries()) {
    const [tipo, id] = [k.slice(0, 2), k.slice(2)];
    if (!['c_', 's_'].includes(tipo) || !uuid(id)) continue;
    const ninguno = fd.get(`n_${id}`) === 'on';
    if (!texto(v) && !ninguno) continue;
    const seriales = tipo === 's_' && !ninguno ? leerSeriales(v) : [];
    lineas.push({ producto_id: id, contado: tipo === 's_' ? seriales.length : unidades(v), seriales, visto: unidades(fd.get(`v_${id}`) ?? '0'),
      costo: ctx.puede('inventario_costos') ? plata(fd.get(`k_${id}`), 'El costo') : null });
  }
  const r = await transaccion(q => registrarConteo(q, { empresa: ctx.empresaId, usuario: ctx.usuario.id, lineas, nota: texto(fd.get('nota'))?.slice(0, 200) ?? null }), ctx.usuario.id);
  return { ok: true, mensaje: resumen(r) + (r.sinCosto && ctx.puede('inventario_costos') ? ' Falta el costo de algunos productos: escríbelo en la ficha de cada uno.' : '') };
});

// Corregir cuánto costó lo que hay: queda como movimiento, no borra nada
export const corregirCosto = accion('inventario', async (ctx, fd) => {
  exigir(ctx.puede('inventario_costos'), 'No tienes permiso para cambiar costos.');
  const id = texto(fd.get('id')), serial = texto(fd.get('serial'));
  exigir(uuid(id), 'Producto no válido.');
  const costo = plata(fd.get('costo'), 'El costo');
  exigir(costo !== null, 'Escribe el costo de cada unidad.');
  await transaccion(async q => {
    const [i] = await q(`select i.existencias, p.maneja_serial from inventario i join productos p on p.id = i.producto_id where i.empresa_id = $1 and i.producto_id = $2 for update of i`, [ctx.empresaId, id]);
    exigir(i?.existencias > 0, 'No hay unidades en la bodega para corregirles el costo.');
    exigir(!i.maneja_serial || serial, 'Elige el serial.');
    await q(`insert into inv_movimientos (empresa_id, producto_id, fecha, tipo, cantidad, costo_unitario, seriales, documento, nota, usuario_id) values ($1,$2,$3,'costo',0,$4,$5,'Costo',$6,$7)`,
      [ctx.empresaId, id, hoy(), costo, i.maneja_serial ? [serial] : null, texto(fd.get('nota'))?.slice(0, 200) ?? null, ctx.usuario.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Costo corregido a ${cop(costo)} por unidad.` };
});

// Carga desde Excel: primero revisa (no guarda nada) y, si la persona confirma, guarda todo junto
export const cargarInventario = accion('inventario', async (ctx, fd) => {
  let filas;
  try { filas = JSON.parse(String(fd.get('filas'))); } catch { filas = null; }
  exigir(Array.isArray(filas) && filas.length, 'El archivo no tiene productos.');
  exigir(filas.length <= 2000, 'El archivo tiene más de 2.000 filas. Divídelo en varios.');
  filas = filas.map(f => ({ ...f, fila: Number(f?.fila) || 0 }));
  const aplicar = fd.get('aplicar') === 'si', conCosto = ctx.puede('inventario_costos');
  return transaccion(async q => {
    if (aplicar) await q(`select pg_advisory_xact_lock(hashtext('inventario_carga'))`);
    const { errores, plan } = await revisarCarga(q, ctx.empresaId, filas, conCosto);
    if (errores.length) return { ok: false, mensaje: `Hay ${errores.length} ${errores.length === 1 ? 'dato' : 'datos'} por corregir en el archivo. No se guardó nada.`, errores: errores.slice(0, 50) };
    exigir(plan.length, 'El archivo no trae nada nuevo: ninguna cantidad ni cambio.');
    if (!aplicar) return { ok: true, revision: { nuevos: plan.filter(l => !l.id).length, cambian: plan.filter(l => l.id && l.cambia).length, contados: plan.filter(l => l.cantidad !== null).length,
      unidades: plan.reduce((s, l) => s + (l.cantidad ?? 0), 0),
      filas: plan.slice(0, 200).map(l => ({ fila: l.fila, codigo: l.codigo || 'automático', descripcion: l.descripcion, nuevo: !l.id, antes: l.antes, cantidad: l.cantidad, precio: l.precio_ref, costo: conCosto ? l.costo_ref : null })) } };
    const r = await aplicarCarga(q, { empresa: ctx.empresaId, usuario: ctx.usuario.id, plan });
    return { ok: true, listo: true, mensaje: [r.nuevos && `${r.nuevos} ${r.nuevos === 1 ? 'producto creado' : 'productos creados'}`, r.cambian && `${r.cambian} ${r.cambian === 1 ? 'actualizado' : 'actualizados'}`].filter(Boolean).join(' y ')
      + `${r.nuevos || r.cambian ? '. ' : ''}${r.conteo ? resumen(r.conteo) : ''}` };
  }, ctx.usuario.id);
});

// ═════════ Etapa 2: entradas (EM), traslados (TR) y daños o pérdidas (AI) ═════════

const corto = (v, n) => texto(v)?.slice(0, n) ?? null;

// Renglones del formulario: [{ id | nuevo:{…}, cantidad, seriales, costo, estaba_en_cero }]
async function leerRenglones(q, fd, { entra, conCosto, empresa }) {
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
    } else {
      exigir(uuid(f?.id), `${n}: elige un producto de la lista.`);
      [p] = await q('select * from productos where id = $1', [f.id]);
      exigir(p?.activo, `${n}: el producto no existe o está inactivo.`);
    }
    exigir(!out.some(x => x.p.id === p.id), `${p.descripcion} está dos veces. Déjalo en un solo renglón.`);
    const seriales = p.maneja_serial ? (Array.isArray(f.seriales) ? f.seriales.map(String).map(s => s.trim()).filter(Boolean) : leerSeriales(f.seriales)) : null;
    if (seriales) {
      exigir(seriales.length, `${p.descripcion}: faltan los seriales.`);
      exigir(new Set(seriales.map(s => s.toUpperCase())).size === seriales.length, `${p.descripcion}: hay un serial repetido.`);
    }
    const cantidad = seriales ? seriales.length : texto(f.cantidad) ? unidades(f.cantidad) : 0;
    exigir(cantidad > 0, `${p.descripcion}: escribe la cantidad.`);
    out.push({ p, cantidad, seriales, costo: conCosto ? plata(f.costo, `El costo de ${p.descripcion}`) : null, enCero: f.estaba_en_cero === true });
  }
  return out;
}

const nuevoDocumento = async (q, ctx, tipo, d) => {
  const [{ n }] = await q('select siguiente_numero($1, $2) n', [ctx.empresaId, `inv_${tipo}`]);
  const [r] = await q(`insert into inv_documentos (empresa_id, tipo, numero, fecha, destino_id, compra_id, proveedor, factura, motivo, nota, creado_por) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
    [ctx.empresaId, tipo, n, hoy(), d.destino ?? null, d.compra ?? null, d.proveedor ?? null, d.factura ?? null, d.motivo ?? null, d.nota ?? null, ctx.usuario.id]);
  return { ...r, doc: numeroInv(r) };
};
// Producto que nunca se ha contado y del que se sabe que no había ninguno: desde ahora lleva sus existencias al día
const quedaContado = (q, empresa, lineas) => q(`update inventario set contado_en = now() where empresa_id = $1 and producto_id = any($2) and contado_en is null and existencias = 0`, [empresa, lineas.filter(l => l.enCero).map(l => l.p.id)]);

// Llegó mercancía: de una compra en línea o de un proveedor. No registra ningún pago.
export const recibirMercancia = accion('inventario', async (ctx, fd) => {
  const compra = texto(fd.get('compra_id')), conCosto = ctx.puede('inventario_costos');
  let d;
  await transaccion(async q => {
    let c = null;
    if (compra) {
      exigir(uuid(compra), 'Compra no válida.');
      [c] = await q('select * from compras where id = $1 for update', [compra]);
      exigir(c && c.estado !== 'cancelado', 'Esa compra no existe o está cancelada.');
      exigir(!c.pedido_id, 'Esa compra es para un pedido de cliente: no entra a la bodega.');
      const [ya] = await q('select tipo, numero from inv_documentos where compra_id = $1 and anulado_en is null', [compra]);
      exigir(!ya, `Esa compra ya se recibió${ya ? ` (${numeroInv(ya)})` : ''}.`);
    }
    const lineas = await leerRenglones(q, fd, { entra: true, conCosto, empresa: ctx.empresaId });
    d = await nuevoDocumento(q, ctx, 'entrada', { compra, proveedor: c ? c.tienda : corto(fd.get('proveedor'), 120), factura: c ? c.numero_pedido : corto(fd.get('factura'), 60), nota: corto(fd.get('nota'), 300) });
    await apartar(q, [ctx.empresaId], lineas.map(l => l.p.id));
    await quedaContado(q, ctx.empresaId, lineas);
    for (const l of lineas) {
      const [i] = await q('select existencias, valor, falta_costo from inventario where empresa_id = $1 and producto_id = $2', [ctx.empresaId, l.p.id]);
      await meter(q, { empresa: ctx.empresaId, producto: l.p.id, tipo: 'entrada', cantidad: l.cantidad, costo: l.costo ?? costoPromedio(i) ?? l.p.costo_ref, seriales: l.seriales, documento: d.doc, documentoId: d.id, usuario: ctx.usuario.id });
      // El costo de referencia queda con lo último que se pagó
      if (l.costo !== null && l.costo !== l.p.costo_ref) await q('update productos set costo_ref = $2 where id = $1', [l.p.id, l.costo]);
    }
    if (c && c.estado !== 'entregado') await q(`update compras set estado = 'entregado', actualizado_en = now() where id = $1`, [c.id]);
  }, ctx.usuario.id);
  redirect(`/inventario/doc/${d.id}?nuevo=1`);
});

// Mercancía que una empresa le pasa a la otra, con el costo que tenía
export const trasladarMercancia = accion('inventario', async (ctx, fd) => {
  const destino = texto(fd.get('destino_id'));
  exigir(uuid(destino) && destino !== ctx.empresaId && ctx.empresasCon('inventario').includes(destino), 'Elige a qué empresa va. Necesitas permiso de inventario en las dos.');
  let d;
  await transaccion(async q => {
    const lineas = await leerRenglones(q, fd, { entra: false, conCosto: false, empresa: ctx.empresaId });
    d = await nuevoDocumento(q, ctx, 'traslado', { destino, nota: corto(fd.get('nota'), 300) });
    await apartar(q, [ctx.empresaId, destino], lineas.map(l => l.p.id));
    await quedaContado(q, destino, lineas);
    for (const l of lineas) {
      const base = { producto: l.p.id, documento: d.doc, documentoId: d.id, usuario: ctx.usuario.id };
      for (const g of await sacar(q, { ...base, empresa: ctx.empresaId, tipo: 'traslado_sale', cantidad: l.cantidad, seriales: l.seriales })) await meter(q, { ...base, ...g, empresa: destino, tipo: 'traslado_entra' });
    }
  }, ctx.usuario.id);
  redirect(`/inventario/doc/${d.id}?nuevo=1`);
});

// Lo que se dañó, se perdió o se usó
export const sacarMercancia = accion('inventario', async (ctx, fd) => {
  const motivo = String(fd.get('motivo') ?? ''), nota = corto(fd.get('nota'), 300);
  exigir(MOTIVOS.includes(motivo), 'Elige el motivo.');
  exigir(motivo !== 'Otro' || nota, 'Escribe en la nota qué pasó.');
  let d;
  await transaccion(async q => {
    const lineas = await leerRenglones(q, fd, { entra: false, conCosto: false, empresa: ctx.empresaId });
    d = await nuevoDocumento(q, ctx, 'ajuste', { motivo, nota });
    await apartar(q, [ctx.empresaId], lineas.map(l => l.p.id));
    for (const l of lineas) await sacar(q, { empresa: ctx.empresaId, producto: l.p.id, tipo: 'ajuste', cantidad: l.cantidad, seriales: l.seriales, documento: d.doc, documentoId: d.id, nota: motivo, usuario: ctx.usuario.id });
  }, ctx.usuario.id);
  redirect(`/inventario/doc/${d.id}?nuevo=1`);
});

export const anularDocumentoInventario = accion('inventario', async (ctx, fd) => {
  const id = texto(fd.get('id')), motivo = corto(fd.get('motivo'), 300);
  exigir(uuid(id), 'Documento no válido.');
  exigir(motivo, 'Escribe por qué se anula.');
  let doc;
  await transaccion(async q => {
    const [d] = await q('select * from inv_documentos where id = $1 for update', [id]);
    const mias = ctx.empresasCon('inventario');
    exigir(d && mias.includes(d.empresa_id) && (!d.destino_id || mias.includes(d.destino_id)), 'Documento no encontrado.');
    doc = numeroInv(d);
    exigir(!d.anulado_en, `${doc} ya está anulado.`);
    await anularMovimientos(q, { documentoId: d.id, nota: `Anulación: ${motivo}`, usuario: ctx.usuario.id });
    await q('update inv_documentos set anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1', [d.id, ctx.usuario.id, motivo]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${doc} anulado: las existencias volvieron a como estaban.` };
});
