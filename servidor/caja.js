'use server';
import { redirect } from 'next/navigation';
import { revalidatePath, revalidateTag } from 'next/cache';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { cop } from '@/lib/formato';
import { BILLETES, EFECTIVO } from '@/lib/caja';
import { accion, exigir } from './comun';

const UUID = /^[0-9a-f-]{36}$/i;
const SALDO = `select coalesce(sum(case tipo when 'ingreso' then monto else -monto end), 0)::float8 s from movimientos where cuenta_id = $1 and fecha <= $2`;

async function cuentaDe(q, ctx, id, permiso = 'libro') {
  const [c] = UUID.test(id ?? '') ? await q('select id, empresa_id, nombre, tipo, activa from cuentas where id = $1', [id]) : [];
  exigir(c && ctx.empresasCon(permiso).includes(c.empresa_id), 'Cuenta no encontrada.');
  return c;
}

// Pasar plata entre dos cuentas de la misma empresa: no es venta ni gasto. Cada bolsillo conserva su total.
export const pasarPlata = accion(null, async (ctx, fd) => {
  const envio = texto(fd.get('envio')), fecha = texto(fd.get('fecha')), valor = monto(fd.get('monto')), nota = texto(fd.get('nota'));
  exigir(UUID.test(envio ?? ''), 'Vuelve a abrir la pantalla e inténtalo de nuevo.');
  exigir(fechaValida(fecha), 'Elige la fecha.');
  exigir(fecha <= hoy(), 'La fecha no puede ser futura.');
  exigir(valor > 0, 'Escribe cuánta plata pasas.');
  const r = await transaccion(async q => {
    const de = await cuentaDe(q, ctx, texto(fd.get('de'))), a = await cuentaDe(q, ctx, texto(fd.get('a')));
    exigir(de.id !== a.id, 'Elige dos cuentas distintas.');
    exigir(de.empresa_id === a.empresa_id, 'Son cuentas de empresas distintas: eso se registra en Préstamos.');
    exigir(de.activa && a.activa, 'Una de las cuentas está desactivada.');
    await q('select pg_advisory_xact_lock(hashtext($1))', [`traslado ${de.empresa_id}`]);
    if ((await q('select 1 from movimientos where traslado_id = $1', [envio])).length) return { de, a };
    // Se reparte según lo que cada bolsillo tiene en ese medio; si no hay nada, por los porcentajes
    const medio = EFECTIVO.includes(de.tipo);
    const bol = await q(`select b.id, b.porcentaje::float8 porcentaje, greatest(coalesce((select sum(mb.monto) from movimiento_bolsillos mb join movimientos m on m.id = mb.movimiento_id join cuentas c on c.id = m.cuenta_id
        where mb.bolsillo_id = b.id and (c.tipo in ('efectivo', 'caja_menor')) = $2), 0), 0)::float8 tiene from bolsillos b where b.empresa_id = $1 order by b.orden, b.codigo`, [de.empresa_id, medio]);
    exigir(bol.length, 'La empresa no tiene bolsillos.');
    const hay = bol.reduce((s, b) => s + b.tiene, 0), peso = b => (hay > 0 ? b.tiene / hay : b.porcentaje / 100);
    const ultimo = bol.findLastIndex(b => peso(b) > 0);
    let resto = valor;
    const partes = bol.map((b, i) => { const p = i === ultimo ? resto : i > ultimo ? 0 : Math.round(valor * peso(b) * 100) / 100; resto = Math.round((resto - p) * 100) / 100; return [b.id, p]; });
    const concepto = `De ${de.nombre} a ${a.nombre}${nota ? `: ${nota}` : ''}`;
    for (const [tipo, cuenta, signo] of [['egreso', de.id, -1], ['ingreso', a.id, 1]]) {
      const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, clase, cuenta_id, monto, concepto, traslado_id) values ($1,$2,$3,'traslado',$4,$5,$6,$7) returning id`, [de.empresa_id, fecha, tipo, cuenta, valor, concepto, envio]);
      await q('delete from movimiento_bolsillos where movimiento_id = $1', [m.id]);      // el reparto automático va por porcentajes
      for (const [b, p] of partes) if (p) await q('insert into movimiento_bolsillos (movimiento_id, bolsillo_id, monto) values ($1,$2,$3)', [m.id, b, signo * p]);
    }
    return { de, a };
  }, ctx.usuario.id);
  return { ok: true, mensaje: `${cop(valor)} pasaron de ${r.de.nombre} a ${r.a.nombre}.`, t: Date.now() };
});

export const anularTraslado = accion(null, async (ctx, fd) => {
  const id = texto(fd.get('id'));
  exigir(UUID.test(id ?? ''), 'Registro no encontrado.');
  await transaccion(async q => {
    const m = await q(`select id, empresa_id from movimientos where traslado_id = $1 and clase = 'traslado' for update`, [id]);
    exigir(m.length && m.every(x => ctx.empresasCon('libro').includes(x.empresa_id)), 'Registro no encontrado.');
    await q('delete from movimientos where id = any($1)', [m.map(x => x.id)]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Anulado: la plata volvió a la cuenta de donde salió.', t: Date.now() };
});

// Contar una cuenta: guarda lo contado y la diferencia con el libro. No cambia el saldo.
export const contarCuenta = accion(null, async (ctx, fd) => {
  const envio = texto(fd.get('envio')), nota = texto(fd.get('nota'));
  exigir(UUID.test(envio ?? ''), 'Vuelve a abrir la pantalla e inténtalo de nuevo.');
  const id = await transaccion(async q => {
    const c = await cuentaDe(q, ctx, texto(fd.get('cuenta_id')));
    let contado = monto(fd.get('contado')), billetes = null;
    if (fd.get('por_billetes') === 'si') {
      exigir(EFECTIVO.includes(c.tipo), 'Los billetes solo se cuentan en efectivo.');
      billetes = {};
      for (const b of BILLETES) {
        const n = texto(fd.get(`b${b}`)) ?? '0';
        exigir(/^\d{1,5}$/.test(n), 'Escribe cuántos billetes hay, solo con números.');
        if (Number(n)) billetes[b] = Number(n);
      }
      const monedas = texto(fd.get('monedas')) ? monto(fd.get('monedas')) : 0;
      exigir(monedas !== null && monedas >= 0, 'Revisa el valor de las monedas.');
      if (monedas) billetes.monedas = monedas;
      contado = Object.entries(billetes).reduce((s, [b, n]) => s + (b === 'monedas' ? n : Number(b) * n), 0);
    }
    exigir(contado !== null, 'Escribe cuánta plata hay.');
    exigir(contado >= 0 || !EFECTIVO.includes(c.tipo), 'El efectivo contado no puede ser negativo.');
    await q('select pg_advisory_xact_lock(hashtext($1))', [`conteo ${c.id}`]);
    if ((await q('select 1 from cuadres_caja where envio = $1', [envio])).length) return c.id;
    const [{ s }] = await q(SALDO, [c.id, hoy()]);
    await q('insert into cuadres_caja (empresa_id, fecha, cuenta_id, saldo_libro, saldo_contado, nota, hecho_por, billetes, envio) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [c.empresa_id, hoy(), c.id, s, contado, nota, ctx.usuario.id, billetes, envio]);
    return c.id;
  }, ctx.usuario.id);
  revalidatePath('/', 'layout'); revalidateTag('alertas');
  redirect(`/caja/${id}?contado=1`);
});

// Dejar el libro igual a lo contado. Solo con el último conteo y si el saldo no ha cambiado desde entonces.
export const ajustarConteo = accion(null, async (ctx, fd) => {
  const id = texto(fd.get('id')), motivo = texto(fd.get('motivo'));
  exigir(UUID.test(id ?? ''), 'Conteo no encontrado.');
  exigir(motivo, 'Escribe a qué se debe la diferencia.');
  await transaccion(async q => {
    const [k] = await q('select *, saldo_libro::float8 libro, diferencia::float8 dif from cuadres_caja where id = $1 and envio is not null for update', [id]);
    exigir(k, 'Conteo no encontrado.');
    const c = await cuentaDe(q, ctx, k.cuenta_id, 'cierre');
    await q('select pg_advisory_xact_lock(hashtext($1))', [`conteo ${c.id}`]);
    exigir(!k.ajuste_id, 'Ese conteo ya se ajustó.');
    exigir(Math.abs(k.dif) >= 1, 'Ese conteo cuadró: no hay nada que ajustar.');
    const [ult] = await q('select id from cuadres_caja where cuenta_id = $1 order by creado_en desc limit 1', [c.id]);
    exigir(ult.id === k.id, 'Hay un conteo más reciente: ajusta con ese.');
    const [{ s }] = await q(SALDO, [c.id, k.fecha]);
    exigir(Math.abs(s - k.libro) < 0.01, 'El saldo cambió después de contar. Cuenta otra vez y ajusta con ese conteo.');
    const sobra = k.dif > 0, valor = Math.abs(k.dif);
    const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, clase, cuenta_id, monto, concepto) values ($1,$2,$3,'ajuste',$4,$5,$6) returning id`,
      [c.empresa_id, k.fecha, sobra ? 'ingreso' : 'egreso', c.id, valor, `Ajuste por conteo de ${c.nombre} (${sobra ? 'sobrante' : 'faltante'}): ${motivo}`]);
    // Un ingreso se reparte solo; un egreso sin bolsillo se reparte aquí, por los porcentajes (igual que en el cierre de mes)
    if (!sobra) {
      const bol = await q('select id, porcentaje::float8 p from bolsillos where empresa_id = $1 order by orden, codigo', [c.empresa_id]);
      let resto = valor;
      for (const [i, b] of bol.entries()) {
        const p = i === bol.length - 1 ? resto : Math.round(valor * b.p) / 100;
        resto = Math.round((resto - p) * 100) / 100;
        if (p) await q('insert into movimiento_bolsillos (movimiento_id, bolsillo_id, monto) values ($1,$2,$3)', [m.id, b.id, -p]);
      }
    }
    await q('update cuadres_caja set ajuste_id = $2 where id = $1', [k.id, m.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Listo: el libro quedó igual a lo que contaste.', t: Date.now() };
});

export const quitarAjuste = accion(null, async (ctx, fd) => {
  const id = texto(fd.get('id'));
  exigir(UUID.test(id ?? ''), 'Conteo no encontrado.');
  await transaccion(async q => {
    const [k] = await q('select cuenta_id, ajuste_id from cuadres_caja where id = $1 for update', [id]);
    exigir(k?.ajuste_id, 'Ese conteo no tiene ajuste.');
    await cuentaDe(q, ctx, k.cuenta_id, 'cierre');
    await q('delete from movimientos where id = $1', [k.ajuste_id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: 'Ajuste quitado: el saldo volvió a como estaba.', t: Date.now() };
});
