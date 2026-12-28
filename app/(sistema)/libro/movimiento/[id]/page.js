import Link from 'next/link';
import Comprobantes from '@/components/ui/Comprobantes';
import { notFound } from 'next/navigation';
import { sql, uno } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { cop, fecha } from '@/lib/formato';
import { Encabezado } from '@/components/ui/Comunes';
import CampoPagoCredito from '@/components/formularios/CampoPagoCredito';
import CampoCategoria from '@/components/formularios/CampoCategoria';
import { personasNomina } from '@/lib/nomina';
import FormAccion from '@/components/formularios/FormAccion';
import { anularMovimiento, editarMovimiento } from '@/servidor/libro';

export default async function EditarMovimiento({ params, searchParams }) {
  const { id } = await params;
  const ctx = await requerir(searchParams, 'libro');
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const e = ctx.empresa.id;
  const m = await uno(`select m.*, (select 1 from cierres_mes c where c.empresa_id = m.empresa_id and c.mes = date_trunc('month', m.fecha)::date) cerrado, (select id from venta_devoluciones where movimiento_id = m.id) devolucion, (m.clase = 'traslado' or exists (select 1 from cuadres_caja where ajuste_id = m.id)) de_caja
                       from movimientos m where m.id = $1 and m.empresa_id = $2`, [id, e]);
  if (!m) notFound();
  const [cuentas, bolsillos, categorias, proveedores, gastosFijos, creditos, adjuntos, historial, personas] = await Promise.all([
    sql(`select id, nombre from cuentas where empresa_id = $1 and (activa or id = $2) order by tipo, nombre`, [e, m.cuenta_id]),
    sql('select id, codigo, nombre from bolsillos where empresa_id = $1 order by orden', [e]),
    sql('select id, nombre, tipo from categorias_gasto where empresa_id = $1 and (activa or id = $2) order by nombre', [e, m.categoria_id]),
    sql(`select t.id, t.nombre || case when t.empresa_id <> $1 then ' (de ' || split_part(x.nombre, ' ', 1) || ')' else '' end nombre
         from terceros t join empresas x on x.id = t.empresa_id
         where t.empresa_id = any($2) and t.es_proveedor and not t.proveedor_archivado order by t.empresa_id <> $1, t.nombre`, [e, ctx.empresas.map(x => x.id)]),
    sql('select id, concepto from gastos_fijos where empresa_id = $1 or compartido or id = $2 order by concepto', [e, m.gasto_fijo_id]),
    sql(`select c.id, c.entidad || coalesce(' · ' || c.descripcion, '') || case when c.empresa_id <> $1 then ' (de ' || split_part(e.nombre, ' ', 1) || ')' else '' end nombre,
           s.saldo, c.tasa, c.tasa_periodo from creditos c join v_creditos s on s.id = c.id join empresas e on e.id = c.empresa_id
         where c.empresa_id = any($2) and (c.activo or c.id = $3) order by c.empresa_id <> $1, c.entidad`, [e, ctx.empresas.map(x => x.id), m.credito_id]),
    sql(`select id, nombre, tipo from comprobantes where movimiento_id = $1 order by creado_en`, [id]),
    sql(`select a.accion, a.fecha, coalesce(mi.nombre, 'sistema') quien from auditoria a
         left join lateral (select nombre from miembros where user_id = a.usuario limit 1) mi on true
         where a.tabla = 'movimientos' and a.registro_id = $1 order by a.fecha`, [id]),
    personasNomina(m.persona_horas_id),
  ]);
  const volver = `/libro?mes=${String(m.fecha).slice(0, 7)}`;
  const egreso = m.tipo === 'egreso';
  const bloqueado = m.cerrado || m.venta_pago_id || m.devolucion || m.clase === 'prestamo' || m.de_caja;

  return (
    <>
      <Encabezado titulo={`Corregir ${egreso ? 'egreso' : 'ingreso'}`} sub={`${m.concepto} · ${cop(m.monto)} · ${fecha(m.fecha)}`}>
        <Link href={volver} className="btn-sec btn-link">Volver al libro</Link>
      </Encabezado>
      <section className="caja">
        <h2>Comprobantes <small>foto de la factura, transferencia o recibo</small></h2>
        <Comprobantes destino="movimiento" id={m.id} lista={adjuntos} />
      </section>
      {bloqueado ? (
        <section className="caja"><p>{m.cerrado ? 'Este movimiento es de un mes ya cerrado: no se puede cambiar. Si es necesario, el administrador debe reabrir el mes en Cierre de mes.'
          : m.clase === 'prestamo' ? <>Este movimiento es de un préstamo: se corrige o anula desde <Link href="/prestamos">Préstamos</Link>.</>
          : m.de_caja ? <>{m.clase === 'traslado' ? 'Esta plata se pasó entre cuentas: se anula' : 'Este ajuste salió de un conteo: se quita'} desde <Link href={m.clase === 'traslado' ? '/caja' : `/caja/${m.cuenta_id}`}>Caja y bancos</Link>.</>
          : m.devolucion ? <>Esta plata se le devolvió a un cliente: se anula desde <Link href={`/ventas/devolucion/${m.devolucion}`}>la devolución</Link>.</>
          : 'Este movimiento viene de una venta: se corrige desde la venta.'}</p></section>
      ) : (
        <div className="dos">
          <section className="caja">
            <h2>Datos</h2>
            <FormAccion action={editarMovimiento} boton="Guardar corrección" limpiar={false}>
              <input type="hidden" name="id" value={m.id} /><input type="hidden" name="tipo" value={m.tipo} />
              <label>Fecha<input type="date" name="fecha" defaultValue={m.fecha} required /></label>
              <label>Monto<input name="monto" inputMode="numeric" defaultValue={m.monto} required /></label>
              <label>Cuenta<select name="cuenta_id" defaultValue={m.cuenta_id}>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
              <label className="ancho">Motivo<input name="concepto" defaultValue={m.concepto} required /></label>
              <label>Bolsillo<select name="bolsillo_id" defaultValue={m.bolsillo_id ?? ''} required={egreso}>
                {!egreso && <option value="">Repartir 75/10/10/5</option>}
                {bolsillos.map(b => <option key={b.id} value={b.id}>{b.codigo} · {b.nombre}</option>)}</select></label>
              {egreso && <>
                <CampoCategoria categorias={categorias} personas={personas} inicial={m.categoria_id ?? ''} persona={m.persona_horas_id ?? ''} tipo={m.nomina_tipo ?? (m.persona_horas_id ? 'pago' : '')} />
                <label>Proveedor<select name="tercero_id" defaultValue={m.tercero_id ?? ''}>
                  <option value="">—</option>{proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
                <label>Gasto fijo<select name="gasto_fijo_id" defaultValue={m.gasto_fijo_id ?? ''}>
                  <option value="">—</option>{gastosFijos.map(g => <option key={g.id} value={g.id}>{g.concepto}</option>)}</select></label>
                <CampoPagoCredito creditos={creditos} inicial={m.credito_id ?? ''} interesInicial={m.interes ?? ''} />
              </>}
            </FormAccion>
          </section>
          <section className="caja">
            <h2>Anular</h2>
            <p className="muted">Si este registro está repetido o fue un error, anúlalo: deja de contar en la caja y los bolsillos. Queda guardado en el historial quién lo anuló y cuándo.</p>
            <FormAccion action={anularMovimiento} boton="Anular este registro" className="mini" limpiar={false}
              confirmar={`¿Anular "${m.concepto}" por ${cop(m.monto)}? Esta acción no se puede deshacer desde la app.`}>
              <input type="hidden" name="id" value={m.id} />
            </FormAccion>
            <h3 className="subt">Historial</h3>
            {historial.length === 0 ? <p className="muted">Importado de la hoja, sin cambios.</p> : historial.map((h, i) => (
              <p key={i} className="muted" style={{ margin: '0 0 4px' }}>
                {h.accion === 'INSERT' ? 'Creado' : h.accion === 'UPDATE' ? 'Corregido' : 'Anulado'} por {h.quien} · {new Date(h.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}
              </p>))}
          </section>
        </div>
      )}
    </>
  );
}
