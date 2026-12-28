'use server';
import { transaccion } from '@/lib/db';
import { monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { aplicarCarga, leerSeriales, registrarConteo, revisarCarga } from '@/lib/inventario';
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
