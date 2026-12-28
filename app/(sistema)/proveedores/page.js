import Link from 'next/link';
import Acciones from '@/components/ui/Acciones';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { DESTINO, estadoFactura, facturasConPendiente, numeroCompra, pagosSinProveedor, proveedoresConSaldo } from '@/lib/proveedores';
import { Chip, Encabezado, Vacio } from '@/components/ui/Comunes';

export default async function Proveedores({ searchParams }) {
  const ctx = await requerir(searchParams, 'proveedores');
  const { empresa, sp, puede } = ctx, hoy = hoyCol();
  // Los proveedores son del negocio: se ven los de las dos empresas (cada uno dice de cuál es)
  const ids = ctx.empresasCon('proveedores'), varias = ids.length > 1;
  const [todos, facturas, pagos, sinProv] = await Promise.all([proveedoresConSaldo(ids), facturasConPendiente(ids),
    sql(`select m.id, m.fecha, m.concepto, m.monto, m.tercero_id, t.nombre proveedor, c.nombre cuenta, split_part(pa.nombre, ' ', 1) pago, m.empresa_id <> t.empresa_id cruzado
         from movimientos m join terceros t on t.id = m.tercero_id join cuentas c on c.id = m.cuenta_id join empresas pa on pa.id = m.empresa_id
         where (m.empresa_id = any($1) or t.empresa_id = any($1)) and m.tipo = 'egreso' and t.es_proveedor order by m.fecha desc limit 30`, [ids]),
    pagosSinProveedor(ids.filter(e => ctx.empresasCon('libro').includes(e)))]);
  const provs = todos.filter(p => p.facturado > 0 || p.pagado > 0 || p.cupo_credito > 0).sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre));
  const estado = f => estadoFactura(f, hoy), pendientes = facturas.filter(f => f.pendiente > 0), directos = sinProv.filter(m => m.directo);
  const deuda = provs.reduce((s, p) => s + Math.max(0, p.saldo), 0);
  const vencido = pendientes.filter(f => estado(f) === 'Vencida').reduce((s, f) => s + f.pendiente, 0);
  const verTodas = sp.ver === 'todas';

  return (
    <>
      <Encabezado titulo="Proveedores" sub={`${varias ? 'G18 y Gatotec' : empresa.nombre} · lo que se debe, lo que se paga y el cupo`}>
        <Link href="/compras/nueva" className="btn btn-link">Registrar compra</Link>
        <Link href="/proveedores/al-dia" className="btn-sec btn-link">Poner al día</Link>
        {puede('configuracion') && <Link href="/configuracion/proveedores" className="btn-sec btn-link">Agregar o eliminar</Link>}
        <Acciones excel="/api/exportar?tipo=proveedores" />
      </Encabezado>

      <section className="kpis">
        <div className="kpi"><div className="et">Deuda con proveedores</div><div className={`va ${deuda > 0 ? 'neg' : ''}`}>{cop(deuda)}</div>
          <div className="de">{pendientes.length === 1 ? '1 factura pendiente' : `${pendientes.length} facturas pendientes`}</div></div>
        <div className="kpi"><div className="et">Vencido</div><div className={`va ${vencido > 0 ? 'neg' : ''}`}>{cop(vencido)}</div></div>
        <div className="kpi"><div className="et">Pagos sin proveedor</div><div className="va">{directos.length}</div>
          <div className="de">{directos.length ? <Link href="/proveedores/al-dia">Decir a quién fueron</Link> : 'Todo al día'}</div></div>
      </section>

      <section className="caja">
        <h2>Cuenta de cada proveedor <small>toca uno para ver sus compras o pagarle</small></h2>
        {provs.length === 0 ? <Vacio>Sin movimientos con proveedores.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Proveedor</th><th className="n">Comprado</th><th className="n">Pagado</th><th className="n">Se le debe</th><th className="n">Cupo libre</th></tr></thead>
            <tbody>{provs.map(p => (
              <tr key={p.proveedor_id}>
                <td className="t-tit"><Link href={`/proveedores/${p.proveedor_id}`}><b>{p.nombre}</b></Link>{varias && <span className="muted"> · de {p.empresa_corta}</span>}{p.cupo_credito > 0 && <div className="muted">cupo {cop(p.cupo_credito)}</div>}</td>
                <td className="n" data-label="Comprado">{cop(p.facturado)}</td><td className="n" data-label="Pagado">{cop(p.pagado)}</td>
                <td className={`n t-mon ${p.saldo > 0 ? 'neg' : ''}`}>{p.saldo < 0 ? <><b>{cop(0)}</b><div className="muted">{cop(-p.saldo)} pagados sin compra registrada</div></> : <b>{cop(p.saldo)}</b>}</td>
                <td className="n" data-label="Cupo libre">{p.cupo_credito > 0 ? cop(Math.min(p.cupo_credito, p.cupo_disponible)) : '—'}</td>
              </tr>))}
            </tbody>
          </table></div>)}
      </section>

      <section className="caja">
        <h2>Compras a proveedores <small>{verTodas ? 'todas' : 'pendientes'}</small></h2>
        <div className="filtros">
          <Link href="/proveedores" className={!verTodas ? 'activo' : ''}>Pendientes ({pendientes.length})</Link>
          <Link href="/proveedores?ver=todas" className={verTodas ? 'activo' : ''}>Todas ({facturas.length})</Link>
        </div>
        {(verTodas ? facturas : pendientes).length === 0 ? <Vacio>No hay compras {verTodas ? '' : 'pendientes'}.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Fecha</th><th>Proveedor</th><th>Compra</th><th>Para</th><th>Vence</th><th className="n">Valor</th><th className="n">Pendiente</th><th>Estado</th></tr></thead>
            <tbody>{(verTodas ? facturas : pendientes).map(f => (
              <tr key={f.id}>
                <td className="nw" data-label="Fecha">{fecha(f.fecha)}</td><td className="t-tit"><b>{f.proveedor}</b>{varias && <div className="muted">de {f.empresa_corta}</div>}</td><td data-label="Compra">{f.corte ? '—' : <Link href={`/proveedores/compra/${f.id}`}>{f.numero_compra ? numeroCompra(f.numero_compra) : f.numero ?? 'Ver'}</Link>}{f.numero_compra && f.numero && <div className="muted">factura {f.numero}</div>}{f.observaciones && <div className="muted">{f.observaciones}</div>}</td>
                <td className="muted">{DESTINO[f.destino]}</td><td className="nw" data-label="Vence">{fecha(f.fecha_vencimiento)}</td>
                <td className="n t-mon">{cop(f.monto)}</td><td className="n" data-label="Debe">{cop(f.pendiente)}</td><td><Chip>{estado(f)}</Chip></td>
              </tr>))}
            </tbody>
          </table></div>)}
      </section>

      <section className="caja">
        <h2>Últimos pagos a proveedores</h2>
        {pagos.length === 0 ? <Vacio>Sin pagos.</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Fecha</th><th>Proveedor</th><th>Concepto</th><th className="n">Monto</th></tr></thead>
            <tbody>{pagos.map(p => (
              <tr key={p.id}><td data-label="Fecha">{fecha(p.fecha)}</td><td className="t-tit"><Link href={`/proveedores/${p.tercero_id}`}>{p.proveedor}</Link></td><td className="t-linea">{p.concepto}<span className="muted"> · {p.cuenta}{p.cruzado ? ` · pagó ${p.pago}` : ''}</span></td><td className="n t-mon">{cop(p.monto)}</td></tr>))}
            </tbody>
          </table></div>)}
      </section>
    </>
  );
}
