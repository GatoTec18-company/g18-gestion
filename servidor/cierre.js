'use server';
import { transaccion } from '@/lib/db';
import { monto, texto } from '@/lib/entrada';
import { resumenMes } from '@/lib/resumenMes';
import { accion, exigir } from './comun';

const mesValido = m => /^\d{4}-\d{2}$/.test(String(m ?? ''));

// Cierra el mes: guarda la foto y el cuadre, y bloquea el mes (nadie puede cambiar sus movimientos).
export const cerrarMes = accion('cierre', async (ctx, fd) => {
  const mes = String(fd.get('mes') ?? '');
  exigir(mesValido(mes), 'Mes no válido.');
  const efectivoContado = monto(fd.get('efectivo_contado'));
  const bancoContado = monto(fd.get('banco_contado'));
  exigir(efectivoContado !== null, 'Escribe cuánto efectivo contaste.');
  exigir(bancoContado !== null, 'Escribe el saldo del banco según el extracto o la app.');
  const r = await resumenMes(ctx.empresaId, `${mes}-01`);
  const cuadre = {
    efectivo: { libro: r.saldoEfectivo, contado: efectivoContado, diferencia: efectivoContado - r.saldoEfectivo },
    banco: { libro: r.saldoBanco, contado: bancoContado, diferencia: bancoContado - r.saldoBanco },
  };
  // Opcional: dejar el libro igual al conteo, para que el mes siguiente arranque con los saldos reales
  const ajustar = fd.get('ajustar') === 'on';
  const bolsilloAjuste = texto(fd.get('bolsillo_ajuste'));   // vacío = repartir según los porcentajes de los bolsillos
  const ajustes = [];
  // Una diferencia grande casi siempre es algo sin registrar: se pide explicarla antes de cerrar
  const GRANDE = 200000;
  const grandes = Object.entries(cuadre).filter(([, c]) => Math.abs(c.diferencia) >= GRANDE);
  exigir(!grandes.length || texto(fd.get('nota')), `Hay una diferencia grande (${grandes.map(([m, c]) => `${m === 'efectivo' ? 'efectivo' : 'banco'} ${c.diferencia > 0 ? '+' : '−'}$${Math.abs(c.diferencia).toLocaleString('es-CO')}`).join(' y ')}). Antes de cerrar revisa si falta registrar algo (saldo inicial, pagos por transferencia, plata pasada a la otra empresa). Si de verdad es así, escribe en la Nota a qué se debe.`);
  await transaccion(async q => {
    const ya = await q('select 1 from cierres_mes where empresa_id = $1 and mes = $2', [ctx.empresaId, `${mes}-01`]);
    exigir(!ya.length, 'Ese mes ya está cerrado.');
    let bolsillo = null;
    const todos = await q('select id, codigo, nombre, porcentaje from bolsillos where empresa_id = $1 order by orden, codigo', [ctx.empresaId]);
    if (ajustar && bolsilloAjuste) {
      bolsillo = todos.find(b => b.id === bolsilloAjuste);
      exigir(bolsillo, 'Elige el bolsillo donde va el ajuste.');
    }
    // Partes del ajuste por bolsillo: todo a uno, o repartido por porcentaje (el último absorbe el redondeo, igual que en el libro)
    const partes = valor => {
      if (bolsillo) return [{ b: bolsillo, monto: valor }];
      let resto = valor;
      return todos.map((b, i) => {
        const m = i === todos.length - 1 ? resto : Math.round(valor * Number(b.porcentaje)) / 100;
        resto = Math.round((resto - m) * 100) / 100;
        return { b, monto: m };
      });
    };
    const ultimoDia = (await q(`select (date '${mes}-01' + interval '1 month - 1 day')::date d`))[0].d;
    for (const [tipoCuenta, c] of [['efectivo', cuadre.efectivo], ['banco', cuadre.banco]]) {
      const [cu] = await q(`select id from cuentas where empresa_id = $1 and tipo = $2 and activa order by (nombre = 'Bancos') desc limit 1`, [ctx.empresaId, tipoCuenta]);
      if (!cu) { exigir(!ajustar || Math.abs(c.diferencia) < 1, `No hay cuenta de ${tipoCuenta} activa para hacer el ajuste.`); continue; }
      await q(`insert into cuadres_caja (empresa_id, fecha, cuenta_id, saldo_libro, saldo_contado, nota, hecho_por) values ($1,$2,$3,$4,$5,$6,$7)`,
        [ctx.empresaId, ultimoDia, cu.id, c.libro, c.contado, `Cierre ${mes}`, ctx.usuario.id]);
      if (ajustar && Math.abs(c.diferencia) >= 1) {
        exigir(todos.length, 'La empresa no tiene bolsillos para repartir el ajuste.');
        const signo = c.diferencia > 0 ? 1 : -1;
        const [m] = await q(`insert into movimientos (empresa_id, fecha, tipo, clase, cuenta_id, monto, concepto, bolsillo_id) values ($1,$2,$3,'ajuste',$4,$5,$6,$7) returning id`,
          [ctx.empresaId, ultimoDia, signo > 0 ? 'ingreso' : 'egreso', cu.id, Math.abs(c.diferencia),
           `Ajuste al conteo del cierre ${mes} (${signo > 0 ? 'sobrante' : 'faltante'})`, bolsillo?.id ?? null]);
        const reparto = partes(Math.abs(c.diferencia));
        // un egreso sin bolsillo no se reparte solo en el libro: se reparte aquí
        if (!bolsillo && signo < 0) for (const p of reparto) if (p.monto) await q('insert into movimiento_bolsillos (movimiento_id, bolsillo_id, monto) values ($1,$2,$3)', [m.id, p.b.id, -p.monto]);
        ajustes.push({ medio: tipoCuenta, diferencia: c.diferencia, bolsillo: bolsillo ? bolsillo.codigo : 'repartido' });
        c.ajustado = true;
        // la foto del cierre queda con los saldos ya ajustados
        if (tipoCuenta === 'efectivo') r.saldoEfectivo = c.contado; else r.saldoBanco = c.contado;
        const cuentaFoto = r.cuentas.find(x => x.id === cu.id);
        if (cuentaFoto) cuentaFoto.saldo += c.diferencia;
        const medio = tipoCuenta === 'efectivo' ? 'efectivo' : 'cuentas';
        for (const p of reparto) {
          const b = r.bolsillos.find(x => x.codigo === p.b.codigo && x.medio === medio);
          if (b) b.saldo += signo * p.monto; else r.bolsillos.push({ codigo: p.b.codigo, nombre: p.b.nombre, medio, saldo: signo * p.monto });
        }
      }
    }
    r.saldoReal = r.saldoEfectivo + r.saldoBanco;
    await q(`insert into cierres_mes (empresa_id, mes, ventas, egresos, flujo_neto, saldo_real, compras_bolsillo_75, gastos_operativos,
               cartera_pendiente, proveedores_pendientes, inventario_final, detalle, cerrado_por)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [ctx.empresaId, `${mes}-01`, r.ventas, r.egresos, r.flujo, r.saldoReal, r.compras75, r.gastosOperativos,
       r.carteraPendiente, r.deudaProveedores, monto(fd.get('inventario_final')),
       { ...r, cuadre, ajustes, nota: texto(fd.get('nota')), deudaBancos: r.deudaBancos }, ctx.usuario.id]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Mes cerrado${ajustes.length ? ' y libro ajustado al conteo' : ''}. Ya no se pueden cambiar los movimientos de ese mes.` };
});

// Reabrir un mes cerrado (solo administrador). Queda en la auditoría.
export const reabrirMes = accion('cierre', async (ctx, fd) => {
  exigir(ctx.esAdmin, 'Solo un administrador puede reabrir un mes.');
  const mes = String(fd.get('mes') ?? '');
  exigir(mesValido(mes), 'Mes no válido.');
  let n = 0;
  await transaccion(async q => {
    const quitado = await q('delete from cierres_mes where empresa_id = $1 and mes = $2 returning 1', [ctx.empresaId, `${mes}-01`]);
    exigir(quitado.length, 'Ese mes no está cerrado.');
    // Se deshace todo lo que hizo el cierre: los ajustes al conteo y los cuadres guardados.
    // Así el libro vuelve a como estaba antes de cerrar y el próximo cierre compara contra los números reales.
    n = (await q(`delete from movimientos where empresa_id = $1 and clase = 'ajuste' and concepto like $2 returning 1`,
      [ctx.empresaId, `Ajuste al conteo del cierre ${mes} (%`])).length;
    await q(`delete from cuadres_caja where empresa_id = $1 and nota = $2`, [ctx.empresaId, `Cierre ${mes}`]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Mes reabierto${n ? ` y se quitaron ${n} ajuste${n === 1 ? '' : 's'} del cierre` : ''}: el libro quedó como antes de cerrar. Recuerda volver a cerrarlo.` };
});
