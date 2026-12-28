import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { cop, fecha, mesVecino, nombreMes } from '@/lib/formato';
import { ES_NOMINA, FORMAS, personalNomina, sugerirPersona, sugerirTipo } from '@/lib/nomina';
import { Encabezado, SelectorMes, Vacio } from '@/components/ui/Comunes';
import HojaSueldo from '@/components/ui/HojaSueldo';
import FormAccion from '@/components/formularios/FormAccion';
import CamposSueldo from '@/components/formularios/CamposSueldo';
import { guardarPersonaNomina, ligarEgresos } from '@/servidor/nomina';

// Cuánto se gasta en nómina, a quién se le ha dado y cuánto le falta a cada uno (las dos empresas juntas)
export default async function Nomina({ searchParams }) {
  const ctx = await requerir(searchParams, 'nomina');
  const { mes, mesInicio, sp } = ctx;
  const ids = ctx.empresasCon('nomina');
  const [personas, gasto, sueltos, usuarios] = await Promise.all([
    personalNomina(),
    // Seis meses hasta el elegido: por persona, empresa y si fue adelanto o pago
    sql(`select to_char(m.fecha, 'YYYY-MM') mes, m.persona_horas_id persona_id, split_part(e.nombre, ' ', 1) empresa,
           coalesce(m.nomina_tipo, 'pago') tipo, sum(m.monto) total
         from movimientos m join empresas e on e.id = m.empresa_id left join categorias_gasto cg on cg.id = m.categoria_id
         where ${ES_NOMINA} and m.empresa_id = any($1) and m.fecha >= $2::date - interval '5 months' and m.fecha < $2::date + interval '1 month'
         group by 1, 2, 3, 4`, [ids, mesInicio]),
    sql(`select m.id, m.fecha, m.monto, m.concepto, split_part(e.nombre, ' ', 1) empresa
         from movimientos m join empresas e on e.id = m.empresa_id left join categorias_gasto cg on cg.id = m.categoria_id
         where ${ES_NOMINA} and m.persona_horas_id is null and m.empresa_id = any($1) order by m.fecha desc, m.creado_en desc limit 200`, [ids]),
    ctx.puede('configuracion') ? sql(`select distinct on (u.id) u.id, m.nombre from usuarios u join miembros m on m.user_id = u.id and m.activo order by u.id, m.nombre`) : [],
  ]);
  const suma = f => gasto.filter(f).reduce((s, g) => s + Number(g.total), 0);
  const meses = Array.from({ length: 6 }, (_, i) => mesVecino(mes, i - 5));
  const delMes = suma(g => g.mes === mes), anterior = suma(g => g.mes === mesVecino(mes, -1));
  const empresas = [...new Set(gasto.filter(g => g.mes === mes).map(g => g.empresa))].sort();
  const falta = personas.reduce((s, p) => s + Math.max(0, p.falta ?? 0), 0);
  const deMas = personas.reduce((s, p) => s + Math.max(0, -(p.falta ?? 0)), 0);
  const elegida = personas.find(p => p.id === sp.persona);
  const activas = personas.filter(p => p.activo);
  const conGasto = [...personas.filter(p => suma(g => g.persona_id === p.id)), ...(suma(g => !g.persona_id) ? [{ id: null, nombre: 'Sin persona' }] : [])];
  const sueldoTxt = p => p.forma_pago === 'horas' ? 'por horas' : p.forma_pago === 'libre' ? 'sin sueldo definido'
    : Number(p.sueldo?.sueldo) > 0 ? `${cop(p.sueldo.sueldo)} por ${p.forma_pago}` : 'sin sueldo vigente';

  return (
    <>
      <Encabezado titulo="Nómina" sub={`Lo que se le da al personal, las dos empresas juntas · ${nombreMes(mes)}`}>
        <SelectorMes mes={mes} ruta="/nomina" />
      </Encabezado>

      {sp.guardado && elegida && <p className="aviso ok">{elegida.nombre}: datos guardados.</p>}
      {Number(sp.ligados) > 0 && <p className="aviso ok">{Number(sp.ligados) === 1 ? '1 egreso ligado' : `${Number(sp.ligados)} egresos ligados`} a su persona.</p>}

      <section className="kpis">
        <div className="kpi"><div className="et">Gastado en {nombreMes(mes)}</div><div className="va">{cop(delMes)}</div>
          <div className="de">{empresas.map(e => `${e} ${cop(suma(g => g.mes === mes && g.empresa === e))}`).join(' · ') || 'Sin egresos'}</div></div>
        <div className="kpi"><div className="et">En adelantos</div><div className="va">{cop(suma(g => g.mes === mes && g.tipo === 'adelanto'))}</div>
          <div className="de">Mes anterior, todo: {cop(anterior)}</div></div>
        <div className="kpi"><div className="et">Falta pagar hoy</div><div className="va">{cop(falta)}</div><div className="de">Con la quincena o el mes que va corriendo</div></div>
        <div className="kpi"><div className="et">Adelantado de más</div><div className={`va ${deMas > 0 ? 'neg' : ''}`}>{cop(deMas)}</div><div className="de">Dado por encima de lo ganado</div></div>
      </section>

      {elegida && <section className="caja">
        <h2>{elegida.nombre} <small>{sueldoTxt(elegida)} · <Link href={`/nomina?mes=${mes}`}>cerrar</Link></small></h2>
        {elegida.forma_pago === 'horas' && ctx.puede('horas') && <p className="muted">Sus días trabajados y su saldo están en <Link href={`/horas?persona=${elegida.id}`}>Horas trabajadas</Link>.</p>}
        <HojaSueldo p={elegida} enlaces={ctx.puede('libro')} />
      </section>}

      <section className="caja">
        <h2>Personal <small>toca un nombre para ver su historial</small></h2>
        {personas.length === 0 ? <Vacio>Nadie todavía. Agrega abajo a la primera persona.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Persona</th><th className="n">Adelantos del mes</th><th className="n">Pagos del mes</th><th className="n">Primas y extras</th><th className="n">Total del mes</th><th className="n">Le falta hoy</th></tr></thead>
            <tbody>{personas.map(p => {
              const t = tipo => suma(g => g.mes === mes && g.persona_id === p.id && (!tipo || g.tipo === tipo));
              return (
                <tr key={p.id} className={p.activo ? '' : 'muted'}>
                  <td className="t-tit"><Link href={`/nomina?mes=${mes}&persona=${p.id}`} className="link-editar"><b>{p.nombre}</b></Link><div className="muted">{sueldoTxt(p)}{p.activo ? '' : ' · inactivo'}</div></td>
                  <td className="n" data-label="Adelantos">{cop(t('adelanto'))}</td>
                  <td className="n" data-label="Pagos">{cop(t('pago'))}</td>
                  <td className="n" data-label="Primas">{cop(t('extra'))}</td>
                  <td className="n" data-label="Total">{cop(t())}</td>
                  <td className={`n t-mon ${p.falta < 0 ? 'neg' : ''}`}>{p.falta === null ? <span className="muted">—</span> : <b>{cop(p.falta)}</b>}{p.falta < 0 && <div className="muted">adelantado de más</div>}</td>
                </tr>);
            })}</tbody>
          </table></div>)}
        <p className="muted">Para darle plata a alguien, regístrala en el <Link href="/libro">Libro diario</Link>: al elegir la categoría de nómina aparece <b>¿A quién?</b></p>
      </section>

      {sueltos.length > 0 && <section className="caja" id="sin-persona">
        <h2>Egresos de nómina sin persona <small>{sueltos.length}{sueltos.length === 200 ? ' más recientes' : ''} · {cop(sueltos.reduce((s, m) => s + Number(m.monto), 0))}</small></h2>
        {activas.length === 0 ? <p className="muted">Agrega primero a las personas y aquí podrás decir de quién fue cada uno.</p> : <>
          <p className="muted">La app propone la persona cuando su nombre aparece en el motivo. Revisa, desmarca lo que no corresponda y guarda. Solo se anota de quién fue: no cambia valores, fechas ni cajas.</p>
          <FormAccion key={`${sp.t}${sueltos.length}`} action={ligarEgresos} boton="Ligar los marcados" className="" limpiar={false}>
            <input type="hidden" name="mes" value={mes} />
            <div className="tabla-cont"><table className="tarjetas">
              <thead><tr><th /><th>Fecha</th><th>Motivo</th><th className="n">Monto</th><th>¿De quién?</th><th>Es</th></tr></thead>
              <tbody>{sueltos.map(m => {
                const s = sugerirPersona(m.concepto, activas);
                const porHoras = activas.find(p => p.id === s)?.forma_pago === 'horas';
                return (
                  <tr key={m.id}>
                    <td><input type="checkbox" name="mov" value={m.id} defaultChecked={!!s && !porHoras} aria-label={`Ligar ${m.concepto}`} style={{ width: 'auto' }} /></td>
                    <td className="nw" data-label="Fecha">{fecha(m.fecha)}</td>
                    <td className="t-tit">{m.concepto}<div className="muted">{m.empresa}{porHoras ? ' · al ligarlo baja su saldo de horas: márcalo solo si ese pago no está ya en su historial' : ''}</div></td>
                    <td className="n t-mon">{cop(m.monto)}</td>
                    <td><select name={`persona_${m.id}`} defaultValue={s ?? ''} aria-label="Persona"><option value="">Elegir…</option>{activas.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></td>
                    <td><select name={`tipo_${m.id}`} defaultValue={sugerirTipo(m.concepto)} aria-label="Adelanto o pago"><option value="adelanto">Adelanto</option><option value="pago">Pago</option><option value="extra">Prima o extra</option></select></td>
                  </tr>);
              })}</tbody>
            </table></div>
          </FormAccion></>}
      </section>}

      {conGasto.length > 0 && <section className="caja">
        <h2>Gasto por mes <small>últimos seis meses</small></h2>
        <div className="tabla-cont"><table>
          <thead><tr><th>Persona</th>{meses.map(m => <th key={m} className="n">{nombreMes(m).slice(0, 3)} {m.slice(2, 4)}</th>)}</tr></thead>
          <tbody>{conGasto.map(p => (
            <tr key={p.id ?? 'x'}><td>{p.nombre}</td>{meses.map(m => { const v = suma(g => g.mes === m && g.persona_id === p.id); return <td key={m} className="n">{v ? cop(v) : <span className="muted">—</span>}</td>; })}</tr>))}
          </tbody>
          <tfoot><tr><td>Total</td>{meses.map(m => <td key={m} className="n">{cop(suma(g => g.mes === m))}</td>)}</tr></tfoot>
        </table></div>
      </section>}

      <div className="dos">
        <section className="caja">
          <h2>Agregar persona</h2>
          <FormAccion key={sp.t ?? 'n'} action={guardarPersonaNomina} boton="Agregar">
            <input type="hidden" name="mes" value={mes} />
            <label className="ancho">Nombre<input name="nombre" required placeholder="Como lo escribes en el Libro (ej. YOLMAN)" /></label>
            <CamposSueldo formas={FORMAS} nuevo />
          </FormAccion>
          <p className="muted"><b>Llevar la cuenta desde:</b> la primera quincena (o mes) que quieres controlar; vacío = la actual. Desde ese día se le suma el sueldo y se le descuenta todo lo que se le dé.
            Si no sabes el sueldo, elige “Sin sueldo definido”: solo se suma lo que se le entrega.</p>
        </section>
        <section className="caja">
          <h2>Corregir datos o sueldo</h2>
          {personas.length === 0 && <Vacio>Nadie todavía.</Vacio>}
          {personas.map(p => (
            <details key={p.id} className="mas-datos"><summary>{p.nombre} <span className="muted">· {sueldoTxt(p)}</span></summary>
              <FormAccion key={sp.t ?? 'n'} action={guardarPersonaNomina} limpiar={false}>
                <input type="hidden" name="mes" value={mes} />
                <input type="hidden" name="id" value={p.id} />
                <label>Nombre<input name="nombre" defaultValue={p.nombre} required /></label>
                <CamposSueldo formas={FORMAS} forma={p.forma_pago} sueldo={Number(p.sueldos.filter(x => Number(x.sueldo) > 0).at(-1)?.sueldo) || ''} />
                {ctx.puede('configuracion') && <label>Usuario con el que ve lo suyo<select name="usuario_id" defaultValue={p.usuario_id ?? ''}>
                  <option value="">Sin acceso</option>{usuarios.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></label>}
                <label className="casilla ancho"><input type="checkbox" name="activo" defaultChecked={p.activo} /><span>Trabaja aquí<small>Al desmarcarlo, su sueldo deja de contar desde la próxima quincena o mes.</small></span></label>
              </FormAccion>
            </details>))}
        </section>
      </div>
    </>
  );
}
