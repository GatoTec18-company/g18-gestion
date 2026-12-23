'use server';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { horasEntre, parametrosHoras } from '@/lib/horas';
import { cop } from '@/lib/formato';
import { accion, deLaEmpresa, exigir } from './comun';

const hora = v => (/^\d{1,2}:\d{2}$/.test(String(v ?? '')) ? String(v) : null);
const numero = v => (texto(v) === null ? null : Number(String(v).replace(',', '.')));

// Salario mínimo y horas al mes (de ahí sale el valor de la hora)
export const guardarParametrosHoras = accion('configuracion', async (ctx, fd) => {
  const salario = monto(fd.get('salario_minimo'));
  const horasMes = numero(fd.get('horas_mes'));
  exigir(salario > 0, 'Escribe el salario mínimo.');
  exigir(horasMes > 0 && horasMes <= 300, 'Escribe las horas de trabajo al mes (ej. 210).');
  await transaccion(async q => {
    for (const [k, v] of [['salario_minimo', salario], ['horas_mes', horasMes]])
      await q(`insert into ajustes (clave, valor) values ($1, $2) on conflict (clave) do update set valor = excluded.valor, actualizado_en = now()`, [k, String(v)]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Guardado: la hora queda en ${cop(Math.round(salario / horasMes))}. Las horas ya anotadas conservan su valor.` };
});

// Agregar o corregir a una persona que se paga por horas
export const guardarPersonaHoras = accion('horas', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  const nombre = texto(fd.get('nombre'))?.toUpperCase();
  const valor = texto(fd.get('valor_hora')) ? monto(fd.get('valor_hora')) : null;
  exigir(nombre, 'Escribe el nombre.');
  exigir(valor === null || valor > 0, 'El valor de la hora debe ser mayor que cero (o déjalo vacío para usar el general).');
  await transaccion(async q => {
    const [otro] = await q('select id from personal_horas where nombre = $1 and id is distinct from $2', [nombre, id]);
    exigir(!otro, `Ya hay alguien llamado ${nombre}.`);
    if (id) await q('update personal_horas set nombre = $2, valor_hora = $3, activo = $4 where id = $1', [id, nombre, valor, fd.get('activo') === 'on']);
    // Usuario con el que la persona entra a ver su saldo (solo quien maneja la configuración lo cambia)
    if (id && fd.has('usuario_id') && ctx.puede('configuracion')) {
      const usuario = texto(fd.get('usuario_id'));
      if (usuario) {
        const [u] = await q('select 1 from miembros where user_id = $1 and activo', [usuario]);
        exigir(u, 'Usuario no encontrado.');
        const [ya] = await q('select nombre from personal_horas where usuario_id = $1 and id <> $2', [usuario, id]);
        exigir(!ya, `Ese usuario ya está ligado a ${ya?.nombre}.`);
      }
      await q('update personal_horas set usuario_id = $2 where id = $1', [id, usuario]);
    }
    if (!id) await q('insert into personal_horas (nombre, valor_hora) values ($1, $2)', [nombre, valor]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: id ? 'Datos guardados.' : `${nombre} agregado.` };
});

// Anotar las horas de un día: con la hora de entrada y salida, o el total de horas
export const anotarHoras = accion('horas', async (ctx, fd) => {
  const persona = texto(fd.get('persona_id'));
  const fecha = fd.get('fecha');
  const entrada = hora(fd.get('entrada')), salida = hora(fd.get('salida'));
  let horas = numero(fd.get('horas'));
  exigir(persona, 'Elige la persona.');
  exigir(fechaValida(fecha), 'Falta la fecha.');
  if (entrada && salida) horas = horasEntre(entrada, salida);
  exigir(horas > 0 && horas <= 24, 'Escribe la hora de entrada y de salida, o el total de horas (máximo 24).');
  let mensaje;
  await transaccion(async q => {
    const [p] = await q('select nombre, valor_hora from personal_horas where id = $1', [persona]);
    exigir(p, 'Persona no encontrada.');
    const valor = Number(p.valor_hora) || (await parametrosHoras(q)).valorHora;
    await q(`insert into registro_horas (persona_id, fecha, entrada, salida, horas, valor_hora, nota, registrado_por) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [persona, fecha, entrada, salida, horas, valor, texto(fd.get('nota'))?.slice(0, 200) ?? null, ctx.usuario.id]);
    mensaje = `Anotadas ${String(Math.round(horas * 100) / 100).replace('.', ',')} h a ${p.nombre}: ${cop(horas * valor)}.`;
  }, ctx.usuario.id);
  return { ok: true, mensaje };
});

export const borrarPagoFuera = accion('horas', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  await transaccion(async q => { await q('delete from pagos_horas_fuera where id = $1', [id]); }, ctx.usuario.id);
  return { ok: true, mensaje: 'Pago borrado.' };
});

export const borrarHoras = accion('horas', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  await transaccion(async q => { await q('delete from registro_horas where id = $1', [id]); }, ctx.usuario.id);
  return { ok: true, mensaje: 'Registro borrado.' };
});

// Pagarle a la persona: queda como egreso en el Libro diario de la empresa que paga
export const pagarHoras = accion('horas', async (ctx, fd) => {
  const persona = texto(fd.get('persona_id'));
  const valor = monto(fd.get('monto'));
  const fecha = fd.get('fecha');
  // Pago que no sale de la caja (se hizo por fuera o antes de usar el sistema): solo baja lo que se le debe
  if (fd.get('fuera') === 'on') {
    exigir(persona, 'Elige la persona.');
    exigir(valor > 0, 'Escribe cuánto se le pagó.');
    exigir(fechaValida(fecha), 'Falta la fecha del pago.');
    await transaccion(async q => {
      await q('insert into pagos_horas_fuera (persona_id, fecha, monto, nota, registrado_por) values ($1,$2,$3,$4,$5)',
        [persona, fecha, valor, texto(fd.get('concepto')) ?? 'Pagado por fuera del Libro diario', ctx.usuario.id]);
    }, ctx.usuario.id);
    return { ok: true, mensaje: `Pago de ${cop(valor)} anotado (no sale de la caja).` };
  }
  exigir(ctx.puede('libro'), 'Registrar el pago saca plata de la caja: lo hace alguien con permiso del Libro diario.');
  const cuenta = texto(fd.get('cuenta_id')), bolsillo = texto(fd.get('bolsillo_id')), categoria = texto(fd.get('categoria_id'));
  exigir(persona, 'Elige la persona.');
  exigir(valor > 0, 'Escribe cuánto se le pagó.');
  exigir(fechaValida(fecha), 'Falta la fecha del pago.');
  exigir(cuenta && bolsillo && categoria, 'Elige la cuenta, el bolsillo y la categoría.');
  let nombre;
  await transaccion(async q => {
    const [p] = await q('select nombre from personal_horas where id = $1', [persona]);
    exigir(p, 'Persona no encontrada.');
    nombre = p.nombre;
    await deLaEmpresa(q, 'cuentas', cuenta, ctx.empresaId);
    await deLaEmpresa(q, 'bolsillos', bolsillo, ctx.empresaId);
    await deLaEmpresa(q, 'categorias_gasto', categoria, ctx.empresaId);
    await q(`insert into movimientos (empresa_id, fecha, tipo, cuenta_id, monto, concepto, categoria_id, bolsillo_id, persona_horas_id, nomina_tipo)
             values ($1,$2,'egreso',$3,$4,$5,$6,$7,$8,'pago')`,
      [ctx.empresaId, fecha, cuenta, valor, texto(fd.get('concepto')) ?? `Pago de horas · ${p.nombre}`, categoria, bolsillo, persona]);
  }, ctx.usuario.id);
  return { ok: true, mensaje: `Pago de ${cop(valor)} a ${nombre} registrado en el Libro diario.` };
});
