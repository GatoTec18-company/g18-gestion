'use server';
import { anularMovimientos, salirATienda, volverDeTienda } from '@/lib/inventarioMov';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { guardarComprobante } from '@/lib/comprobantes';
import { guardarDatosProducto } from '@/lib/productos';
import { calcularLiquidacion, numeroDoc, revisarCierre, TIPOS_DOC, ventasPorLiquidar } from '@/lib/consignacion';
import { revalidatePath, revalidateTag } from 'next/cache';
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
  const r = await transaccion(async q => guardarDatosProducto(q, fd, {
    producto: id ? await registro(q, ctx, 'productos', id, 'consignacion', 'Producto') : null,
    empresa: id ? null : empresaElegida(fd, ctx, 'consignacion'), conCosto: true,
  }), ctx.usuario.id);
  return { ok: true, mensaje: `Producto ${r.codigo} ${id ? 'actualizado' : 'creado'}.` };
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
        const [emp] = await q('select 1 from consig_empleados where usuario_id = $1 and activo', [usuario]);
        exigir(!emp, 'Ese usuario es empleado de una tienda: quítalo de empleados antes de darle el portal completo.');
      }
      await q('update consignatarios set usuario_id = $2 where id = $1', [c.id, usuario]);
    }
  }, ctx.usuario.id).catch(e => {
    if (String(e.message).includes('consignatarios_codigo_uq')) throw new Aviso('Ya existe un consignatario con ese código.');
    throw e;
  });
  return { ok: true, mensaje: msg };
});

// Empleados de la tienda: entran con su usuario, ven la mercancía, reportan ventas y devuelven (no ven la cuenta de la tienda)
async function tiendaConfig(q, ctx, id) {
  const c = await registro(q, ctx, 'consignatarios', id, 'consignacion', 'Consignatario');
  exigir(ctx.empresasCon('configuracion').includes(c.empresa_id), 'Dar acceso a la app lo hace alguien con permiso de Configuración.');
  return c;
}
const volverEmpleados = msg => {
  revalidatePath('/', 'layout');
  revalidateTag('alertas');
  redirect(`/consignacion?tab=consignatarios&emp=${msg}&t=${Date.now()}`);
};

export const agregarEmpleadoTienda = accion('consignacion', async (ctx, fd) => {
  const usuario = texto(fd.get('usuario_id'));
  exigir(uuid(usuario), 'Elige el usuario del empleado.');
  await transaccion(async q => {
    const c = await tiendaConfig(q, ctx, texto(fd.get('consignatario_id')));
    exigir((await q('select 1 from miembros where user_id = $1 and activo', [usuario])).length, 'Usuario no encontrado.');
    const [dueno] = await q('select nombre from consignatarios where usuario_id = $1', [usuario]);
    exigir(!dueno, `Ese usuario ya tiene el portal completo de ${dueno?.nombre}.`);
    const [ya] = await q('select c.nombre from consig_empleados x join consignatarios c on c.id = x.consignatario_id where x.usuario_id = $1 and x.activo', [usuario]);
    exigir(!ya, `Ese usuario ya es empleado de ${ya?.nombre}.`);
    await q(`insert into consig_empleados (consignatario_id, usuario_id) values ($1, $2)
             on conflict (usuario_id) do update set consignatario_id = excluded.consignatario_id, activo = true`, [c.id, usuario]);
  }, ctx.usuario.id);
  volverEmpleados('agregado');
});

export const quitarEmpleadoTienda = accion('consignacion', async (ctx, fd) => {
  await transaccion(async q => {
    exigir(uuid(fd.get('id')), 'Empleado no válido.');
    const [x] = await q('select * from consig_empleados where id = $1 for update', [fd.get('id')]);
    exigir(x, 'Empleado no encontrado.');
    await tiendaConfig(q, ctx, x.consignatario_id);
    await q('update consig_empleados set activo = false where id = $1', [x.id]);
  }, ctx.usuario.id);
  volverEmpleados('quitado');
});

// ───────── Entregas (ENT) ─────────

const unds = n => (n === 1 ? '1 unidad volvió' : `${n} unidades volvieron`);
const avisoSinContar = l => (l.length ? ` No se movió en la bodega, porque todavía no se ha contado: ${[...new Set(l)].slice(0, 3).join(', ')}${new Set(l).size > 3 ? ' y otros' : ''}.` : '');

// Lee las líneas del formulario y las valida contra el catálogo. Sirven los productos de cualquier empresa donde la persona
// maneja consignación, sin importar de cuál sea la tienda; al corregir, también los que la entrega ya tenía (previos).
async function leerLineas(q, fd, empresas, previos = []) {
  const col = k => fd.getAll(k).map(String);
  const prod = col('producto_id'), cant = col('cantidad'), costo = col('costo'), pact = col('pactado'), sug = col('sugerido'), ser = col('seriales'), bod = col('bodega_id');
  const lineas = [];
  for (let i = 0; i < prod.length; i++) {
    if (!uuid(prod[i])) continue;
    const n = `Línea ${lineas.length + 1}`;
    const [p] = await q('select * from productos where id = $1 and (empresa_id = any($2) or id = any($3))', [prod[i], empresas, previos]);
    exigir(p, `${n}: el producto no está en tu catálogo.`);
    exigir(p.activo, `${n}: el producto ${p.codigo} está inactivo.`);
    const seriales = p.maneja_serial ? [...new Set(String(ser[i] ?? '').split(/[\r\n,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean))] : null;
    const cantidad = p.maneja_serial ? seriales.length : Math.floor(Number(cant[i]));
    exigir(!p.maneja_serial || seriales.length, `${n}: ${p.descripcion} maneja serial. Escribe un serial o IMEI por unidad.`);
    exigir(Number.isInteger(cantidad) && cantidad > 0 && cantidad <= 10000, `${n}: la cantidad debe ser un número entero mayor que cero.`);
    const c = monto(costo[i]) ?? Number(p.costo_ref ?? NaN), pa = monto(pact[i]), su = texto(sug[i]) ? monto(sug[i]) : (p.precio_ref ? Number(p.precio_ref) : null);
    exigir(Number.isFinite(c) && c >= 0, `${n}: escribe el costo unitario.`);
    exigir(pa > 0, `${n}: escribe el precio pactado (lo que la tienda nos paga por unidad).`);
    exigir(su === null || su > 0, `${n}: el precio sugerido debe ser mayor que cero.`);
    const bodega = uuid(bod[i]) ? bod[i] : null;
    exigir(!bodega || empresas.includes(bodega), `${n}: no manejas la bodega de esa empresa.`);
    lineas.push({ bodega, producto: p, cantidad, costo: c, pactado: pa, sugerido: su, seriales });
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
    await q(`insert into consig_entrega_lineas (entrega_id, orden, producto_id, cantidad, costo_unitario, precio_pactado, precio_sugerido, seriales, bodega_id)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [entregaId, i + 1, l.producto.id, l.cantidad, l.costo, l.pactado, l.sugerido, l.seriales, l.bodega]);
}

const cabecera = fd => [fechaDoc(fd.get('fecha')), corto(fd.get('bodega'), 80), corto(fd.get('entrega_nombre'), 120),
  corto(fd.get('recibe_nombre'), 120), corto(fd.get('observaciones'), 1000)];

export const crearEntrega = accion('consignacion', async (ctx, fd) => {
  let doc;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario_id')), 'consignacion', 'Consignatario');
    exigir(c.activo, `${c.nombre} está inactivo.`);
    const lineas = await leerLineas(q, fd, ctx.empresasCon('consignacion'));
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
    const previos = (await q('select producto_id from consig_entrega_lineas where entrega_id = $1', [e.id])).map(l => l.producto_id);
    const lineas = await leerLineas(q, fd, ctx.empresasCon('consignacion'), previos);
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
    const sinContar = await salirATienda(q, { entrega: e, lineas, documento: doc, tienda: c.nombre, usuario: ctx.usuario.id });
    await q(`update consig_entregas set estado = 'autorizada', autorizado_por = $2, autorizado_en = now() where id = $1`, [e.id, ctx.usuario.id]);
    const und = lineas.reduce((s, l) => s + l.cantidad, 0);
    msg = `Entrega ${doc} autorizada: ${und} ${und === 1 ? 'unidad entró' : 'unidades entraron'} al inventario de ${c.nombre}${sinContar.length === lineas.length ? '' : ' y se descontaron de la bodega'}.${avisoSinContar(sinContar)}`;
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
    let vuelven = 0;
    if (e.estado !== 'borrador') {
      const lineas = await q(`select l.id, l.producto_id, l.cantidad, coalesce(sum(k.cantidad), 0)::int saldo
                              from consig_entrega_lineas l left join consig_kardex k on k.linea_id = l.id where l.entrega_id = $1 group by l.id`, [e.id]);
      exigir(lineas.every(l => l.saldo === l.cantidad), 'Esta entrega ya tiene ventas, devoluciones o ajustes: no se puede anular. Registra una devolución.');
      const [pend] = await q(`select 1 from v_consig_lineas where entrega_id = $1 and venta_pendiente + devolucion_pendiente > 0 limit 1`, [e.id]);
      exigir(!pend, 'Esta entrega tiene ventas reportadas o devoluciones registradas sin cerrar: revísalas primero.');
      for (const l of lineas)
        await q(`insert into consig_kardex (empresa_id, consignatario_id, producto_id, linea_id, fecha, tipo, cantidad, documento, doc_id, nota, usuario_id)
                 values ($1,$2,$3,$4,$5,'reversion',$6,$7,$8,$9,$10)`,
          [e.empresa_id, e.consignatario_id, l.producto_id, l.id, hoy(), -l.cantidad, doc, e.id, `Anulación: ${motivo}`, ctx.usuario.id]);
      vuelven = await anularMovimientos(q, { origenId: e.id, nota: `Anulación: ${motivo}`, usuario: ctx.usuario.id });
    }
    await q(`update consig_entregas set estado = 'anulada', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [e.id, ctx.usuario.id, motivo]);
    msg = e.estado === 'borrador' ? `Borrador ${doc} anulado.` : `Entrega ${doc} anulada: la mercancía salió del inventario de la tienda${vuelven ? ` y ${unds(vuelven)} a la bodega.` : '. La bodega no cambió, porque esta entrega no se le había descontado.'}`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

// Recepción: la confirma quien recibe, la tienda en su portal. Nosotros solo la registramos (con el acta en papel) si la tienda no tiene usuario para entrar.
const tiendaConfirma = async (q, id) => (await q(`select c.nombre, c.usuario_id from consignatarios c
  where c.id = $1 and c.activo and exists (select 1 from miembros m where m.user_id = c.usuario_id and m.activo)`, [id]))[0];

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
    const t = await tiendaConfirma(q, e.consignatario_id);
    exigir(!t, `La recepción la confirma ${t?.nombre} desde su usuario, en Mi consignación.`);
    doc = await recibir(q, e, ctx, fd);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Recepción de ${doc} registrada.` };
});

// Si la confirmamos nosotros en lugar de la tienda, vuelve a quedar por confirmar. El inventario no cambia: se movió al autorizar.
export const devolverAPorConfirmar = accion('consignacion', async (ctx, fd) => {
  let msg;
  await transaccion(async q => {
    const e = await registro(q, ctx, 'consig_entregas', texto(fd.get('id')), 'consignacion', 'Entrega');
    exigir(e.estado === 'recibida', 'Esa entrega no está recibida.');
    const t = await tiendaConfirma(q, e.consignatario_id);
    exigir(t, 'La tienda no tiene un usuario activo para confirmarla.');
    exigir(e.recibido_por !== t.usuario_id, 'Esa recepción la confirmó la tienda: no se puede quitar.');
    await q(`update consig_entregas set estado = 'autorizada', recibido_por = null, recibido_en = null, recepcion_nota = null where id = $1`, [e.id]);
    msg = `${numeroDoc('ENT', e.numero)} quedó por confirmar. Ahora la confirma ${t.nombre} desde su usuario.`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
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

// ═════════ Etapa 2: ventas (RV), devoluciones (DEV) y conciliaciones (AJ) ═════════

const ESTADOS_FISICOS = ['bueno', 'averiado', 'incompleto'];

// Bloquea las líneas de entrega del consignatario y devuelve lo libre de cada una (kardex − comprometido) con sus seriales libres
async function libresTx(q, consignatarioId, ids) {
  await q(`select l.id from consig_entrega_lineas l join consig_entregas e on e.id = l.entrega_id where e.consignatario_id = $1 and l.id = any($2) for update of l`, [consignatarioId, ids]);
  const filas = await q(`select v.*, v.disponible - v.venta_pendiente - v.devolucion_pendiente libre, e.numero, p.codigo, p.descripcion, p.maneja_serial,
      (select coalesce(array_agg(s), '{}') from unnest(v.seriales) s where s not in (select serial from v_consig_seriales_usados u where u.linea_id = v.linea_id)) seriales_libres
    from v_consig_lineas v join consig_entregas e on e.id = v.entrega_id join productos p on p.id = v.producto_id
    where v.consignatario_id = $1 and v.linea_id = any($2)`, [consignatarioId, ids]);
  return Object.fromEntries(filas.map(f => [f.linea_id, f]));
}

// Lee las líneas marcadas en un formulario de venta o devolución y las valida contra lo libre
async function leerSalidas(q, fd, consignatarioId, modo) {
  const ids = [...new Set(fd.getAll('linea').map(String).filter(uuid))];
  const libres = await libresTx(q, consignatarioId, ids);
  const out = [];
  for (const id of ids) {
    const l = libres[id];
    exigir(l, 'Alguna línea ya no está en la tienda. Recarga la página.');
    const nom = `${l.codigo} (${numeroDoc('ENT', l.numero)})`;
    const seriales = l.maneja_serial ? [...new Set(fd.getAll(`s_${id}`).map(String))] : null;
    const cantidad = l.maneja_serial ? seriales.length : Math.floor(Number(texto(fd.get(`c_${id}`)) ?? 0));
    if (!cantidad) continue;
    exigir(Number.isInteger(cantidad) && cantidad > 0, `${nom}: la cantidad debe ser un número entero.`);
    exigir(cantidad <= l.libre, `${nom}: ${l.libre === 0 ? 'no queda ninguna libre' : l.libre === 1 ? 'solo queda 1 libre' : `solo quedan ${l.libre} libres`} en la tienda.`);
    if (seriales) exigir(seriales.every(x => l.seriales_libres.includes(x)), `${nom}: algún serial ya no está en la tienda.`);
    const item = { linea: l, cantidad, seriales };
    if (modo === 'venta') {
      item.precio = monto(fd.get(`p_${id}`));
      item.descuento = monto(fd.get(`d_${id}`)) ?? 0;
      item.impuesto = monto(fd.get(`i_${id}`)) ?? 0;
      exigir(item.precio > 0, `${nom}: escribe el precio de venta por unidad.`);
      exigir(item.descuento >= 0 && item.impuesto >= 0, `${nom}: descuento e impuesto no pueden ser negativos.`);
      exigir(item.descuento <= cantidad * item.precio, `${nom}: el descuento no puede ser mayor que la venta.`);
    } else {
      item.estado = String(fd.get(`e_${id}`) ?? 'bueno');
      exigir(ESTADOS_FISICOS.includes(item.estado), `${nom}: elige el estado físico.`);
      item.nota = corto(fd.get(`n_${id}`), 200);
    }
    out.push(item);
  }
  exigir(out.length, modo === 'venta' ? 'Escribe la cantidad vendida en al menos un producto.' : 'Escribe la cantidad a devolver en al menos un producto.');
  return out;
}

const siguiente = async (q, empresa, tipo) => (await q(`select siguiente_numero($1, $2) n`, [empresa, TIPOS_DOC[tipo].secuencia]))[0].n;
const kardex = (q, d, l, tipo, cantidad, documento, ctx, nota = null, fecha = d.fecha) =>
  q(`insert into consig_kardex (empresa_id, consignatario_id, producto_id, linea_id, fecha, tipo, cantidad, documento, doc_id, nota, usuario_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [d.empresa_id, d.consignatario_id, l.producto_id, l.linea_id, fecha, tipo, cantidad, documento, d.id, nota, ctx.usuario.id]);

// La tienda del usuario (portal)
async function miTienda(q, ctx) {
  const [c] = await q('select * from consignatarios where usuario_id = $1 and activo', [ctx.usuario.id]);
  exigir(c, 'Tu usuario no está ligado a ninguna tienda en consignación.');
  return c;
}

// La tienda donde trabaja el usuario (empleado de la tienda)
async function tiendaEmpleado(q, ctx) {
  const [c] = await q('select c.* from consig_empleados x join consignatarios c on c.id = x.consignatario_id where x.usuario_id = $1 and x.activo and c.activo', [ctx.usuario.id]);
  exigir(c, 'Tu usuario no está ligado a ninguna tienda.');
  return c;
}

// ───────── Ventas ─────────

async function crearVenta(q, ctx, c, fd, origen) {
  const items = await leerSalidas(q, fd, c.id, 'venta');
  const n = await siguiente(q, c.empresa_id, 'rv');
  const [v] = await q(`insert into consig_ventas (empresa_id, numero, consignatario_id, fecha, origen, observaciones, reportado_por) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
    [c.empresa_id, n, c.id, fechaDoc(fd.get('fecha')), origen, corto(fd.get('observaciones'), 500), ctx.usuario.id]);
  for (const it of items)
    await q(`insert into consig_venta_lineas (venta_id, linea_id, producto_id, cantidad, precio_venta, descuento, impuesto, precio_pactado, seriales) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [v.id, it.linea.linea_id, it.linea.producto_id, it.cantidad, it.precio, it.descuento, it.impuesto, it.linea.precio_pactado, it.seriales]);
  return { v, und: items.reduce((s, i) => s + i.cantidad, 0) };
}

async function aprobar(q, ctx, v) {
  const lineas = await q('select vl.*, vl.linea_id from consig_venta_lineas vl where vl.venta_id = $1', [v.id]);
  const doc = numeroDoc('RV', v.numero);
  for (const l of lineas) await kardex(q, v, l, 'venta', -l.cantidad, doc, ctx);
  await q(`update consig_ventas set estado = 'aprobado', revisado_por = $2, revisado_en = now() where id = $1`, [v.id, ctx.usuario.id]);
  return doc;
}

export const tiendaReportarVenta = accion(null, async (ctx, fd) => {
  let r;
  await transaccion(async q => { const c = await miTienda(q, ctx); r = await crearVenta(q, ctx, c, fd, 'tienda'); }, ctx.usuario.id);
  redirect(`/consignacion/doc/rv/${r.v.id}?nuevo=1`);
});

export const empleadoReportarVenta = accion(null, async (ctx, fd) => {
  let r;
  await transaccion(async q => { const c = await tiendaEmpleado(q, ctx); r = await crearVenta(q, ctx, c, fd, 'tienda'); }, ctx.usuario.id);
  redirect(`/consignacion/doc/rv/${r.v.id}?nuevo=1`);
});

export const registrarVenta = accion('consignacion', async (ctx, fd) => {
  let r, doc;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario_id')), 'consignacion', 'Consignatario');
    r = await crearVenta(q, ctx, c, fd, 'empresa');
    if (fd.get('aprobar') === 'on') {
      exigir(ctx.empresasCon('consignacion_autorizar').includes(c.empresa_id), 'No tienes permiso para aprobar ventas.');
      doc = await aprobar(q, ctx, r.v);
    }
  }, ctx.usuario.id);
  redirect(`/consignacion/doc/rv/${r.v.id}?nuevo=1`);
});

export const aprobarVenta = accion('consignacion_autorizar', async (ctx, fd) => {
  let doc;
  await transaccion(async q => {
    const v = await registro(q, ctx, 'consig_ventas', texto(fd.get('id')), 'consignacion_autorizar', 'Reporte');
    exigir(v.estado === 'reportado', 'Ese reporte ya se revisó.');
    doc = await aprobar(q, ctx, v);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Reporte ${doc} aprobado: las unidades salieron del inventario de la tienda y quedan por liquidar.` };
});

export const rechazarVenta = accion('consignacion_autorizar', async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe por qué se rechaza.');
  await transaccion(async q => {
    const v = await registro(q, ctx, 'consig_ventas', texto(fd.get('id')), 'consignacion_autorizar', 'Reporte');
    exigir(v.estado === 'reportado', 'Ese reporte ya se revisó.');
    await q(`update consig_ventas set estado = 'rechazado', revisado_por = $2, revisado_en = now(), motivo_rechazo = $3 where id = $1`, [v.id, ctx.usuario.id, motivo]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Reporte rechazado: las unidades vuelven a quedar libres en la tienda.' };
});

// Anular una venta aprobada (reversión en el kardex), siempre que no esté liquidada
export const anularVenta = accion('consignacion_autorizar', async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe el motivo de la anulación.');
  let doc;
  await transaccion(async q => {
    const v = await registro(q, ctx, 'consig_ventas', texto(fd.get('id')), 'consignacion_autorizar', 'Reporte');
    exigir(v.estado === 'aprobado', v.estado === 'reportado' ? 'Un reporte sin aprobar se rechaza, no se anula.' : 'Ese reporte no está aprobado.');
    const lineas = await q('select * from consig_venta_lineas where venta_id = $1', [v.id]);
    exigir(lineas.every(l => !l.liquidacion_id), 'Esta venta ya está liquidada: no se puede anular.');
    doc = numeroDoc('RV', v.numero);
    for (const l of lineas) await kardex(q, v, l, 'reversion', l.cantidad, doc, ctx, `Anulación: ${motivo}`, hoy());
    await q(`update consig_ventas set estado = 'anulado', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [v.id, ctx.usuario.id, motivo]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Venta ${doc} anulada: las unidades volvieron al inventario de la tienda.` };
});

// La tienda retira un reporte que todavía no se ha revisado
export const tiendaRetirarVenta = accion(null, async (ctx, fd) => {
  await transaccion(async q => {
    const c = await miTienda(q, ctx);
    const [v] = await q(`select * from consig_ventas where id = $1 and consignatario_id = $2 for update`, [texto(fd.get('id')), c.id]);
    exigir(v && v.estado === 'reportado', 'Ese reporte ya se revisó: no se puede retirar.');
    await q(`update consig_ventas set estado = 'anulado', anulado_por = $2, anulado_en = now(), motivo_anulacion = 'Retirado por la tienda' where id = $1`, [v.id, ctx.usuario.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Reporte retirado.' };
});

// El empleado retira un reporte suyo que todavía no se ha revisado
export const empleadoRetirarVenta = accion(null, async (ctx, fd) => {
  await transaccion(async q => {
    const c = await tiendaEmpleado(q, ctx);
    exigir(uuid(fd.get('id')), 'Reporte no válido.');
    const [v] = await q(`select * from consig_ventas where id = $1 and consignatario_id = $2 and reportado_por = $3 for update`, [fd.get('id'), c.id, ctx.usuario.id]);
    exigir(v && v.estado === 'reportado', 'Ese reporte ya se revisó: no se puede retirar.');
    await q(`update consig_ventas set estado = 'anulado', anulado_por = $2, anulado_en = now(), motivo_anulacion = 'Retirado por quien lo reportó' where id = $1`, [v.id, ctx.usuario.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Reporte retirado.' };
});

// ───────── Devoluciones ─────────

async function crearDevolucion(q, ctx, c, fd, origen) {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe el motivo de la devolución.');
  const items = await leerSalidas(q, fd, c.id, 'devolucion');
  const n = await siguiente(q, c.empresa_id, 'dev');
  const [d] = await q(`insert into consig_devoluciones (empresa_id, numero, consignatario_id, fecha, motivo, origen, observaciones, registrado_por) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
    [c.empresa_id, n, c.id, fechaDoc(fd.get('fecha')), motivo, origen, corto(fd.get('observaciones'), 500), ctx.usuario.id]);
  for (const it of items)
    await q(`insert into consig_devolucion_lineas (devolucion_id, linea_id, producto_id, cantidad, estado_fisico, seriales, nota) values ($1,$2,$3,$4,$5,$6,$7)`,
      [d.id, it.linea.linea_id, it.linea.producto_id, it.cantidad, it.estado, it.seriales, it.nota]);
  await guardarComprobante(q, { empresaId: c.empresa_id, destino: 'consig_devolucion', registroId: d.id, archivo: fd.get('archivo') });
  return { d, und: items.reduce((s, i) => s + i.cantidad, 0) };
}

async function recibirDev(q, ctx, d, nota) {
  const lineas = await q('select * from consig_devolucion_lineas where devolucion_id = $1', [d.id]);
  const doc = numeroDoc('DEV', d.numero);
  for (const l of lineas) await kardex(q, d, l, 'devolucion', -l.cantidad, doc, ctx);
  const [{ nombre: tienda }] = await q('select nombre from consignatarios where id = $1', [d.consignatario_id]);
  const b = await volverDeTienda(q, { devolucion: d, documento: doc, tienda, usuario: ctx.usuario.id });
  await q(`update consig_devoluciones set estado = 'recibida', recibido_por = $2, recibido_en = now(), recepcion_nota = $3 where id = $1`, [d.id, ctx.usuario.id, nota]);
  return { doc, bodega: `${b.und ? ` ${b.und === 1 ? '1 unidad volvió' : `${b.und} unidades volvieron`} a la bodega.` : ''}${b.malas ? ` ${b.malas === 1 ? '1 unidad averiada o incompleta no se sumó' : `${b.malas} unidades averiadas o incompletas no se sumaron`} a la bodega.` : ''}${avisoSinContar(b.sinContar)}` };
}

export const tiendaRegistrarDevolucion = accion(null, async (ctx, fd) => {
  let r;
  await transaccion(async q => { const c = await miTienda(q, ctx); r = await crearDevolucion(q, ctx, c, fd, 'tienda'); }, ctx.usuario.id);
  redirect(`/consignacion/doc/dev/${r.d.id}?nuevo=1`);
});

export const empleadoRegistrarDevolucion = accion(null, async (ctx, fd) => {
  let r;
  await transaccion(async q => { const c = await tiendaEmpleado(q, ctx); r = await crearDevolucion(q, ctx, c, fd, 'tienda'); }, ctx.usuario.id);
  redirect(`/consignacion/doc/dev/${r.d.id}?nuevo=1`);
});

export const registrarDevolucion = accion('consignacion', async (ctx, fd) => {
  let r;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario_id')), 'consignacion', 'Consignatario');
    r = await crearDevolucion(q, ctx, c, fd, 'empresa');
    if (fd.get('recibida') === 'on') await recibirDev(q, ctx, r.d, null);
  }, ctx.usuario.id);
  redirect(`/consignacion/doc/dev/${r.d.id}?nuevo=1`);
});

export const recibirDevolucion = accion('consignacion', async (ctx, fd) => {
  let r;
  await transaccion(async q => {
    const d = await registro(q, ctx, 'consig_devoluciones', texto(fd.get('id')), 'consignacion', 'Devolución');
    exigir(d.estado === 'registrada', 'Esa devolución ya no está pendiente.');
    r = await recibirDev(q, ctx, d, corto(fd.get('recepcion_nota'), 300));
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Devolución ${r.doc} recibida: la mercancía salió del inventario de la tienda.${r.bodega}` };
});

export const anularDevolucion = accion(null, async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe el motivo de la anulación.');
  let doc;
  await transaccion(async q => {
    exigir(uuid(fd.get('id')), 'Devolución no válida.');
    // suya: la registró él y sigue siendo empleado de esa tienda
    const [d] = await q(`select d.*, c.usuario_id tienda, d.registrado_por = $2 and exists (select 1 from consig_empleados x
        where x.consignatario_id = c.id and x.usuario_id = $2 and x.activo and c.activo) suya
      from consig_devoluciones d join consignatarios c on c.id = d.consignatario_id where d.id = $1 for update of d`, [fd.get('id'), ctx.usuario.id]);
    exigir(d && d.estado !== 'anulada', 'Devolución no encontrada o ya anulada.');
    const opera = ctx.empresasCon('consignacion').includes(d.empresa_id), autoriza = ctx.empresasCon('consignacion_autorizar').includes(d.empresa_id);
    doc = numeroDoc('DEV', d.numero);
    if (d.estado === 'registrada') exigir(opera || autoriza || d.tienda === ctx.usuario.id || d.suya, 'No tienes permiso para anular esta devolución.');
    else {
      exigir(autoriza, 'Una devolución ya recibida solo la anula quien autoriza consignación.');
      const lineas = await q('select * from consig_devolucion_lineas where devolucion_id = $1', [d.id]);
      for (const l of lineas) await kardex(q, d, l, 'reversion', l.cantidad, doc, ctx, `Anulación: ${motivo}`, hoy());
      await anularMovimientos(q, { origenId: d.id, nota: `Anulación: ${motivo}`, usuario: ctx.usuario.id });
    }
    await q(`update consig_devoluciones set estado = 'anulada', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [d.id, ctx.usuario.id, motivo]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Devolución ${doc} anulada.` };
});

// ───────── Conciliaciones: conteo físico contra lo que dice el sistema ─────────

export const crearConciliacion = accion('consignacion', async (ctx, fd) => {
  let id;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario_id')), 'consignacion', 'Consignatario');
    const ids = [...new Set(fd.getAll('linea').map(String).filter(uuid))];
    exigir(ids.length, 'No hay mercancía para contar en esta tienda.');
    const libres = await libresTx(q, c.id, ids);
    const lineas = [];
    for (const lid of ids) {
      const l = libres[lid];
      exigir(l, 'Alguna línea cambió mientras contabas. Recarga la página.');
      const nom = `${l.codigo} (${numeroDoc('ENT', l.numero)})`;
      const esperado = Number(fd.get(`x_${lid}`));
      exigir(esperado === l.libre, `${nom}: el inventario cambió mientras contabas. Recarga la página y cuenta de nuevo.`);
      let fisico, seriales = null;
      if (l.maneja_serial) {
        seriales = [...new Set(fd.getAll(`s_${lid}`).map(String))];   // marcados como faltantes
        exigir(seriales.every(x => l.seriales_libres.includes(x)), `${nom}: algún serial ya no está en la tienda.`);
        fisico = l.libre - seriales.length;
        if (!seriales.length) seriales = null;
      } else {
        fisico = Math.floor(Number(texto(fd.get(`f_${lid}`)) ?? NaN));
        exigir(Number.isInteger(fisico) && fisico >= 0, `${nom}: escribe cuántas unidades contaste.`);
        exigir(fisico - l.libre <= l.entregado - l.disponible, `${nom}: contaste más de lo que se entregó.`);
      }
      const tratamiento = fisico < l.libre && fd.get(`t_${lid}`) === 'cobro' ? 'cobro' : 'ajuste';
      lineas.push([lid, l.producto_id, l.libre, fisico, tratamiento, seriales, corto(fd.get(`n_${lid}`), 200)]);
    }
    const n = await siguiente(q, c.empresa_id, 'aj');
    const [a] = await q(`insert into consig_conciliaciones (empresa_id, numero, consignatario_id, fecha, contado_por, observaciones, creado_por) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [c.empresa_id, n, c.id, fechaDoc(fd.get('fecha')), corto(fd.get('contado_por'), 120), corto(fd.get('observaciones'), 500), ctx.usuario.id]);
    for (const l of lineas)
      await q(`insert into consig_conciliacion_lineas (conciliacion_id, linea_id, producto_id, esperado, fisico, tratamiento, seriales, nota) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [a.id, ...l]);
    id = a.id;
  }, ctx.usuario.id);
  redirect(`/consignacion/doc/aj/${id}?nuevo=1`);
});

// Autorizar: faltantes que asumimos → ajuste en el kardex; faltantes que se cobran → reporte de venta aprobado
// a precio pactado; sobrantes → ajuste positivo. Si el inventario cambió desde el conteo, hay que contar de nuevo.
export const autorizarConciliacion = accion('consignacion_autorizar', async (ctx, fd) => {
  let msg;
  await transaccion(async q => {
    const a = await registro(q, ctx, 'consig_conciliaciones', texto(fd.get('id')), 'consignacion_autorizar', 'Conciliación');
    exigir(a.estado === 'abierta', 'Esa conciliación ya no está abierta.');
    const lineas = await q('select * from consig_conciliacion_lineas where conciliacion_id = $1', [a.id]);
    const libres = await libresTx(q, a.consignatario_id, lineas.map(l => l.linea_id));
    for (const l of lineas) exigir(libres[l.linea_id]?.libre === l.esperado, 'El inventario de la tienda cambió desde el conteo: anula esta conciliación y haz un conteo nuevo.');
    const doc = numeroDoc('AJ', a.numero);
    const cobro = lineas.filter(l => l.diferencia < 0 && l.tratamiento === 'cobro');
    for (const l of lineas.filter(x => x.diferencia !== 0 && !(x.diferencia < 0 && x.tratamiento === 'cobro')))
      await kardex(q, a, l, 'ajuste', l.diferencia, doc, ctx, l.diferencia < 0 ? `Faltante asumido${l.nota ? `: ${l.nota}` : ''}` : `Sobrante${l.nota ? `: ${l.nota}` : ''}`);
    let venta = null;
    if (cobro.length) {
      const n = await siguiente(q, a.empresa_id, 'rv');
      [venta] = await q(`insert into consig_ventas (empresa_id, numero, consignatario_id, fecha, origen, observaciones, reportado_por) values ($1,$2,$3,$4,'conciliacion',$5,$6) returning *`,
        [a.empresa_id, n, a.consignatario_id, a.fecha, `Faltantes de la conciliación ${doc}, cobrados a precio pactado`, ctx.usuario.id]);
      for (const l of cobro) {
        const li = libres[l.linea_id];
        await q(`insert into consig_venta_lineas (venta_id, linea_id, producto_id, cantidad, precio_venta, precio_pactado, seriales) values ($1,$2,$3,$4,$5,$5,$6)`,
          [venta.id, l.linea_id, l.producto_id, -l.diferencia, li.precio_pactado, l.seriales]);
      }
      await aprobar(q, ctx, venta);
    }
    await q(`update consig_conciliaciones set estado = 'autorizada', autorizado_por = $2, autorizado_en = now(), venta_id = $3 where id = $1`, [a.id, ctx.usuario.id, venta?.id ?? null]);
    const dif = lineas.filter(l => l.diferencia !== 0).length;
    msg = dif ? `Conciliación ${doc} autorizada: ${dif} ${dif === 1 ? 'diferencia ajustada' : 'diferencias ajustadas'}${venta ? ` y el reporte ${numeroDoc('RV', venta.numero)} por los faltantes que se cobran` : ''}.`
      : `Conciliación ${doc} autorizada: el conteo cuadró, sin diferencias.`;
  }, ctx.usuario.id);
  return { ok: true, mensaje: msg };
});

export const anularConciliacion = accion('consignacion', async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe el motivo de la anulación.');
  let doc;
  await transaccion(async q => {
    const a = await registro(q, ctx, 'consig_conciliaciones', texto(fd.get('id')), 'consignacion', 'Conciliación');
    exigir(a.estado !== 'anulada', 'Esa conciliación ya está anulada.');
    doc = numeroDoc('AJ', a.numero);
    if (a.estado === 'autorizada') {
      exigir(ctx.empresasCon('consignacion_autorizar').includes(a.empresa_id), 'Una conciliación autorizada solo la anula quien autoriza consignación.');
      const movs = await q(`select * from consig_kardex where doc_id = $1 and tipo = 'ajuste'`, [a.id]);
      for (const m of movs) await kardex(q, a, m, 'reversion', -m.cantidad, doc, ctx, `Anulación: ${motivo}`, hoy());
      if (a.venta_id) {
        const v = (await q('select * from consig_ventas where id = $1 for update', [a.venta_id]))[0];
        const vl = await q('select * from consig_venta_lineas where venta_id = $1', [v.id]);
        exigir(vl.every(l => !l.liquidacion_id), 'Los faltantes cobrados ya están liquidados: no se puede anular.');
        if (v.estado === 'aprobado') {
          for (const l of vl) await kardex(q, v, l, 'reversion', l.cantidad, numeroDoc('RV', v.numero), ctx, `Anulación de ${doc}`, hoy());
          await q(`update consig_ventas set estado = 'anulado', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [v.id, ctx.usuario.id, `Anulación de ${doc}: ${motivo}`]);
        }
      }
    }
    await q(`update consig_conciliaciones set estado = 'anulada', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [a.id, ctx.usuario.id, motivo]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Conciliación ${doc} anulada.` };
});

// ═════════ Etapa 3: liquidaciones (LIQ) y recaudos (RC) ═════════

const MEDIOS = ['transferencia', 'consignacion', 'efectivo', 'otro'];
const sigDoc = async (q, empresa, tipo) => (await q(`select siguiente_numero($1, $2) n`, [empresa, `consig_${tipo}`]))[0].n;

// Aplica la plata verificada que no se ha usado a las liquidaciones con saldo, de la más antigua a la más nueva
async function aplicarSaldos(q, consignatarioId) {
  await q('select id from consignatarios where id = $1 for update', [consignatarioId]);
  const recaudos = await q(`select id, sin_aplicar from v_consig_recaudos where consignatario_id = $1 and estado = 'verificado' and sin_aplicar > 0 order by fecha, numero`, [consignatarioId]);
  const liqs = await q(`select id, saldo from v_consig_liquidaciones where consignatario_id = $1 and estado = 'emitida' and saldo > 0 order by vence, numero`, [consignatarioId]);
  let i = 0;
  for (const r of recaudos) {
    let queda = Number(r.sin_aplicar);
    while (queda > 0 && i < liqs.length) {
      const m = Math.min(queda, Number(liqs[i].saldo));
      await q(`insert into consig_aplicaciones (recaudo_id, liquidacion_id, monto) values ($1,$2,$3)
               on conflict (recaudo_id, liquidacion_id) do update set monto = consig_aplicaciones.monto + excluded.monto`, [r.id, liqs[i].id, m]);
      queda -= m; liqs[i].saldo -= m;
      if (liqs[i].saldo <= 0) i++;
    }
  }
}

// ───────── Liquidaciones ─────────

export const crearLiquidacion = accion('consignacion', async (ctx, fd) => {
  let id;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario_id')), 'consignacion', 'Consignatario');
    const corte = fd.get('corte');
    exigir(fechaValida(corte) && corte <= hoy(), 'La fecha de corte no es válida.');
    const lineas = await ventasPorLiquidar(c.id, corte, q);
    exigir(lineas.length, 'No hay ventas aprobadas por liquidar hasta esa fecha.');
    const vistas = fd.getAll('linea').map(String).sort().join();
    exigir(vistas === lineas.map(l => l.id).sort().join(), 'Las ventas por liquidar cambiaron mientras revisabas. Recarga la página.');
    exigir(c.modelo !== 'comision' || c.comision_pct != null, 'Este consignatario es por comisión pero no tiene porcentaje.');
    const t = calcularLiquidacion(lineas, c);
    exigir(t.total > 0, 'El total de la liquidación debe ser mayor que cero.');
    const fecha = fechaDoc(fd.get('fecha'));
    const n = await sigDoc(q, c.empresa_id, 'LIQ');
    const [l] = await q(`insert into consig_liquidaciones (empresa_id, numero, consignatario_id, fecha, corte, vence, modelo, comision_pct, iva_pct, retencion_pct,
        unidades, venta_bruta, valor_pactado, comision, subtotal, iva, retencion, total, observaciones, creado_por)
      values ($1,$2,$3,$4,$5,($4::date + $6::int),$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) returning id`,
      [c.empresa_id, n, c.id, fecha, corte, c.plazo_dias ?? 0, c.modelo, c.modelo === 'comision' ? c.comision_pct : null, c.iva_pct, c.retencion_pct,
       t.unidades, t.venta_bruta, t.valor_pactado, t.comision, t.subtotal, t.iva, t.retencion, t.total, corto(fd.get('observaciones'), 500), ctx.usuario.id]);
    await q('update consig_venta_lineas set liquidacion_id = $1 where id = any($2)', [l.id, lineas.map(x => x.id)]);
    await aplicarSaldos(q, c.id);
    id = l.id;
  }, ctx.usuario.id);
  redirect(`/consignacion/doc/liq/${id}?nuevo=1`);
});

export const anularLiquidacion = accion('consignacion_autorizar', async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe el motivo de la anulación.');
  let doc;
  await transaccion(async q => {
    const l = await registro(q, ctx, 'consig_liquidaciones', texto(fd.get('id')), 'consignacion_autorizar', 'Liquidación');
    exigir(l.estado === 'emitida', 'Esa liquidación ya está anulada.');
    doc = numeroDoc('LIQ', l.numero);
    await q('delete from consig_aplicaciones where liquidacion_id = $1', [l.id]);
    await q('update consig_venta_lineas set liquidacion_id = null where liquidacion_id = $1', [l.id]);
    await q(`update consig_liquidaciones set estado = 'anulada', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [l.id, ctx.usuario.id, motivo]);
    await aplicarSaldos(q, l.consignatario_id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Liquidación ${doc} anulada: sus ventas vuelven a quedar por liquidar y lo pagado queda como saldo a favor.` };
});

// ───────── Recaudos ─────────

// Ingreso en el Libro diario de la empresa dueña de la mercancía
async function ingresoLibro(q, ctx, r, c, cuenta) {
  exigir(ctx.empresasCon('libro').includes(r.empresa_id), 'Necesitas permiso del Libro diario para registrar la entrada de la plata.');
  exigir(uuid(cuenta), 'Elige la cuenta a la que entró la plata.');
  const [cu] = await q('select id from cuentas where id = $1 and empresa_id = $2 and activa', [cuenta, r.empresa_id]);
  exigir(cu, 'Esa cuenta no es de la empresa dueña de la mercancía.');
  const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, tercero_id, creado_por) values ($1,$2,'ingreso',$3,$4,$5,$6,$7) returning id`,
    [r.empresa_id, r.fecha, cuenta, r.monto, `Recaudo ${numeroDoc('RC', r.numero)} · consignación ${c.nombre}`, c.tercero_id, ctx.usuario.id]);
  return m.id;
}

async function verificar(q, ctx, r, fd) {
  const [c] = await q('select * from consignatarios where id = $1', [r.consignatario_id]);
  const destino = String(fd.get('destino') ?? '');
  const mov = destino.startsWith('cuenta:') ? await ingresoLibro(q, ctx, r, c, destino.slice(7)) : null;
  await q(`update consig_recaudos set estado = 'verificado', verificado_por = $2, verificado_en = now(), movimiento_id = $3 where id = $1`, [r.id, ctx.usuario.id, mov]);
  await aplicarSaldos(q, r.consignatario_id);
  return mov;
}

async function crearRecaudo(q, ctx, c, fd, origen) {
  const valor = monto(fd.get('monto'));
  exigir(valor > 0, 'Escribe cuánto pagó.');
  const medio = String(fd.get('medio') ?? '');
  exigir(MEDIOS.includes(medio), 'Elige cómo pagó.');
  const n = await sigDoc(q, c.empresa_id, 'RC');
  const [r] = await q(`insert into consig_recaudos (empresa_id, numero, consignatario_id, fecha, monto, medio, referencia, origen, nota, reportado_por)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [c.empresa_id, n, c.id, fechaDoc(fd.get('fecha')), valor, medio, corto(fd.get('referencia'), 80), origen, corto(fd.get('nota'), 300), ctx.usuario.id]);
  await guardarComprobante(q, { empresaId: c.empresa_id, destino: 'consig_recaudo', registroId: r.id, archivo: fd.get('archivo') });
  return r;
}

export const tiendaReportarPago = accion(null, async (ctx, fd) => {
  let r;
  await transaccion(async q => {
    const c = await miTienda(q, ctx);
    if (medioSinSoporte(fd)) exigir(false, 'Adjunta el comprobante de la transferencia o consignación.');
    r = await crearRecaudo(q, ctx, c, fd, 'tienda');
  }, ctx.usuario.id);
  redirect(`/consignacion/doc/rc/${r.id}?nuevo=1`);
});
const medioSinSoporte = fd => ['transferencia', 'consignacion'].includes(String(fd.get('medio'))) && !(fd.get('archivo')?.size > 0);

export const registrarRecaudo = accion('consignacion', async (ctx, fd) => {
  let r;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario_id')), 'consignacion', 'Consignatario');
    r = await crearRecaudo(q, ctx, c, fd, 'empresa');
    if (fd.get('verificar') === 'on') {
      exigir(ctx.empresasCon('consignacion_autorizar').includes(c.empresa_id), 'No tienes permiso para verificar pagos.');
      await verificar(q, ctx, r, fd);
    }
  }, ctx.usuario.id);
  redirect(`/consignacion/doc/rc/${r.id}?nuevo=1`);
});

export const verificarRecaudo = accion('consignacion_autorizar', async (ctx, fd) => {
  let doc, mov;
  await transaccion(async q => {
    const r = await registro(q, ctx, 'consig_recaudos', texto(fd.get('id')), 'consignacion_autorizar', 'Pago');
    exigir(r.estado === 'reportado', 'Ese pago ya se revisó.');
    doc = numeroDoc('RC', r.numero);
    mov = await verificar(q, ctx, r, fd);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Pago ${doc} verificado y aplicado a lo que debe la tienda.${mov ? ' La entrada quedó en el Libro diario.' : ''}` };
});

export const rechazarRecaudo = accion('consignacion_autorizar', async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe por qué se rechaza.');
  await transaccion(async q => {
    const r = await registro(q, ctx, 'consig_recaudos', texto(fd.get('id')), 'consignacion_autorizar', 'Pago');
    exigir(r.estado === 'reportado', 'Ese pago ya se revisó.');
    await q(`update consig_recaudos set estado = 'rechazado', verificado_por = $2, verificado_en = now(), motivo_rechazo = $3 where id = $1`, [r.id, ctx.usuario.id, motivo]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pago rechazado: la tienda ve el motivo.' };
});

// Reportado: lo anula la tienda o quien opera. Verificado: solo quien autoriza; se quita su entrada del Libro diario.
export const anularRecaudo = accion(null, async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300) ?? (fd.get('retirar') ? 'Retirado por la tienda' : null);
  exigir(motivo, 'Escribe el motivo de la anulación.');
  let doc;
  await transaccion(async q => {
    exigir(uuid(fd.get('id')), 'Pago no válido.');
    const [r] = await q('select r.*, c.usuario_id tienda from consig_recaudos r join consignatarios c on c.id = r.consignatario_id where r.id = $1 for update of r', [fd.get('id')]);
    exigir(r && ['reportado', 'verificado'].includes(r.estado), 'Pago no encontrado o ya cerrado.');
    doc = numeroDoc('RC', r.numero);
    const autoriza = ctx.empresasCon('consignacion_autorizar').includes(r.empresa_id);
    if (r.estado === 'reportado') exigir(autoriza || ctx.empresasCon('consignacion').includes(r.empresa_id) || r.tienda === ctx.usuario.id, 'No tienes permiso para anular este pago.');
    else {
      exigir(autoriza, 'Un pago verificado solo lo anula quien autoriza consignación.');
      await q('delete from consig_aplicaciones where recaudo_id = $1', [r.id]);
      if (r.movimiento_id) await q('delete from movimientos where id = $1', [r.movimiento_id]);
    }
    await q(`update consig_recaudos set estado = 'anulado', anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 where id = $1`, [r.id, ctx.usuario.id, motivo]);
    if (r.estado === 'verificado') await aplicarSaldos(q, r.consignatario_id);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Pago ${doc} anulado.` };
});

// ═════════ Etapa 5: cierre de la relación por período (CIE) ═════════
// Cerrar congela todo lo del consignatario hasta la fecha de corte (lo hace un candado en la base de datos).
// No se cierra con documentos sin revisar; con saldo por cobrar o ventas sin liquidar se puede, pero con salvedad escrita.

export const cerrarPeriodo = accion('consignacion_autorizar', async (ctx, fd) => {
  const hasta = texto(fd.get('hasta'));
  exigir(fechaValida(hasta), 'La fecha de corte no es válida.');
  exigir(hasta <= hoy(), 'No se puede cerrar un período que no ha terminado.');
  const salvedad = corto(fd.get('salvedad'), 500);
  let id;
  await transaccion(async q => {
    const c = await registro(q, ctx, 'consignatarios', texto(fd.get('consignatario')), 'consignacion_autorizar', 'Consignatario');
    const r = await revisarCierre(c, hasta);
    exigir(!r.ultimo || hasta > String(r.ultimo.hasta).slice(0, 10), 'Ya hay un cierre hasta esa fecha o una posterior.');
    const n = r.pendientes.length;
    exigir(!n, `Hay ${n} documento${n === 1 ? '' : 's'} sin revisar en el período: apruébalo${n === 1 ? '' : 's'}, recíbelo${n === 1 ? '' : 's'} o anúlalo${n === 1 ? '' : 's'} antes de cerrar.`);
    exigir(!r.pideSalvedad || salvedad, 'Quedan saldo por cobrar o ventas sin liquidar: escribe la salvedad para cerrar así.');
    const numero = await sigDoc(q, c.empresa_id, 'CIE');
    [{ id }] = await q(`insert into consig_cierres (empresa_id, numero, consignatario_id, desde, hasta, resumen, salvedad, creado_por)
      values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [c.empresa_id, numero, c.id, r.desde, hasta, JSON.stringify(r.resumen), r.pideSalvedad ? salvedad : null, ctx.usuario.id]);
  }, ctx.usuario.id);
  redirect(`/consignacion/doc/cie/${id}?nuevo=1`);
});

export const reabrirCierre = accion('consignacion_autorizar', async (ctx, fd) => {
  const motivo = corto(fd.get('motivo'), 300);
  exigir(motivo, 'Escribe el motivo para reabrir el período.');
  let doc;
  await transaccion(async q => {
    const k = await registro(q, ctx, 'consig_cierres', texto(fd.get('id')), 'consignacion_autorizar', 'Cierre');
    exigir(k.estado === 'cerrado', 'Ese cierre ya está reabierto.');
    const [despues] = await q(`select 1 from consig_cierres where consignatario_id = $1 and estado = 'cerrado' and hasta > $2`, [k.consignatario_id, k.hasta]);
    exigir(!despues, 'Hay un cierre posterior: reabre primero el más reciente.');
    await q(`update consig_cierres set estado = 'reabierto', reabierto_por = $2, reabierto_en = now(), motivo_reapertura = $3 where id = $1`, [k.id, ctx.usuario.id, motivo]);
    doc = numeroDoc('CIE', k.numero);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Cierre ${doc} reabierto: los documentos de ese período se pueden corregir otra vez.` };
});
