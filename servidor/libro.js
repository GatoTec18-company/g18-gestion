'use server';
import { redirect } from 'next/navigation';
import { revalidatePath, revalidateTag } from 'next/cache';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { guardarComprobante } from '@/lib/comprobantes';
import { accion, deLaEmpresa, exigir } from './comun';

// Deja el total del día de cada cuenta en el valor dado (0 = borrarlo). `antes`: lo que veía la persona al guardar.
async function ponerVentasDia(q, empresa, fecha, lineas) {
  let n = 0;
  await q('select pg_advisory_xact_lock(hashtext($1))', [`ventas-dia ${empresa} ${fecha}`]);   // dos personas a la vez no lo repiten
  for (const l of lineas) {
    const [c] = await q('select id, nombre from cuentas where id = $1 and empresa_id = $2', [l.cuenta, empresa]);
    exigir(c, 'Cuenta no válida.');
    const ex = await q(`select id, monto from movimientos where empresa_id = $1 and fecha = $2 and cuenta_id = $3
                          and tipo = 'ingreso' and clase = 'operacion' and concepto like 'Ventas del día%'`, [empresa, fecha, c.id]);
    const habia = ex.reduce((s, x) => s + Number(x.monto), 0);
    exigir(l.antes === undefined || l.antes === habia, `Alguien cambió el total de ${c.nombre} mientras lo revisabas. Vuelve a abrir el cierre.`);
    if (ex.length > 1) { // por si quedó repetido: se deja uno solo
      await q('delete from movimientos where id = any($1)', [ex.slice(1).map(x => x.id)]);
    }
    if (ex.length && l.valor > 0) {
      if (Number(ex[0].monto) !== l.valor) { await q('update movimientos set monto = $2 where id = $1', [ex[0].id, l.valor]); n++; }
    } else if (ex.length) {
      await q('delete from movimientos where id = $1', [ex[0].id]); n++;
    } else if (l.valor > 0) {
      await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto) values ($1,$2,'ingreso',$3,$4,$5)`,
        [empresa, fecha, c.id, l.valor, `Ventas del día (${c.nombre.toLowerCase()})`]); n++;
    }
  }
  return n;
}

// Ventas del día (como la fila del día en la hoja: una casilla de efectivo y una de cuentas).
// Guardar de nuevo el mismo día REEMPLAZA el valor; dejarlo en 0 lo borra. Se reparte en los bolsillos.
export const guardarVentasDia = accion('libro', async (ctx, fd) => {
  const fecha = texto(fd.get('fecha'));
  exigir(fechaValida(fecha), 'Elige el día.');
  const lineas = [
    { cuenta: texto(fd.get('cuenta_efectivo')), valor: monto(fd.get('efectivo')) ?? 0 },
    { cuenta: texto(fd.get('cuenta_banco')), valor: monto(fd.get('banco')) ?? 0 },
  ].filter(l => l.cuenta);
  exigir(lineas.every(l => l.valor >= 0), 'Los valores no pueden ser negativos.');
  const cambios = await transaccion(q => ponerVentasDia(q, ctx.empresaId, fecha, lineas), ctx.usuario.id);
  return { ok: true, mensaje: cambios ? 'Ventas del día guardadas y repartidas en los bolsillos.' : 'No había cambios.', t: Date.now() };
});

// Cierre de ventas del día: la persona compara lo que la app propone con lo que hay y confirma cuenta por cuenta.
// Una casilla vacía no cambia nada; para borrar un total se escribe 0.
export const cerrarDia = accion('libro', async (ctx, fd) => {
  const fecha = texto(fd.get('fecha'));
  exigir(fechaValida(fecha), 'Elige el día.');
  exigir(fecha <= hoy(), 'Ese día todavía no ha llegado.');
  const lineas = [];
  for (const cuenta of new Set(fd.getAll('cuenta').map(String))) {
    exigir(/^[0-9a-f-]{36}$/i.test(cuenta), 'Cuenta no válida.');
    const escrito = texto(fd.get(`valor_${cuenta}`));
    if (escrito === null) continue;
    const valor = monto(escrito);
    exigir(valor !== null && valor >= 0, 'Revisa los valores: solo números, sin signos.');
    lineas.push({ cuenta, valor, antes: Number(fd.get(`antes_${cuenta}`)) || 0 });
  }
  exigir(lineas.length, 'Escribe cuánto entró.');
  const cambios = await transaccion(q => ponerVentasDia(q, ctx.empresaId, fecha, lineas), ctx.usuario.id);
  return { ok: true, mensaje: cambios ? 'Total del día confirmado: quedó en el Libro diario y repartido en los bolsillos.' : 'El Libro diario ya tenía ese total.', t: Date.now() };
});

// La plata pasada entre cuentas y los ajustes por conteo se deshacen completos desde Caja y bancos
async function deCaja(q, id, clase) {
  exigir(clase !== 'traslado', 'Esta plata se pasó entre cuentas: se anula desde Caja y bancos.');
  exigir(clase !== 'ajuste' || !(await q('select 1 from cuadres_caja where ajuste_id = $1', [id])).length, 'Este ajuste salió de un conteo: se quita desde Caja y bancos.');
}

// Datos de un egreso/ingreso tomados del formulario, validados contra la empresa activa
async function datosMovimiento(q, ctx, fd) {
  // "saldo_inicial": plata con la que arranca la caja; entra pero no cuenta como venta
  const clase = fd.get('tipo') === 'saldo_inicial' ? 'saldo_inicial' : 'operacion';
  const tipo = fd.get('tipo') === 'ingreso' || clase === 'saldo_inicial' ? 'ingreso' : 'egreso';
  const valor = monto(fd.get('monto'));
  exigir(fechaValida(fd.get('fecha')), 'Falta la fecha.');
  exigir(texto(fd.get('cuenta_id')), 'Elige la cuenta.');
  exigir(valor > 0, 'El monto debe ser mayor que cero.');
  exigir(texto(fd.get('concepto')), 'Escribe el motivo.');
  if (tipo === 'egreso') {
    exigir(texto(fd.get('bolsillo_id')), 'Un egreso necesita bolsillo.');
    exigir(texto(fd.get('categoria_id')), 'Un egreso necesita categoría.');
  }
  const d = {
    tipo, clase, monto: valor, fecha: fd.get('fecha'), concepto: texto(fd.get('concepto')),
    cuenta_id: texto(fd.get('cuenta_id')), bolsillo_id: texto(fd.get('bolsillo_id')),
    categoria_id: tipo === 'egreso' ? texto(fd.get('categoria_id')) : null,
    tercero_id: texto(fd.get('tercero_id')),
    gasto_fijo_id: tipo === 'egreso' ? texto(fd.get('gasto_fijo_id')) : null,
    credito_id: tipo === 'egreso' ? texto(fd.get('credito_id')) : null,
    persona_id: tipo === 'egreso' ? texto(fd.get('persona_id')) : null,
  };
  // Nómina: a quién se le dio la plata y si fue adelanto o pago (el personal es del negocio, no de una empresa)
  d.nomina_tipo = d.persona_id ? (['adelanto', 'extra'].includes(fd.get('nomina_tipo')) ? fd.get('nomina_tipo') : 'pago') : null;
  if (d.persona_id) exigir((await q('select 1 from personal_horas where id = $1', [d.persona_id])).length, 'Persona no encontrada.');
  // Pago de crédito: qué parte fue interés (no baja la deuda)
  d.interes = d.credito_id && texto(fd.get('interes')) ? monto(fd.get('interes')) : null;
  if (d.interes !== null) exigir(d.interes >= 0 && d.interes <= valor, 'Los intereses no pueden ser más que el pago.');
  for (const [campo, tabla] of [['cuenta_id', 'cuentas'], ['bolsillo_id', 'bolsillos'], ['categoria_id', 'categorias_gasto'],
    ]) {
    if (d[campo]) await deLaEmpresa(q, tabla, d[campo], ctx.empresaId);
  }
  // Se le puede pagar a un proveedor de la otra empresa (la plata es del mismo negocio)
  if (d.tercero_id) {
    const [t] = await q('select empresa_id, es_proveedor from terceros where id = $1', [d.tercero_id]);
    exigir(t && (t.empresa_id === ctx.empresaId || (t.es_proveedor && ctx.usuario.empresas.some(x => x.id === t.empresa_id))), 'Proveedor no encontrado.');
  }
  // Un crédito se puede pagar desde cualquiera de las empresas de la persona (las deudas a veces las paga la otra)
  if (d.credito_id) {
    const [c] = await q('select empresa_id from creditos where id = $1', [d.credito_id]);
    exigir(c && ctx.usuario.empresas.some(x => x.id === c.empresa_id), 'Crédito no encontrado.');
  }
  // Los gastos fijos compartidos se pueden pagar desde cualquiera de las dos empresas
  if (d.gasto_fijo_id) {
    const [g] = await q('select empresa_id, compartido from gastos_fijos where id = $1', [d.gasto_fijo_id]);
    exigir(g && (g.empresa_id === ctx.empresaId || (g.compartido && ctx.usuario.empresas.some(x => x.id === g.empresa_id))), 'Gasto fijo no encontrado.');
  }
  return d;
}

export const crearMovimiento = accion('libro', async (ctx, fd) => {
  await transaccion(async q => {
    const d = await datosMovimiento(q, ctx, fd);
    const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, categoria_id, bolsillo_id,
               tercero_id, gasto_fijo_id, credito_id, clase, interes, persona_horas_id, nomina_tipo)
               values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
      [ctx.empresaId, d.fecha, d.tipo, d.cuenta_id, d.monto, d.concepto, d.categoria_id, d.bolsillo_id,
       d.tercero_id, d.gasto_fijo_id, d.credito_id, d.clase, d.interes, d.persona_id, d.nomina_tipo]);
    await guardarComprobante(q, { empresaId: ctx.empresaId, destino: 'movimiento', registroId: m.id, archivo: fd.get('comprobante') });
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${fd.get('tipo') === 'saldo_inicial' ? 'Saldo inicial' : fd.get('tipo') === 'ingreso' ? 'Ingreso' : 'Egreso'} guardado.`, t: Date.now() };
});

// Corregir un movimiento (queda el antes y el después en la auditoría). No se puede si el mes está cerrado.
export const editarMovimiento = accion('libro', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  await transaccion(async q => {
    const [m] = await q('select empresa_id, clase, venta_pago_id from movimientos where id = $1', [id]);
    exigir(m && m.empresa_id === ctx.empresaId, 'Movimiento no encontrado.');
    exigir(!m.venta_pago_id, 'Este movimiento viene de una venta: corrígelo desde la venta.');
    exigir(!(await q('select 1 from venta_devoluciones where movimiento_id = $1', [id])).length, 'Esta plata se le devolvió a un cliente: se anula desde la devolución.');
    exigir(m.clase !== 'prestamo', 'Este movimiento es de un préstamo: se corrige desde Préstamos.');
    await deCaja(q, id, m.clase);
    const d = await datosMovimiento(q, ctx, fd);
    await q(`update movimientos set fecha=$2, tipo=$3, cuenta_id=$4, monto=$5, concepto=$6, categoria_id=$7, bolsillo_id=$8,
               tercero_id=$9, gasto_fijo_id=$10, credito_id=$11, interes=$12 where id = $1`,
      [id, d.fecha, d.tipo, d.cuenta_id, d.monto, d.concepto, d.categoria_id, d.bolsillo_id, d.tercero_id, d.gasto_fijo_id, d.credito_id, d.interes]);
    if (fd.has('persona_id')) await q('update movimientos set persona_horas_id = $2, nomina_tipo = $3 where id = $1', [id, d.persona_id, d.nomina_tipo]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Corregido.' };
});

// Anular = borrar el movimiento. Queda completo en la auditoría (quién, cuándo y qué era).
export const anularMovimiento = accion('libro', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  let mes;
  await transaccion(async q => {
    const [m] = await q(`select empresa_id, venta_pago_id, clase, to_char(fecha, 'YYYY-MM') mes from movimientos where id = $1`, [id]);
    mes = m?.mes;
    exigir(m && m.empresa_id === ctx.empresaId, 'Movimiento no encontrado.');
    exigir(!m.venta_pago_id, 'Este movimiento viene de una venta: anúlalo desde la venta.');
    exigir(!(await q('select 1 from venta_devoluciones where movimiento_id = $1', [id])).length, 'Esta plata se le devolvió a un cliente: se anula desde la devolución.');
    exigir(m.clase !== 'prestamo', 'Este movimiento es de un préstamo: anúlalo desde Préstamos.');
    await deCaja(q, id, m.clase);
    await q('update cobros set movimiento_id = null where movimiento_id = $1', [id]);
    await q('update pedido_abonos set movimiento_id = null where movimiento_id = $1', [id]);
    await q('delete from movimientos where id = $1', [id]);
  }, ctx.usuario.id);
  revalidatePath('/', 'layout');
  revalidateTag('alertas');
  redirect(`/libro?mes=${mes}&anulado=1`);
});
