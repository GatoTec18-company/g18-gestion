'use server';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { guardarComprobante } from '@/lib/comprobantes';
import { numeroDoc } from '@/lib/consignacion';
import { redirect } from 'next/navigation';
import { accion, Aviso, empresaElegida, exigir } from './comun';

const uuid = v => /^[0-9a-f-]{36}$/i.test(String(v ?? ''));
const corto = (v, n) => texto(v)?.slice(0, n) ?? null;
const pct = v => { const s = texto(v); if (s === null) return null; const n = Number(s.replace('%', '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const nombreUsuario = async (q, id) => (await q('select nombre from miembros where user_id = $1 limit 1', [id]))[0]?.nombre ?? null;

// La fecha de un documento: válida y nunca en el futuro
function fechaDoc(v) {
  const f = texto(v) ?? hoy();
  exigir(fechaValida(f), 'La fecha no es válida.');
  exigir(f <= hoy(), 'La fecha no puede ser futura.');
  return f;
}

// El registro debe ser de una empresa donde la persona tiene ese permiso
async function registro(q, ctx, tabla, id, permiso, nombre) {
  exigir(uuid(id), `${nombre} no válido.`);
  const [r] = await q(`select * from ${tabla} where id = $1 for update`, [id]);
  exigir(r && ctx.empresasCon(permiso).includes(r.empresa_id), `${nombre} no encontrado.`);
  return r;
}

// ───────── Catálogo de productos ─────────

export const guardarProducto = accion('consignacion', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  const descripcion = corto(fd.get('descripcion'), 160);
  exigir(descripcion, 'Escribe la descripción del producto.');
  const costo = texto(fd.get('costo_ref')) ? monto(fd.get('costo_ref')) : null;
  const precio = texto(fd.get('precio_ref')) ? monto(fd.get('precio_ref')) : null;
  exigir((costo === null || costo >= 0) && (precio === null || precio >= 0), 'Los valores no pueden ser negativos.');
  let codigo = corto(fd.get('codigo'), 30)?.toUpperCase() ?? null;
  let msg;
  await transaccion(async q => {
    const datos = [descripcion, corto(fd.get('referencia'), 120), costo, precio, fd.get('maneja_serial') === 'on'];
    if (id) {
      const p = await registro(q, ctx, 'productos', id, 'consignacion', 'Producto');
      exigir(codigo, 'El código no puede quedar vacío.');
      // Si ya se entregó, no se puede cambiar si maneja serial (las entregas quedaron hechas de una forma)
      if (p.maneja_serial !== datos[4]) {
        const [usado] = await q('select 1 from consig_entrega_lineas where producto_id = $1 limit 1', [id]);
        exigir(!usado, 'Este producto ya tiene entregas: no se puede cambiar si maneja serial.');
      }
      await q(`update productos set codigo = $2, descripcion = $3, referencia = $4, costo_ref = $5, precio_ref = $6, maneja_serial = $7, activo = $8 where id = $1`,
        [id, codigo, ...datos, fd.get('activo') === 'on']);
      msg = `Producto ${codigo} actualizado.`;
    } else {
      const empresa = empresaElegida(fd, ctx, 'consignacion');
      if (!codigo) codigo = `P-${String((await q(`select siguiente_numero($1, 'consig_producto') n`, [empresa]))[0].n).padStart(4, '0')}`;
      await q(`insert into productos (empresa_id, codigo, descripcion, referencia, costo_ref, precio_ref, maneja_serial) values ($1,$2,$3,$4,$5,$6,$7)`,
        [empresa, codigo, ...datos]);
      msg = `Producto ${codigo} creado.`;
    }
  }, ctx.usuario.id).catch(e => {
    if (String(e.message).includes('productos_codigo_uq')) throw new Aviso(`Ya existe un producto con el código ${codigo}.`);
    throw e;
  });
  return { ok: true, mensaje: msg };
});

// ───────── Consignatarios (ligados a un tercero: NIT, teléfono, correo, dirección) ─────────

export const guardarConsignatario = accion('consignacion', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  const nombre = corto(fd.get('nombre'), 120);
  const nit = corto(fd.get('documento'), 30);
  exigir(nombre, 'Escribe la razón social o nombre.');
  exigir(nit, 'Escribe el NIT o la cédula.');
  const modelo = fd.get('modelo') === 'comision' ? 'comision' : 'precio';
  const comision = pct(fd.get('comision_pct')), iva = pct(fd.get('iva_pct')) ?? 0, rete = pct(fd.get('retencion_pct')) ?? 0;
  for (const v of [comision ?? 0, iva, rete]) exigir(Number.isFinite(v) && v >= 0 && v <= 100, 'Los porcentajes van de 0 a 100.');
  exigir(modelo !== 'comision' || comision !== null, 'Escribe el porcentaje de comisión.');
  const plazo = Math.floor(Number(texto(fd.get('plazo_dias')) ?? 30));
  exigir(plazo >= 0 && plazo <= 365, 'El plazo para liquidar va de 0 a 365 días.');
  const tel = corto(fd.get('telefono'), 40), correo = corto(fd.get('correo'), 120), dir = corto(fd.get('direccion'), 200);
  let msg;
  await transaccion(async q => {
    let c, empresa;
    if (id) { c = await registro(q, ctx, 'consignatarios', id, 'consignacion', 'Consignatario'); empresa = c.empresa_id; }
    else empresa = empresaElegida(fd, ctx, 'consignacion');
    // El tercero: si ya existe con ese NIT en la empresa se reutiliza; si no, se crea como cliente
    let [t] = await q('select id from terceros where empresa_id = $1 and documento = $2', [empresa, nit]);
    if (!t && c?.tercero_id) {
      [t] = await q('select id from terceros where id = $1', [c.tercero_id]);
      await q('update terceros set documento = $2 where id = $1', [t.id, nit]);
    }
    if (t) await q(`update terceros set nombre = $2, telefono = coalesce($3, telefono), correo = coalesce($4, correo), direccion = coalesce($5, direccion), es_cliente = true where id = $1`,
      [t.id, nombre, tel, correo, dir]);
    else [t] = await q(`insert into terceros (empresa_id, nombre, documento, telefono, correo, direccion, es_cliente) values ($1,$2,$3,$4,$5,$6,true) returning id`,
      [empresa, nombre, nit, tel, correo, dir]);
    const [otro] = await q('select nombre from consignatarios where empresa_id = $1 and tercero_id = $2 and id <> coalesce($3::uuid, gen_random_uuid())', [empresa, t.id, id]);
    exigir(!otro, `Ese NIT ya es del consignatario ${otro?.nombre}.`);
    let codigo = corto(fd.get('codigo'), 20)?.toUpperCase() ?? c?.codigo;
    if (!codigo) codigo = `CS-${String((await q(`select count(*)::int + 1 n from consignatarios where empresa_id = $1`, [empresa]))[0].n).padStart(3, '0')}`;
    const datos = [codigo, nombre, tel, t.id, corto(fd.get('ciudad'), 80), corto(fd.get('contacto'), 120), corto(fd.get('condiciones'), 500),
      modelo, modelo === 'comision' ? comision : null, iva, rete, plazo, corto(fd.get('nota'), 300)];
    if (id) {
      await q(`update consignatarios set codigo = $2, nombre = $3, telefono = $4, tercero_id = $5, ciudad = $6, contacto = $7, condiciones = $8,
                 modelo = $9, comision_pct = $10, iva_pct = $11, retencion_pct = $12, plazo_dias = $13, nota = $14, activo = $15 where id = $1`,
        [id, ...datos, fd.get('activo') === 'on']);
      msg = `Consignatario ${codigo} actualizado.`;
    } else {
      [c] = await q(`insert into consignatarios (empresa_id, codigo, nombre, telefono, tercero_id, ciudad, contacto, condiciones, modelo, comision_pct, iva_pct, retencion_pct, plazo_dias, nota)
                     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *`, [empresa, ...datos]);
      msg = `Consignatario ${codigo} creado.`;
    }
    // Usuario con el que la tienda entra a su portal (solo quien maneja la configuración lo cambia)
    if (fd.has('usuario_id') && ctx.puede('configuracion')) {
      const usuario = texto(fd.get('usuario_id'));
      if (usuario) {
        exigir((await q('select 1 from miembros where user_id = $1 and activo', [usuario])).length, 'Usuario no encontrado.');
        const [ya] = await q('select nombre from consignatarios where usuario_id = $1 and id <> $2', [usuario, c.id]);
        exigir(!ya, `Ese usuario ya está ligado a ${ya?.nombre}.`);
      }
      await q('update consignatarios set usuario_id = $2 where id = $1', [c.id, usuario]);
    }
  }, ctx.usuario.id).catch(e => {
    if (String(e.message).includes('consignatarios_codigo_uq')) throw new Aviso('Ya existe un consignatario con ese código.');
    throw e;
  });
  return { ok: true, mensaje: msg };
});

// ───────── Entregas (ENT) ─────────

// Lee las líneas del formulario y las valida contra el catálogo
async function leerLineas(q, fd, empresa) {
  const col = k => fd.getAll(k).map(String);
  const prod = col('producto_id'), cant = col('cantidad'), costo = col('costo'), pact = col('pactado'), sug = col('sugerido'), ser = col('seriales');
  const lineas = [];
  for (let i = 0; i < prod.length; i++) {
    if (!uuid(prod[i])) continue;
    const n = `Línea ${lineas.length + 1}`;
    const [p] = await q('select * from productos where id = $1 and empresa_id = $2', [prod[i], empresa]);
    exigir(p, `${n}: el producto no es de la empresa dueña de la mercancía.`);
    exigir(p.activo, `${n}: el producto ${p.codigo} está inactivo.`);
    const seriales = p.maneja_serial ? [...new Set(String(ser[i] ?? '').split(/[\r\n,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean))] : null;
    const cantidad = p.maneja_serial ? seriales.length : Math.floor(Number(cant[i]));
    exigir(!p.maneja_serial || seriales.length, `${n}: ${p.descripcion} maneja serial. Escribe un serial o IMEI por unidad.`);
    exigir(Number.isInteger(cantidad) && cantidad > 0 && cantidad <= 10000, `${n}: la cantidad debe ser un número entero mayor que cero.`);
    const c = monto(costo[i]) ?? Number(p.costo_ref ?? NaN), pa = monto(pact[i]), su = texto(sug[i]) ? monto(sug[i]) : (p.precio_ref ? Number(p.precio_ref) : null);
    exigir(Number.isFinite(c) && c >= 0, `${n}: escribe el costo unitario.`);
    exigir(pa > 0, `${n}: escribe el precio pactado (lo que la tienda nos paga por unidad).`);
    exigir(su === null || su > 0, `${n}: el precio sugerido debe ser mayor que cero.`);
    lineas.push({ producto: p, cantidad, costo: c, pactado: pa, sugerido: su, seriales });
  }
  exigir(lineas.length, 'Agrega al menos un producto.');
  exigir(lineas.length <= 100, 'Máximo 100 líneas por entrega.');
  // Un serial no se repite en la entrega ni puede estar ya en otra entrega vigente
  const todos = lineas.flatMap(l => (l.seriales ?? []).map(s => `${l.producto.id}|${s}`));
  exigir(new Set(todos).size === todos.length, 'Hay seriales repetidos en la entrega.');
  return lineas;
}

async function serialesLibres(q, lineas, entregaId) {
  for (const l of lineas.filter(x => x.seriales)) {
    const [r] = await q(`select s, e.numero from consig_entrega_lineas el join consig_entregas e on e.id = el.entrega_id, unnest(el.seriales) s
                         where el.producto_id = $1 and e.estado in ('autorizada', 'recibida') and ($3::uuid is null or e.id <> $3) and s = any($2) limit 1`,
      [l.producto.id, l.seriales, entregaId]);
    exigir(!r, `El serial ${r?.s} ya está en la entrega ${r ? numeroDoc('ENT', r.numero) : ''}.`);
  }
}

async function guardarLineas(q, entregaId, lineas) {
  await q('delete from consig_entrega_lineas where entrega_id = $1', [entregaId]);
  for (const [i, l] of lineas.entries())
    await q(`insert into consig_entrega_lineas (entrega_id, orden, producto_id, cantidad, costo_unitario, precio_pactado, precio_sugerido, seriales)
             values ($1,$2,$3,$4,$5,$6,$7,$8)`, [entregaId, i + 1, l.producto.id, l.cantidad, l.costo, l.pactado, l.sugerido, l.seriales]);
}

const cabecera = fd => [fechaDoc(fd.get('fecha')), corto(fd.get('bodega'), 80), corto(fd.get('entrega_nombre'), 120),
  corto(fd.get('recibe_nombre'), 120), corto(fd.get('observaciones'), 1000)];

export const crearEntrega = accion('consignacion', async (ctx, fd) => {
  let doc;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario_id')), 'consignacion', 'Consignatario');
    exigir(c.activo, `${c.nombre} está inactivo.`);
    const lineas = await leerLineas(q, fd, c.empresa_id);
    await serialesLibres(q, lineas, null);
    const [{ n }] = await q(`select siguiente_numero($1, 'consig_ENT') n`, [c.empresa_id]);
    const [e] = await q(`insert into consig_entregas (empresa_id, numero, consignatario_id, fecha, bodega, entrega_nombre, recibe_nombre, observaciones, creado_por)
                         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [c.empresa_id, n, c.id, ...cabecera(fd), ctx.usuario.id]);
    await guardarLineas(q, e.id, lineas);
    await guardarComprobante(q, { empresaId: c.empresa_id, destino: 'consig_entrega', registroId: e.id, archivo: fd.get('archivo') });
    doc = { id: e.id, numero: numeroDoc('ENT', n) };
  }, ctx.usuario.id);
  redirect(`/consignacion/entregas/${doc.id}?nueva=1`);
});

export const editarEntrega = accion('consignacion', async (ctx, fd) => {
  let doc;
  await transaccion(async q => {
    const e = await registro(q, ctx, 'consig_entregas', texto(fd.get('id')), 'consignacion', 'Entrega');
    exigir(e.estado === 'borrador', 'Solo se puede corregir una entrega en borrador. Una autorizada se anula y se hace otra.');
    const lineas = await leerLineas(q, fd, e.empresa_id);
    await serialesLibres(q, lineas, e.id);
    await q(`update consig_entregas set fecha = $2, bodega = $3, entrega_nombre = $4, recibe_nombre = $5, observaciones = $6 where id = $1`, [e.id, ...cabecera(fd)]);
    await guardarLineas(q, e.id, lineas);
    doc = numeroDoc('ENT', e.numero);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Borrador ${doc} actualizado.` };
});

// Autorizar: la mercancía entra al inventario de la tienda (kardex +)
export const autorizarEntrega = accion('consignacion_autorizar', async (ctx, fd) => {
  let msg;
  await transaccion(async q => {
    const e = await registro(q, ctx, 'consig_entregas', texto(fd.get('id')), 'consignacion_autorizar', 'Entrega');
    exigir(e.estado === 'borrador', 'Esa entrega ya no está en borrador.');
    exigir(e.fecha <= hoy(), 'La fecha de la entrega es futura: corrígela antes de autorizar.');
    const [c] = await q('select activo, nombre from consignatarios where id = $1', [e.consignatario_id]);
    exigir(c.activo, `${c.nombre} está inactivo.`);
    const lineas = await q(`select l.*, p.activo, p.codigo, p.descripcion from consig_entrega_lineas l join productos p on p.id = l.producto_id where l.entrega_id = $1`, [e.id]);
    exigir(lineas.length, 'La entrega no tiene productos.');
    const inactivo = lineas.find(l => !l.activo);
    exigir(!inactivo, `El producto ${inactivo?.codigo} está inactivo.`);
    await serialesLibres(q, lineas.map(l => ({ producto: { id: l.producto_id }, seriales: l.seriales })), e.id);
    const doc = numeroDoc('ENT', e.numero);
    for (const l of lineas)
      await q(`insert into consig_kardex (empresa_id, consignatario_id, producto_id, linea_id, fecha, tipo, cantidad, documento, doc_id, usuario_id)
               values ($1,$2,$3,$4,$5,'entrega',$6,$7,$8,$9)`, [e.empresa_id, e.consignatario_id, l.producto_id, l.id, e.fecha, l.cantidad, doc, e.id, ctx.usuario.id]);
    await q(`update consig_entregas set estado = 'autorizada', autorizado_por = $2, autorizado_en = now() where id = $1`, [e.id, ctx.usuario.id]);
    const und = lineas.reduce((s, l) => s + l.cantidad, 0);
    msg = `Entrega ${doc} autorizada: ${und} ${und === 1 ? 'unidad entró' : 'unidades entraron'} al inventario de ${c.nombre}.`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

// Anular: un borrador se descarta; una autorizada se reversa en el kardex si nada se ha vendido ni devuelto
export const anularEntrega = accion('consignacion_autorizar', async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe el motivo de la anulación.');
  let msg;
  await transaccion(async q => {
    const e = await registro(q, ctx, 'consig_entregas', texto(fd.get('id')), 'consignacion_autorizar', 'Entrega');
    exigir(e.estado !== 'anulada', 'Esa entrega ya está anulada.');
    const doc = numeroDoc('ENT', e.numero);
    if (e.estado !== 'borrador') {
      const lineas = await q(`select l.id, l.producto_id, l.cantidad, coalesce(sum(k.cantidad), 0)::int saldo
                              from consig_entrega_lineas l left join consig_kardex k on k.linea_id = l.id where l.entrega_id = $1 group by l.id`, [e.id]);
      exigir(lineas.every(l => l.saldo === l.cantidad), 'Esta entrega ya tiene ventas, devoluciones o ajustes: no se puede anular. Registra una devolución.');
      for (const l of lineas)
        await q(`insert into consig_kardex (empresa_id, consignatario_id, producto_id, linea_id, fecha, tipo, cantidad, documento, doc_id, nota, usuario_id)
                 values ($1,$2,$3,$4,$5,'reversion',$6,$7,$8,$9,$10)`,
          [e.empresa_id, e.consignatario_id, l.producto_id, l.id, hoy(), -l.cantidad, doc, e.id, `Anulación: ${motivo}`, ctx.usuario.id]);
    }
    await q(`update consig_entregas set estado = 'anulada', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [e.id, ctx.usuario.id, motivo]);
    msg = e.estado === 'borrador' ? `Borrador ${doc} anulado.` : `Entrega ${doc} anulada: la mercancía salió del inventario de la tienda (reversión en el kardex).`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

// Recepción: la tienda confirma en su portal, o nosotros la registramos con el acta firmada en papel
async function recibir(q, e, ctx, fd) {
  exigir(e.estado === 'autorizada', e.estado === 'recibida' ? 'Esa entrega ya se recibió.' : 'La entrega todavía no está autorizada.');
  const recibe = corto(fd.get('recibe_nombre'), 120) ?? e.recibe_nombre ?? await nombreUsuario(q, ctx.usuario.id);
  await q(`update consig_entregas set estado = 'recibida', recibido_por = $2, recibido_en = now(), recepcion_nota = $3, recibe_nombre = $4 where id = $1`,
    [e.id, ctx.usuario.id, corto(fd.get('recepcion_nota'), 500), recibe]);
  return numeroDoc('ENT', e.numero);
}

export const registrarRecepcion = accion('consignacion', async (ctx, fd) => {
  let doc;
  await transaccion(async q => {
    const e = await registro(q, ctx, 'consig_entregas', texto(fd.get('id')), 'consignacion', 'Entrega');
    doc = await recibir(q, e, ctx, fd);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Recepción de ${doc} registrada.` };
});

export const tiendaConfirmarRecepcion = accion(null, async (ctx, fd) => {
  let doc;
  await transaccion(async q => {
    exigir(uuid(fd.get('id')), 'Entrega no válida.');
    const [e] = await q(`select e.* from consig_entregas e join consignatarios c on c.id = e.consignatario_id
                         where e.id = $1 and c.usuario_id = $2 and c.activo for update of e`, [fd.get('id'), ctx.usuario.id]);
    exigir(e, 'Entrega no encontrada.');
    doc = await recibir(q, e, ctx, fd);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Recibiste la entrega ${doc}. Ya puedes imprimir el acta de recepción.` };
});
