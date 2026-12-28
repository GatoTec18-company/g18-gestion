import Icono from '@/components/ui/Icono';
import Link from 'next/link';
import Acciones from '@/components/ui/Acciones';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha, nombreMes } from '@/lib/formato';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { agregarCargo, anularCargo, guardarCredito } from '@/servidor/creditos';

const TIPO = { credito: 'Crédito', tarjeta: 'Tarjeta de crédito', prestamo: 'Préstamo', otro: 'Otro' };
const DESTINO = { mercancia: 'Mercancía para vender', pedido_cliente: 'Pedido de cliente', activos: 'Equipos / activos', otro: 'Otro' };

function CamposCredito({ c = {} }) {
  return <>
    <label>Banco o entidad<input name="entidad" defaultValue={c.entidad ?? ''} required placeholder="Ej. Banco Agrario" /></label>
    <label>Tipo<select name="tipo" defaultValue={c.tipo ?? 'credito'}>{Object.entries(TIPO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
    <label>Descripción<input name="descripcion" defaultValue={c.descripcion ?? ''} placeholder="Ej. Crédito de libre inversión" /></label>
    <label>Lo que se debía<input name="saldo_inicial" defaultValue={c.saldo_inicial ?? ''} inputMode="numeric" required placeholder="Saldo pendiente ese día" /></label>
    <label>A la fecha<input type="date" name="fecha_inicial" defaultValue={c.fecha_inicial ?? ''} required /></label>
    <label>Cuota mensual<input name="cuota" defaultValue={c.cuota ?? ''} inputMode="numeric" placeholder="Opcional" /></label>
    <label>Día de pago<input name="dia_pago" defaultValue={c.dia_pago ?? ''} inputMode="numeric" placeholder="Ej. 15" /></label>
    <label>Tasa de interés (opcional)<input name="tasa" defaultValue={c.tasa ?? ''} inputMode="decimal" placeholder="Ej. 2,1" /></label>
    <label>La tasa es<select name="tasa_periodo" defaultValue={c.tasa_periodo ?? 'mensual'}>
      <option value="mensual">% mensual</option><option value="anual">% efectivo anual (E.A.)</option></select></label>
    <label className="casilla ancho" style={{ flexDirection: 'row' }}><input type="checkbox" name="cuota_variable" defaultChecked={c.cuota_variable} />
      <span>La cuota cambia cada mes<small>La cuota de arriba es aproximada (ej. unos $700.000): el mes queda al día con cualquier pago, aunque sea $695.000.</small></span></label>
    <p className="muted ancho" style={{ margin: 0 }}>
      <b>Lo que se debía</b> es el saldo pendiente en la fecha de <b>A la fecha</b> (no lo que prestaron al principio): desde ese día la app lleva la cuenta.
      Ej. sacaron $20.000.000 hace un año y hoy deben $12.500.000 → pones $12.500.000 y la fecha de hoy. Si el crédito empieza hoy, pones el valor completo.
      Registra en el Libro diario solo los pagos <b>después</b> de esa fecha (los de antes ya están descontados).
      <b> Cuota mensual</b> y <b>día de pago</b> (el día del mes en que vence) sirven para avisar si la cuota del mes está pendiente.
      Con la <b>tasa</b>, al registrar un pago la app sugiere cuánto fue interés.</p>
  </>;
}

export default async function Creditos({ searchParams }) {
  const ctx = await requerir(searchParams, 'creditos');
  const { empresa, mes, mesInicio, sp } = ctx;
  // Los créditos son del negocio: se ven los de las dos empresas (cada uno dice de cuál es)
  const ids = ctx.empresasCon('creditos');
  const varias = ids.length > 1;
  const hoy = hoyCol();
  const [creditos, pagosMes, cargos, pagos] = await Promise.all([
    sql(`select v.*, split_part(e.nombre, ' ', 1) empresa_corta from v_creditos v join empresas e on e.id = v.empresa_id
         where v.empresa_id = any($1) order by v.activo desc, v.saldo desc`, [ids]),
    // los pagos pueden salir de cualquiera de las dos empresas
    sql(`select m.credito_id, sum(m.monto) pagado from movimientos m join creditos cr on cr.id = m.credito_id
         where cr.empresa_id = any($1) and m.tipo = 'egreso' and date_trunc('month', m.fecha) = $2::date group by 1`, [ids, mesInicio]),
    sql(`select g.*, cr.entidad from credito_cargos g join creditos cr on cr.id = g.credito_id where cr.empresa_id = any($1) order by g.fecha desc limit 40`, [ids]),
    sql(`select m.id, m.fecha, m.concepto, m.monto, m.interes, cr.entidad, m.empresa_id <> $2 otra, split_part(em.nombre, ' ', 1) pago_desde
         from movimientos m join creditos cr on cr.id = m.credito_id join empresas em on em.id = m.empresa_id
         where cr.empresa_id = any($1) and m.tipo = 'egreso' order by m.fecha desc limit 40`, [ids, empresa.id]),
  ]);
  const editando = creditos.find(c => c.id === sp?.editar);
  const pagadoMes = id => pagosMes.find(p => p.credito_id === id)?.pagado ?? 0;
  const activos = creditos.filter(c => c.activo);
  const deuda = activos.reduce((s, c) => s + Math.max(0, c.saldo), 0);
  const cuotas = activos.reduce((s, c) => s + (c.cuota ?? 0), 0);
  const pagadoEsteMes = pagosMes.reduce((s, p) => s + p.pagado, 0);

  return (
    <>
      <Encabezado titulo="Créditos y bancos" sub={`${varias ? 'G18 y Gatotec' : empresa.nombre} · lo que se debe a bancos, tarjetas y préstamos`}>
        <Acciones excel="/api/exportar?tipo=creditos" />
      </Encabezado>

      <section className="kpis">
        <div className="kpi"><div className="et">Deuda con bancos</div><div className={`va ${deuda > 0 ? 'neg' : ''}`}>{cop(deuda)}</div>
          <div className="de">{activos.length} créditos activos</div></div>
        <div className="kpi"><div className="et">Cuotas al mes</div><div className="va">{cop(cuotas)}</div></div>
        <div className="kpi"><div className="et">Pagado en {nombreMes(mes)}</div><div className="va">{cop(pagadoEsteMes)}</div>
          <div className="barra"><div style={{ width: `${cuotas ? Math.min(100, (pagadoEsteMes / cuotas) * 100) : 0}%` }} /></div></div>
      </section>

      <section className="caja">
        <h2>Créditos</h2>
        {creditos.length === 0 ? <Vacio>Todavía no hay créditos registrados. Agrega abajo el primero (por ejemplo, el del Banco Agrario).</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Entidad</th><th>Tipo</th><th className="n">Debía</th><th className="n">+ Cargos</th><th className="n">− Capital pagado</th>
              <th className="n">Saldo</th><th className="n">Cuota</th><th>Paga el</th><th className="n">Pagado este mes</th></tr></thead>
            <tbody>{creditos.map(c => {
              const pm = pagadoMes(c.id);
              const venceDia = c.dia_pago ? `${mes}-${String(Math.min(c.dia_pago, 28)).padStart(2, '0')}` : null;
              return (
                <tr key={c.id} className={c.activo ? '' : 'muted'}>
                  <td className="t-tit"><b>{c.entidad}</b>{c.descripcion && <div className="muted">{c.descripcion}</div>}
                    {varias && <div className="muted">de {c.empresa_corta}</div>}
                    <Link href={`/creditos?editar=${c.id}#editar`} className="btn-sec btn-link mini" scroll={false}><Icono n="editar" /> Editar</Link></td>
                  <td className="muted">{TIPO[c.tipo]}</td>
                  <td className="n" data-label="Debía">{cop(c.saldo_inicial)}<div className="muted">{fecha(c.fecha_inicial)}</div></td>
                  <td className="n" data-label="+ Cargos">{cop(c.cargos)}</td><td className="n" data-label="− Capital">{cop(c.pagado)}{c.intereses > 0 && <div className="muted">+ {cop(c.intereses)} intereses</div>}</td>
                  <td className={`n t-mon ${c.saldo > 0 ? 'neg' : ''}`}><b>{cop(c.saldo)}</b></td>
                  <td className="n" data-label="Cuota">{c.cuota_variable && c.cuota ? '≈ ' : ''}{cop(c.cuota)}
                    {c.tasa != null && <div className="muted">{String(c.tasa).replace('.', ',')} % {c.tasa_periodo === 'anual' ? 'E.A.' : 'mes'}</div>}</td>
                  <td data-label="Paga el">{c.dia_pago ? `día ${c.dia_pago}` : '—'}</td>
                  <td className="n" data-label="Este mes">{cop(pm)}{c.cuota > 0 && c.activo && ((c.cuota_variable ? pm > 0 : pm >= c.cuota) ? <div className="pos">al día</div>
                    : venceDia && venceDia < hoy ? <div className="neg">pendiente</div> : <div className="muted">por pagar</div>)}</td>
                </tr>);
            })}</tbody>
          </table></div>)}
        <p className="muted">Los <b>pagos</b> se registran en el Libro diario como egreso (categoría “Deuda y financieros”), eligiendo el crédito en “Proveedor, gasto fijo o crédito”,
          y ahí mismo <b>cuánto fue de intereses</b>: solo el capital baja la deuda. Un pago puede salir de cualquiera de las dos empresas: elige el crédito desde el Libro diario de la que pagó.</p>
      </section>

      {editando && (
        <section className="caja" id="editar">
          <h2>Editar crédito · {editando.entidad}{editando.descripcion ? ` · ${editando.descripcion}` : ''} <small><Link href="/creditos">cerrar</Link></small></h2>
          <FormAccion key={editando.id} action={guardarCredito} boton="Guardar cambios" limpiar={false}>
            <input type="hidden" name="id" value={editando.id} /><CamposCredito c={editando} />
            <label className="casilla"><input type="checkbox" name="activo" defaultChecked={editando.activo} /> <span>Activo<small>Desactívalo cuando quede pagado.</small></span></label>
          </FormAccion>
        </section>)}

      <div className="dos">
        <section className="caja">
          <h2>Registrar crédito o deuda</h2>
          <FormAccion action={guardarCredito} boton="Registrar">
            {varias && <label>¿De qué empresa es?<select name="empresa_id" defaultValue={empresa.id}>
              {ctx.empresas.filter(x => ids.includes(x.id)).map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>}
            <CamposCredito c={{ fecha_inicial: `${mes}-01` }} /></FormAccion>
          {creditos.length > 0 && <p className="muted">Para cambiar un crédito que ya existe (cuota, tasa, “la cuota cambia cada mes”…), toca <b><Icono n="editar" /> Editar</b> en la tabla de arriba.</p>}
        </section>
        <section className="caja">
          <h2>Aumentó la deuda</h2>
          <p className="muted" style={{ marginTop: 0 }}>Compras con la tarjeta de crédito, un nuevo desembolso o intereses cobrados.</p>
          {creditos.length === 0 ? <Vacio>Primero registra un crédito.</Vacio> : (
            <FormAccion action={agregarCargo} boton="Registrar">
              <label>Crédito<select name="credito_id" required>{activos.map(c => <option key={c.id} value={c.id}>{c.entidad}{c.descripcion ? ` · ${c.descripcion}` : ''}{varias ? ` (de ${c.empresa_corta})` : ''}</option>)}</select></label>
              <label>Fecha<input type="date" name="fecha" defaultValue={hoy} required /></label>
              <label>Valor<input name="monto" inputMode="numeric" required /></label>
              <label>¿Para qué fue?<select name="destino" defaultValue="mercancia">{Object.entries(DESTINO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
              <label className="ancho">Concepto<input name="concepto" required placeholder="Ej. Compra de 3 portátiles con la tarjeta" /></label>
            </FormAccion>)}
        </section>
      </div>

      <div className="dos">
        <section className="caja">
          <h2>Últimos pagos a créditos</h2>
          {pagos.length === 0 ? <Vacio>Sin pagos ligados a créditos.</Vacio> : (
            <div className="tabla-cont"><table className="tarjetas">
              <thead><tr><th>Fecha</th><th>Crédito</th><th>Concepto</th><th className="n">Monto</th><th className="n">Intereses</th></tr></thead>
              <tbody>{pagos.map(p => (
                <tr key={p.id}><td data-label="Fecha">{fecha(p.fecha)}</td><td className="t-tit">{p.entidad}</td><td className="t-linea">{p.otra ? <>{p.concepto}<span className="muted"> · pagó {p.pago_desde}</span></> : <Link href={`/libro/movimiento/${p.id}`} className="link-editar">{p.concepto}</Link>}</td><td className="n t-mon">{cop(p.monto)}</td>
                  <td className="n" data-label="Intereses">{p.interes == null ? <span className="muted">sin dato</span> : cop(p.interes)}</td></tr>))}
              </tbody>
            </table></div>)}
        </section>
        <section className="caja">
          <h2>Últimos aumentos de deuda</h2>
          {cargos.length === 0 ? <Vacio>Sin aumentos registrados.</Vacio> : (
            <div className="tabla-cont"><table className="tarjetas">
              <thead><tr><th>Fecha</th><th>Crédito</th><th>Concepto</th><th className="n">Valor</th><th /></tr></thead>
              <tbody>{cargos.map(g => (
                <tr key={g.id}><td data-label="Fecha">{fecha(g.fecha)}</td><td className="t-tit">{g.entidad}</td><td className="t-linea">{g.concepto}<span className="muted"> · {DESTINO[g.destino]}</span></td><td className="n t-mon">{cop(g.monto)}</td>
                  <td className="t-acc"><FormAccion action={anularCargo} boton="Anular" className="mini" limpiar={false} confirmar="¿Anular este registro?">
                    <input type="hidden" name="cargo_id" value={g.id} /></FormAccion></td></tr>))}
              </tbody>
            </table></div>)}
        </section>
      </div>
    </>
  );
}
