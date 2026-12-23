'use server';
import { redirect } from 'next/navigation';
import { revalidatePath, revalidateTag } from 'next/cache';
import { transaccion } from '@/lib/db';
import { fechaValida, monto, texto } from '@/lib/entrada';
import { hoy } from '@/lib/fechas';
import { FORMAS, periodoDe, periodoSiguiente } from '@/lib/nomina';
import { accion, exigir } from './comun';

// Al guardar se vuelve a abrir la pantalla con el resultado (refrescarla en el sitio dejaba el botón en "Guardando…")
function volver(fd, extra) {
  revalidatePath('/', 'layout');
  revalidateTag('alertas');
  const mes = /^\d{4}-\d{2}$/.test(fd.get('mes') ?? '') ? `mes=${fd.get('mes')}&` : '';
  redirect(`/nomina?${mes}${extra}&t=${Date.now()}`);
}

// Crear o corregir a una persona de la nómina: cómo se le paga, su sueldo y desde cuándo
export const guardarPersonaNomina = accion('nomina', async (ctx, fd) => {
  const id = texto(fd.get('id'));
  const nombre = texto(fd.get('nombre'))?.toUpperCase();
  const forma = texto(fd.get('forma_pago'));
  const fija = ['quincena', 'mes'].includes(forma);
  const sueldo = fija ? monto(fd.get('sueldo')) : null;
  const activo = id ? fd.get('activo') === 'on' : true;
  exigir(nombre, 'Escribe el nombre.');
  exigir(FORMAS[forma], 'Elige cómo se le paga.');
  if (fija && activo) exigir(sueldo > 0, `Escribe el sueldo ${forma === 'mes' ? 'del mes' : 'de la quincena'}.`);
  const dia = texto(fd.get('desde')) ?? hoy();
  exigir(fechaValida(dia), 'La fecha desde la que rige el sueldo no es válida.');
  const persona = await transaccion(async q => {
    const [otro] = await q('select 1 from personal_horas where nombre = $1 and id is distinct from $2', [nombre, id]);
    exigir(!otro, `Ya hay alguien llamado ${nombre}.`);
    let persona = id, antes = null;
    if (id) {
      [antes] = await q('select activo from personal_horas where id = $1 for update', [id]);
      exigir(antes, 'Persona no encontrada.');
      await q('update personal_horas set nombre = $2, forma_pago = $3, activo = $4 where id = $1', [id, nombre, forma, activo]);
    } else [{ id: persona }] = await q('insert into personal_horas (nombre, forma_pago) values ($1, $2) returning id', [nombre, forma]);

    // Usuario con el que la persona entra a ver lo suyo (solo quien maneja la configuración lo cambia)
    if (id && fd.has('usuario_id') && ctx.puede('configuracion')) {
      const usuario = texto(fd.get('usuario_id'));
      if (usuario) {
        exigir((await q('select 1 from miembros where user_id = $1 and activo', [usuario])).length, 'Usuario no encontrado.');
        const [ya] = await q('select nombre from personal_horas where usuario_id = $1 and id <> $2', [usuario, id]);
        exigir(!ya, `Ese usuario ya está ligado a ${ya?.nombre}.`);
      }
      await q('update personal_horas set usuario_id = $2 where id = $1', [id, usuario]);
    }

    const [vigente] = await q('select desde, forma, sueldo from personal_sueldos where persona_id = $1 order by desde desc limit 1', [persona]);
    const poner = (desde, f, valor) => q(`insert into personal_sueldos (persona_id, desde, forma, sueldo, creado_por) values ($1,$2,$3,$4,$5)
      on conflict (persona_id, desde) do update set forma = excluded.forma, sueldo = excluded.sueldo`, [persona, desde, f, valor, ctx.usuario.id]);
    if ((!activo || !fija) && vigente && Number(vigente.sueldo) > 0) {
      // Deja de tener sueldo: se le cuenta completa la quincena (o el mes) que va corriendo y de ahí en adelante nada
      const sig = periodoSiguiente(periodoDe(hoy(), vigente.forma), vigente.forma).desde;
      await q('delete from personal_sueldos where persona_id = $1 and desde >= $2', [persona, sig]);
      if (vigente.desde < sig) await poner(sig, vigente.forma, 0);
    } else if (activo && fija && (!vigente || vigente.forma !== forma || Number(vigente.sueldo) !== sueldo || texto(fd.get('desde')))) {
      const desde = periodoDe(dia, forma).desde;
      if (vigente && vigente.forma !== forma) exigir(desde.endsWith('-01'), 'Para pasar de sueldo por mes a quincena (o al revés), elige un primero de mes.');
      // Lo que ya estaba puesto de ahí en adelante se reemplaza por este sueldo
      await q('delete from personal_sueldos where persona_id = $1 and desde > $2', [persona, desde]);
      await poner(desde, forma, sueldo);
    }
    return persona;
  }, ctx.usuario.id);
  volver(fd, `persona=${persona}&guardado=1`);
});

// Decir de quién fueron los egresos de nómina que se anotaron sin persona. No cambia valores, fechas ni cajas.
export const ligarEgresos = accion('nomina', async (ctx, fd) => {
  const elegidos = fd.getAll('mov').map(String).filter(x => /^[0-9a-f-]{36}$/.test(x) && texto(fd.get(`persona_${x}`)));
  exigir(elegidos.length, 'Marca al menos un egreso y elige de quién es.');
  await transaccion(async q => {
    for (const id of elegidos) {
      const persona = texto(fd.get(`persona_${id}`)), tipo = ['adelanto', 'extra'].includes(fd.get(`tipo_${id}`)) ? fd.get(`tipo_${id}`) : 'pago';
      exigir((await q('select 1 from personal_horas where id = $1', [persona])).length, 'Persona no encontrada.');
      const r = await q(`update movimientos set persona_horas_id = $2, nomina_tipo = $3
        where id = $1 and empresa_id = any($4) and tipo = 'egreso' and clase = 'operacion' and persona_horas_id is null returning id`,
        [id, persona, tipo, ctx.empresasCon('nomina')]);
      exigir(r.length, 'Uno de los egresos ya estaba ligado o ya no existe. Recarga la página.');
    }
  }, ctx.usuario.id);
  volver(fd, `ligados=${elegidos.length}`);
});
