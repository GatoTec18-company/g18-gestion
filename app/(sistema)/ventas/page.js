import Link from 'next/link';
import { redirect } from 'next/navigation';
import { numeroInv } from '@/lib/inventarioMov';
import { anotaVendidos, CON_CAMBIO, CONTADO, FORMA_PAGO, numeroVenta } from '@/lib/ventasProductos';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { devolucionesDelMes } from '@/lib/devoluciones';
import { cop, fecha, nombreMes } from '@/lib/formato';
import { Encabezado, SelectorMes, Vacio } from '@/components/ui/Comunes';

const ETAPA = { por_confirmar: 'Por confirmar', esperando_pago: 'Esperando pago', por_facturar: 'Por aplicar en factura', cerrada: 'Cerrada', rechazada: 'Rechazada' };
const TONO = { por_confirmar: 'ambar', esperando_pago: 'azul', por_facturar: 'ambar', cerrada: 'verde', rechazada: 'rojo' };
const VISTAS = [['', 'Todas'], ['contado', 'De contado'], ['entidad', 'Las paga una entidad'], ['confirmar', 'Por confirmar'], ['devueltas', 'Cambios y devoluciones']];
const sirve = { '': () => true, contado: v => v.al_contado, entidad: v => !v.al_contado, confirmar: v => v.revision === 'pendiente', devueltas: () => false };

export default async function Ventas({ searchParams }) {
  const ctx = await requerir(searchParams);
  const registra = ctx.puede('ventas_registrar');
  const verTodas = ctx.puede('ventas_ver_todas');
  if (!registra && !verTodas) redirect('/sin-permiso');
  const { empresa, mes, mesInicio } = ctx;
  const e = empresa.id, vista = ctx.sp.ver in sirve ? ctx.sp.ver : '';
  // Compartido entre empresas: se ven las ventas de todas donde la persona tiene permiso
  const ids = [...new Set([...ctx.empresasCon('ventas_registrar'), ...ctx.empresasCon('ventas_ver_todas')])];
  const nombreEmpresa = Object.fromEntries(ctx.empresas.map(x => [x.id, x.nombre]));
  const varias = ids.length > 1;
  const ventas = await sql(`select v.id, v.empresa_id, v.fecha, v.numero, v.al_contado, v.anulada_en, v.numero_factura, v.total, v.producto, v.revision, v.nota_revision, ${CONTADO} contado, ${CON_CAMBIO} con_cambio, (select sum(r.total) from venta_devoluciones r where r.venta_id = v.id and r.anulada_en is null)::float8 devuelto,
           (select json_build_object('id', d.id, 'tipo', d.tipo, 'numero', d.numero) from inv_documentos d where d.venta_id = v.id and d.anulado_en is null) vendidos,
           t.nombre cliente, t.documento, em.nombre vendedor, coalesce(mr.nombre, '—') registro,
           (select max(c.etapa) from v_cuentas_por_cobrar c where c.venta_id = v.id) etapa,
           json_agg(json_build_object('forma', vp.forma, 'monto', vp.monto, 'cuenta', c.nombre, 'entidad', ef.nombre, 'referencia', vp.referencia) order by vp.monto desc) pagos
         from ventas v left join terceros t on t.id = v.cliente_id left join empleados em on em.id = v.vendedor_id
         left join lateral (select nombre from miembros where user_id = v.registrado_por limit 1) mr on true
         join venta_pagos vp on vp.venta_id = v.id left join cuentas c on c.id = vp.cuenta_id
         left join entidades_financiacion ef on ef.id = vp.entidad_id
         where v.empresa_id = any($1) and date_trunc('month', v.fecha) = $2::date and ($3 or v.registrado_por = $4)
         group by v.id, t.nombre, t.documento, em.nombre, mr.nombre order by v.fecha desc, v.creado_en desc`,
    [ids, mesInicio, verTodas, ctx.usuario.id]);
  const devs = await devolucionesDelMes(ids, mesInicio, verTodas ? null : ctx.usuario.id), devuelto = devs.filter(d => !d.anulada_en).reduce((s, d) => s + d.total, 0);
  const vivas = ventas.filter(v => v.revision !== 'rechazada'), sum = f => vivas.reduce((s, v) => s + f(v), 0);
  const lista = ventas.filter(sirve[vista]), total = sum(v => v.total), contado = sum(v => v.contado), conCambio = sum(v => v.con_cambio), porConfirmar = vivas.filter(v => v.revision === 'pendiente').length;

  return (
    <>
      <Encabezado titulo="Ventas" sub={`${varias ? 'Las dos empresas' : empresa.nombre} · ${nombreMes(mes)}${verTodas ? '' : ' · tus ventas'}`}>
        {registra && <Link href="/ventas/nueva" className="btn btn-link">Vender</Link>}
        <SelectorMes mes={mes} ruta="/ventas" />
      </Encabezado>
      <section className="kpis">
        <div className="kpi"><div className="et">Ventas registradas</div><div className="va">{cop(total)}</div><div className="de">{vivas.length} {vivas.length === 1 ? 'venta' : 'ventas'}{devuelto > 0 && <> · devolvieron <span className="neg">{cop(devuelto)}</span></>}</div></div>
        <div className="kpi"><div className="et">De contado</div><div className="va">{cop(contado)}</div><div className="de">Va en el total del día</div></div>
        <div className="kpi"><div className="et">Lo paga una entidad</div><div className="va">{cop(total - contado - conCambio)}</div><div className="de">{porConfirmar ? `${porConfirmar} por confirmar` : 'Nada por confirmar'}</div></div>
      </section>
      <section className="caja">
        <div className="filtros">{VISTAS.map(([k, t]) => <Link key={k} href={`/ventas?mes=${mes}${k && `&ver=${k}`}`} className={vista === k ? 'activo' : ''}>{t}</Link>)}</div>
        {vista === 'devueltas' ? (devs.length === 0 ? <Vacio>No hay cambios ni devoluciones en este mes. Se registran desde la venta: ábrela y toca «Cambio o devolución».</Vacio> : <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Fecha</th><th>N°</th><th>Qué devolvió</th><th>Cliente</th><th>Cómo se arregló</th><th className="n">Valor</th></tr></thead>
          <tbody>{devs.map(d => <tr key={d.id}><td className="nw" data-label="Fecha">{fecha(d.fecha)}</td><td className="nw" data-label="N°"><Link href={`/ventas/devolucion/${d.id}`}>{d.doc}</Link><div className="muted">de {d.venta_numero ? numeroVenta(d.venta_numero) : d.numero_factura ?? '—'}{varias && ` · ${d.empresa_corta}`}</div></td><td className="t-tit">{d.productos}<div className="muted">{d.motivo}</div></td><td data-label="Cliente">{d.cliente ?? 'Sin cliente'}</td>
            <td className="t-linea">{d.anulada_en ? <span className="chip rojo">Anulada</span> : [d.cambio_id && `Se llevó ${numeroVenta(d.cambio_numero)}`, d.reembolso > 0 && `Se le devolvió ${cop(d.reembolso)}`, d.descontado > 0 && 'Se descontó de lo que faltaba por cobrar'].filter(Boolean).join(' · ')}</td><td className="n t-mon">{cop(d.total)}</td></tr>)}</tbody></table></div>)
          : lista.length === 0 ? <Vacio>No hay ventas {vista ? 'de este tipo ' : 'registradas '}en este mes.{registra && <> <Link href="/ventas/nueva">Registrar una venta</Link></>}</Vacio> : (
          <div className="tabla-cont"><table className="tarjetas">
            <thead><tr><th>Fecha</th><th>Venta</th>{varias && <th>Empresa</th>}<th>Producto</th><th>Cliente</th><th>Vendedor</th><th>Forma de pago</th><th className="n">Total</th><th>Estado</th></tr></thead>
            <tbody>{lista.map(v => (
              <tr key={v.id}>
                <td className="nw" data-label="Fecha">{fecha(v.fecha)}</td>
                <td className="nw" data-label="Venta"><Link href={`/ventas/${v.id}`}>{v.numero ? numeroVenta(v.numero) : v.numero_factura ?? 'Ver'}</Link>{v.numero && v.numero_factura && <div className="muted">{v.numero_factura}</div>}</td>
                {varias && <td className="muted nw" data-label="Empresa">{nombreEmpresa[v.empresa_id]?.split(' ')[0]}</td>}
                <td className="t-tit prod">{v.producto ?? <span className="muted">—</span>}{!v.numero && (v.vendidos ? <div><Link className="muted" href={`/ventas/productos?dia=${v.fecha}`}>✓ {numeroInv(v.vendidos)}</Link></div>
                  : v.revision !== 'rechazada' && anotaVendidos(ctx) && v.empresa_id === e && <div><Link href={`/ventas/productos?venta=${v.id}`}>Descontar del inventario</Link></div>)}</td>
                <td data-label="Cliente">{v.cliente ?? <span className="muted">Sin cliente</span>}{v.documento && <div className="muted">CC {v.documento}</div>}</td>
                <td data-label="Vendedor">{v.vendedor ?? '—'}{verTodas && <div className="muted">registró: {v.registro}</div>}</td>
                <td className="t-linea" data-label="Forma de pago">{v.pagos.map((p, i) => <div key={i}>{FORMA_PAGO[p.forma]} {(p.entidad ?? (p.forma !== 'efectivo' && p.cuenta)) && <span className="muted">({p.entidad ?? p.cuenta})</span>}
                  {v.pagos.length > 1 && <> · {cop(p.monto)}</>}{p.referencia && <div className="muted">Ref. {p.referencia}</div>}</div>)}</td>
                <td className="n" data-label="Total"><b className={v.revision === 'rechazada' ? 'muted' : ''}>{cop(v.total)}</b></td>
                <td className="t-mon">{v.anulada_en ? <span className="chip rojo">Anulada</span> : v.al_contado ? <span className="chip verde">Pagada</span> : v.etapa ? <span className={`chip ${TONO[v.etapa]}`}>{ETAPA[v.etapa]}</span> : <span className="muted">—</span>}
                  {v.devuelto > 0 && <div className="muted">Devolvió {cop(v.devuelto)}</div>}
                  {v.revision === 'rechazada' && v.nota_revision && <div className="muted">{v.nota_revision}</div>}</td>
              </tr>))}
            </tbody>
          </table></div>)}
        <p className="muted">Lo pagado de contado no se suma a la caja desde aquí: va en el total del día del Libro diario. Si un día no se registró cada venta, ese total sigue siendo el que cuenta.</p>
      </section>
    </>
  );
}
