import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha, nombreMes } from '@/lib/formato';
import { parametrosHoras } from '@/lib/horas';
import { Encabezado, SelectorMes, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import AnotarHoras from '@/components/formularios/AnotarHoras';
import { borrarHoras, borrarPagoFuera, guardarParametrosHoras, guardarPersonaHoras, pagarHoras } from '@/servidor/horas';

const h = n => `${String(Math.round(Number(n) * 100) / 100).replace('.', ',')} h`;
const hhmm = t => (t ? String(t).slice(0, 5) : '');

export default async function Horas({ searchParams }) {
  const ctx = await requerir(searchParams, 'horas');
  const { empresa, mes, mesInicio, sp } = ctx;
  const hoy = hoyCol();
  const par = await parametrosHoras();
  const [personas, registros, pagos, cuentas, bolsillos, categorias] = await Promise.all([
    // Por persona: horas y valor del mes, y lo que se le debe en total (todo lo trabajado − todo lo pagado)
    sql(`select p.*,
           coalesce((select sum(horas) from registro_horas r where r.persona_id = p.id and date_trunc('month', r.fecha) = $1::date), 0) horas_mes,
           coalesce((select sum(horas * valor_hora) from registro_horas r where r.persona_id = p.id and date_trunc('month', r.fecha) = $1::date), 0) valor_mes,
           coalesce((select sum(horas * valor_hora) from registro_horas r where r.persona_id = p.id), 0) ganado,
           coalesce((select sum(monto) from movimientos m where m.persona_horas_id = p.id and m.tipo = 'egreso'), 0)
             + coalesce((select sum(monto) from pagos_horas_fuera x where x.persona_id = p.id), 0) pagado,
           coalesce((select sum(monto) from movimientos m where m.persona_horas_id = p.id and m.tipo = 'egreso' and date_trunc('month', m.fecha) = $1::date), 0)
             + coalesce((select sum(monto) from pagos_horas_fuera x where x.persona_id = p.id and date_trunc('month', x.fecha) = $1::date), 0) pagado_mes
         from personal_horas p order by p.activo desc, p.nombre`, [mesInicio]),
    sql(`select r.*, p.nombre from registro_horas r join personal_horas p on p.id = r.persona_id
         where date_trunc('month', r.fecha) = $1::date and ($2::uuid is null or r.persona_id = $2) order by r.fecha desc, r.entrada desc nulls last, r.creado_en desc`,
      [mesInicio, /^[0-9a-f-]{36}$/.test(sp.persona ?? '') ? sp.persona : null]),
    sql(`select m.id, m.fecha, m.monto, m.concepto, p.nombre, split_part(e.nombre, ' ', 1) empresa from movimientos m
         join personal_horas p on p.id = m.persona_horas_id join empresas e on e.id = m.empresa_id
         where m.tipo = 'egreso' order by m.fecha desc, m.creado_en desc limit 20`),
    ctx.puede('libro') ? sql(`select id, nombre from cuentas where empresa_id = $1 and activa order by (tipo = 'efectivo') desc, nombre`, [empresa.id]) : [],
    ctx.puede('libro') ? sql(`select id, codigo, nombre from bolsillos where empresa_id = $1 order by orden`, [empresa.id]) : [],
    ctx.puede('libro') ? sql(`select id, nombre, tipo from categorias_gasto where empresa_id = $1 and activa order by (tipo = 'nomina') desc, nombre`, [empresa.id]) : [],
  ]);
  const activas = personas.filter(p => p.activo);
  const t = k => personas.reduce((s, p) => s + Number(p[k]), 0);
  const porPagar = personas.reduce((s, p) => s + Math.max(0, p.ganado - p.pagado), 0);
  const filtro = personas.find(p => p.id === sp.persona);
  // Hoja de una persona, como en el Excel: horas y pagos del mes con el saldo acumulado
  let hoja = null;
  if (filtro) {
    const [antes, pagosPersona] = await Promise.all([
      sql(`select coalesce((select sum(horas * valor_hora) from registro_horas where persona_id = $1 and fecha < $2), 0)
             - coalesce((select sum(monto) from movimientos where persona_horas_id = $1 and tipo = 'egreso' and fecha < $2), 0)
             - coalesce((select sum(monto) from pagos_horas_fuera where persona_id = $1 and fecha < $2), 0) saldo`, [filtro.id, mesInicio]),
      sql(`select m.id, m.fecha, m.monto, m.concepto, 'caja' tipo, split_part(e.nombre, ' ', 1) empresa, m.creado_en from movimientos m join empresas e on e.id = m.empresa_id
             where m.persona_horas_id = $1 and m.tipo = 'egreso' and date_trunc('month', m.fecha) = $2::date
           union all
           select id, fecha, monto, nota, 'fuera', null, creado_en from pagos_horas_fuera where persona_id = $1 and date_trunc('month', fecha) = $2::date`, [filtro.id, mesInicio]),
    ]);
    const filas = [...registros.map(r => ({ ...r, clase: 'horas', valor: r.horas * r.valor_hora })),
      ...pagosPersona.map(x => ({ ...x, clase: 'pago' }))]
      .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || (a.clase === 'pago') - (b.clase === 'pago'));
    let saldo = Number(antes[0].saldo);
    hoja = { inicial: saldo, filas: filas.map(f => ({ ...f, saldo: (saldo += f.clase === 'horas' ? f.valor : -f.monto) })) };
  }

  return (
    <>
      <Encabezado titulo="Horas trabajadas" sub={`Personal que se paga por horas · ${nombreMes(mes)}`}>
        <SelectorMes mes={mes} ruta="/horas" />
      </Encabezado>

      <section className="kpis">
        <div className="kpi"><div className="et">Valor de la hora</div><div className="va">{cop(par.valorHora)}</div>
          <div className="de">Mínimo {cop(par.salario)} ÷ 30 días = {cop(par.salario / 30)} el día ÷ {String(Math.round(par.horasMes / 30 * 100) / 100).replace('.', ',')} h</div></div>
        <div className="kpi"><div className="et">Horas en {nombreMes(mes)}</div><div className="va">{h(t('horas_mes'))}</div>
          <div className="de">{cop(t('valor_mes'))}</div></div>
        <div className="kpi"><div className="et">Pagado en {nombreMes(mes)}</div><div className="va">{cop(t('pagado_mes'))}</div></div>
        <div className="kpi"><div className="et">Por pagar</div><div className={`va ${porPagar > 0 ? 'neg' : ''}`}>{cop(porPagar)}</div>
          <div className="de">Todo lo trabajado − todo lo pagado</div></div>
      </section>

      <div className="dos">
        <section className="caja">
          <h2>Anotar horas</h2>
          {activas.length === 0 ? <Vacio>Primero agrega abajo a la persona (por ejemplo, Mateo).</Vacio>
            : <AnotarHoras personas={activas.map(p => ({ id: p.id, nombre: p.nombre, valor_hora: p.valor_hora }))} hoy={hoy} valorGeneral={par.valorHora} />}
        </section>
        <section className="caja">
          <h2>Cuánto se le debe a cada uno <small>toca un nombre para ver su hoja</small></h2>
          {personas.length === 0 ? <Vacio>Nadie todavía.</Vacio> : (
            <div className="tabla-cont"><table className="tarjetas">
              <thead><tr><th>Persona</th><th className="n">Horas del mes</th><th className="n">Valor hora</th><th className="n">Del mes</th><th className="n">Por pagar</th></tr></thead>
              <tbody>{personas.map(p => {
                const debe = p.ganado - p.pagado;
                return (
                  <tr key={p.id} className={p.activo ? '' : 'muted'}>
                    <td className="t-tit"><Link href={`/horas?mes=${mes}&persona=${p.id}`} className="link-editar"><b>{p.nombre}</b></Link></td>
                    <td className="n" data-label="Horas">{h(p.horas_mes)}</td>
                    <td className="n" data-label="Valor hora">{cop(Number(p.valor_hora) || par.valorHora)}{p.valor_hora ? <div className="muted">propio</div> : null}</td>
                    <td className="n" data-label="Del mes">{cop(p.valor_mes)}</td>
                    <td className={`n t-mon ${debe > 0 ? 'neg' : ''}`}><b>{cop(debe)}</b>{debe < 0 && <div className="muted">se le pagó de más</div>}</td>
                  </tr>);
              })}</tbody>
            </table></div>)}
        </section>
      </div>

      <section className="caja">
        <h2>{filtro ? `Hoja de ${filtro.nombre} · ${nombreMes(mes)}` : `Horas de ${nombreMes(mes)}`} {filtro && <small><Link href={`/horas?mes=${mes}`}>ver todos</Link></small>}</h2>
        {hoja ? (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Fecha</th><th>Entrada</th><th>Salida</th><th className="n">Horas</th><th className="n">Valor turno</th><th className="n">Pago</th><th className="n">Saldo acumulado</th><th /></tr></thead>
            <tbody>
              <tr className="muted"><td colSpan={6}>Saldo que venía de antes</td><td className="n">{cop(hoja.inicial)}</td><td /></tr>
              {hoja.filas.map(f => f.clase === 'horas' ? (
                <tr key={f.id}>
                  <td className="nw" data-label="📅">{fecha(f.fecha)}{f.nota && <div className="muted">{f.nota}</div>}</td>
                  <td data-label="Entrada">{hhmm(f.entrada) || '—'}</td><td data-label="Salida">{hhmm(f.salida) || '—'}</td>
                  <td className="n" data-label="Horas">{h(f.horas)}</td><td className="n" data-label="Valor">{cop(f.valor)}</td><td className="n" />
                  <td className={`n t-mon ${f.saldo > 0 ? 'neg' : ''}`}>{cop(f.saldo)}</td>
                  <td className="t-acc"><FormAccion action={borrarHoras} boton="Borrar" className="mini" limpiar={false}
                    confirmar={`¿Borrar las ${h(f.horas)} del ${fecha(f.fecha)}?`}><input type="hidden" name="id" value={f.id} /></FormAccion></td>
                </tr>) : (
                <tr key={f.id} className="fila-pago">
                  <td className="nw" data-label="📅">{fecha(f.fecha)}</td>
                  <td colSpan={3} className="muted">{f.tipo === 'caja' ? `Pago · salió de ${f.empresa}` : `Pago por fuera${f.concepto ? ` · ${f.concepto}` : ''}`}</td>
                  <td className="n" /><td className="n pos" data-label="Pago">{cop(f.monto)}</td>
                  <td className={`n t-mon ${f.saldo > 0 ? 'neg' : ''}`}>{cop(f.saldo)}</td>
                  <td className="t-acc">{f.tipo === 'fuera' ? <FormAccion action={borrarPagoFuera} boton="Borrar" className="mini" limpiar={false}
                    confirmar={`¿Borrar el pago de ${cop(f.monto)} del ${fecha(f.fecha)}?`}><input type="hidden" name="id" value={f.id} /></FormAccion>
                    : <Link href={`/libro/movimiento/${f.id}`} className="muted">ver</Link>}</td>
                </tr>))}
            </tbody>
          </table></div>
        ) : registros.length === 0 ? <Vacio>No hay horas anotadas este mes.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Fecha</th><th>Persona</th><th>Horario</th><th className="n">Horas</th><th className="n">Valor</th><th /></tr></thead>
            <tbody>{registros.map(r => (
              <tr key={r.id}>
                <td className="nw" data-label="📅">{fecha(r.fecha)}</td>
                <td className="t-tit"><b>{r.nombre}</b>{r.nota && <div className="muted">{r.nota}</div>}</td>
                <td data-label="Horario">{r.entrada ? `${hhmm(r.entrada)} – ${hhmm(r.salida)}` : <span className="muted">—</span>}</td>
                <td className="n" data-label="Horas">{h(r.horas)}</td>
                <td className="n t-mon">{cop(r.horas * r.valor_hora)}<div className="muted">{cop(r.valor_hora)}/h</div></td>
                <td className="t-acc"><FormAccion action={borrarHoras} boton="Borrar" className="mini" limpiar={false}
                  confirmar={`¿Borrar las ${h(r.horas)} de ${r.nombre} del ${fecha(r.fecha)}?`}><input type="hidden" name="id" value={r.id} /></FormAccion></td>
              </tr>))}
            </tbody>
            <tfoot><tr><td className="t-tit">Total</td><td /><td /><td className="n">{h(registros.reduce((s, r) => s + Number(r.horas), 0))}</td>
              <td className="n t-mon">{cop(registros.reduce((s, r) => s + r.horas * r.valor_hora, 0))}</td><td /></tr></tfoot>
          </table></div>)}
      </section>

      <div className="dos">
        <section className="caja">
          <h2>Registrar pago</h2>
          {activas.length === 0 ? <Vacio>Primero agrega a la persona.</Vacio> : <>
              <FormAccion action={pagarHoras} boton="Registrar pago">
                <label>Persona<select name="persona_id" required>{activas.map(p => <option key={p.id} value={p.id}>{p.nombre} · debe {cop(Math.max(0, p.ganado - p.pagado))}</option>)}</select></label>
                <label>Valor pagado<input name="monto" inputMode="numeric" required placeholder="0" /></label>
                <label>Fecha<input type="date" name="fecha" defaultValue={hoy} required /></label>
                {ctx.puede('libro') ? <>
                  <label>Sale de<select name="cuenta_id">{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
                  <label>Bolsillo<select name="bolsillo_id">{bolsillos.map(b => <option key={b.id} value={b.id}>{b.codigo} · {b.nombre}</option>)}</select></label>
                  <label>Categoría<select name="categoria_id">{categorias.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
                  <label className="casilla ancho"><input type="checkbox" name="fuera" />
                    <span>No sale de la caja<small>Ya se pagó por fuera del Libro diario (o antes de usar el sistema): solo baja lo que se le debe.</small></span></label>
                </> : <input type="hidden" name="fuera" value="on" />}
                <label className="ancho">Concepto (opcional)<input name="concepto" placeholder="Ej. Pago horas Mateo semana 1-7 dic" /></label>
              </FormAccion>
              <p className="muted">{ctx.puede('libro') ? <>El pago sale de la caja de <b>{empresa.nombre}</b> (la empresa elegida arriba) y queda en su Libro diario. Para pagar desde la otra, cámbiala arriba.</>
                : 'Sin permiso del Libro diario el pago solo se anota (no sale de la caja).'}</p>
            </>}
          {pagos.length > 0 && <>
            <h3 className="subt">Últimos pagos</h3>
            <div className="tabla-cont"><table><tbody>{pagos.map(p => (
              <tr key={p.id}><td className="nw">{fecha(p.fecha)}</td><td>{p.nombre}<span className="muted"> · pagó {p.empresa}</span></td><td className="n">{cop(p.monto)}</td></tr>))}
            </tbody></table></div></>}
        </section>

        <section className="caja">
          <h2>Personal por horas</h2>
          {personas.map(p => (
            <FormAccion key={p.id} action={guardarPersonaHoras} boton="Guardar" className="mini" limpiar={false}>
              <input type="hidden" name="id" value={p.id} />
              <input name="nombre" defaultValue={p.nombre} required style={{ width: 150 }} />
              <input name="valor_hora" defaultValue={p.valor_hora ?? ''} inputMode="numeric" placeholder={`Hora ${cop(par.valorHora)}`} title="Vacío = el valor general" style={{ width: 130 }} />
              <label className="mini"><input type="checkbox" name="activo" defaultChecked={p.activo} style={{ width: 'auto' }} /> activo</label>
            </FormAccion>))}
          <h3 className="subt">Agregar persona</h3>
          <FormAccion action={guardarPersonaHoras} boton="Agregar" className="mini">
            <input name="nombre" placeholder="Nombre (ej. Mateo)" required style={{ width: 150 }} />
            <input name="valor_hora" inputMode="numeric" placeholder={`Hora ${cop(par.valorHora)}`} title="Vacío = el valor general" style={{ width: 130 }} />
          </FormAccion>
          <p className="muted">Si a alguien se le paga la hora a otro precio, escríbelo en su casilla. Vacío = el valor general.</p>

          {ctx.puede('configuracion') && <>
            <h3 className="subt">Valor general de la hora</h3>
            <FormAccion action={guardarParametrosHoras} boton="Guardar" className="mini" limpiar={false}>
              <input name="salario_minimo" defaultValue={par.salario} inputMode="numeric" title="Salario mínimo mensual" style={{ width: 130 }} />
              <span className="muted">÷</span>
              <input name="horas_mes" defaultValue={par.horasMes} inputMode="decimal" title="Horas de trabajo al mes" style={{ width: 70 }} />
              <span className="muted">horas al mes</span>
            </FormAccion>
            <p className="muted">Cómo se calcula: salario mínimo ÷ 30 días = valor del día. Con la jornada de 42 horas a la semana en 6 días son 7 horas al día,
              así que la hora = valor del día ÷ 7 (es lo mismo que el mínimo ÷ 210 horas al mes).
              Ej. {cop(par.salario)} ÷ 30 = {cop(par.salario / 30)} el día ÷ 7 = <b>{cop(par.salario / 30 / 7)}</b> la hora.
              Si cambia el mínimo, las horas ya anotadas conservan el valor que tenían.</p>
          </>}
        </section>
      </div>
    </>
  );
}
