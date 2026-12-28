import { anotaVendidos, veVendidos } from '@/lib/ventasProductos';
import { bodega, puedeVerInventario } from '@/lib/inventario';
import Link from 'next/link';
import { sql, uno } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { cop, fecha, nombreMes } from '@/lib/formato';
import { Encabezado } from '@/components/ui/Comunes';
import Icono from '@/components/ui/Icono';
import { Anillo, DistribucionGastos, VentasMensuales, VentasYFlujo } from '@/components/ui/Graficos';
import ListaAlertas from '@/components/ui/ListaAlertas';
import { alertasRapidas } from '@/lib/alertas';
import { metaConjunta, veTodasLasEmpresas } from '@/lib/metaConjunta';
import { actividad, agrupar, detalleCartera, leerPeriodo, masDias, masVendidos, mercanciaEnTiendas, perdidas, PERIODOS, porCobrar, serieDiaria, sumar } from '@/lib/tablero';

const Cab = ({ icono, titulo, children }) => <div className="caja-cab"><span className="ico-caja"><Icono n={icono} /></span><div><h2>{titulo}</h2>{children && <p>{children}</p>}</div></div>;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const corta = f => `${+f.slice(8)} ${MESES[+f.slice(5, 7) - 1]}`;
const pct = x => `${Math.round(x * 100)} %`;

// Nombre del período y con qué se compara
function nombres(p) {
  const rango = (a, b) => (a === b ? corta(a) : `${corta(a)} al ${corta(b)}`);
  const titulo = p.tipo === 'dia' ? `${corta(p.desde)} ${p.desde.slice(0, 4)}` : p.tipo === 'semana' ? rango(p.desde, p.hasta)
    : p.tipo === 'mes' ? nombreMes(p.desde.slice(0, 7)) : p.desde.slice(0, 4);
  return { titulo, contra: rango(p.antesDesde, p.antesHasta) };
}

// Cambio contra los mismos días del período anterior. bueno: si subir es buena noticia
function Delta({ ahora, antes, bueno = true, contra, parcial }) {
  if (parcial) return <div className="de">Sin comparación: el libro empezó el {corta(parcial)}</div>;
  if (!(antes > 0)) return <div className="de">Sin datos anteriores para comparar</div>;
  const p = Math.round(((ahora - antes) / antes) * 100);
  return <div className="de"><span className={`delta ${p === 0 ? '' : (p > 0) === bueno ? 'pos' : 'neg'}`}>{p > 0 ? '▲' : p < 0 ? '▼' : '='} {Math.abs(p)} %</span> contra {contra}</div>;
}
// Tarjeta de indicador. medida: qué parte (0 a 1) y qué significa
function Indicador({ titulo, que, icono, color, valor, medida, children }) {
  return (
    <div className="kpi indicador" style={{ '--c': color }}>
      <div className="kpi-cab"><div className="et"><b>{titulo}</b>{que}</div><span className="ico-caja"><Icono n={icono} /></span></div>
      <div className="va">{valor}</div>
      {medida && <><div className="medida" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, medida[0] * 100))}%` }} /></div><div className="de">{medida[1]}</div></>}
      {children}
    </div>
  );
}
function Actividad({ icono, titulo, sub, href, filas, vacio, className = '' }) {
  return (
    <section className={`caja ${className}`}>
      <Cab icono={icono} titulo={titulo}>{sub}{href && <> <Link href={href}>Ver todo</Link></>}</Cab>
      {filas.length === 0 ? <p className="vacio">{vacio}</p> : (
        <ul className="actividad">{filas.map((x, i) => (
          <li key={i}><span className="fe">{corta(x.fecha)}</span>
            <span className="tx">{x.href ? <Link href={x.href}>{x.texto}</Link> : x.texto}<small>{x.detalle}</small></span>
            <b className={x.signo > 0 ? 'pos' : ''}>{x.signo ? (x.signo > 0 ? '+' : '−') : ''}{cop(x.monto)}</b></li>))}</ul>)}
    </section>
  );
}

export default async function Panel({ searchParams }) {
  const ctx = await requerir(searchParams, 'panel');
  const { empresa, sp } = ctx, e = empresa.id;
  const p = leerPeriodo(sp), P = nombres(p);
  const mes = p.corte.slice(0, 7), mesInicio = `${mes}-01`;
  const verCostos = ctx.puede('pedidos_costos'), verLibro = ctx.puede('libro');
  // Una sola lectura: 12 meses hasta el final del período (y el período con el que se compara)
  const inicio = [`${+p.corte.slice(0, 4) - 1}-${p.corte.slice(5, 7)}-01`, p.antesDesde, p.desde].sort()[0];
  const mesAntes = masDias(mesInicio, -1).slice(0, 7);
  const [serie, cxc, act, tiendas, enBodega, conjunta, veTodas, saldo, bols, gastos, ped, avisos, libro, cartera, vendidos, perdido] = await Promise.all([
    serieDiaria(e, inicio, p.corte),
    porCobrar(e),
    verLibro ? actividad(e) : null,
    mercanciaEnTiendas(e),
    puedeVerInventario(ctx) ? bodega(e) : [],
    metaConjunta(mesInicio),
    veTodasLasEmpresas(ctx, 'panel'),
    uno(`select coalesce(sum(case m.tipo when 'ingreso' then m.monto else -m.monto end), 0) saldo,
           coalesce(sum(case m.tipo when 'ingreso' then m.monto else -m.monto end) filter (where c.tipo in ('efectivo','caja_menor')), 0) efectivo
         from movimientos m join cuentas c on c.id = m.cuenta_id where m.empresa_id = $1 and m.fecha <= $2`, [e, p.corte]),
    sql(`select b.codigo, b.nombre, b.porcentaje,
           coalesce(sum(x.monto) filter (where x.medio in ('efectivo','caja_menor')), 0) efectivo,
           coalesce(sum(x.monto) filter (where x.medio in ('banco','billetera')), 0) banco,
           coalesce(sum(x.monto) filter (where x.tipo = 'ingreso' and x.clase = 'operacion' and x.fecha >= $2), 0) le_toco,
           coalesce(-sum(x.monto) filter (where x.tipo = 'egreso' and x.clase = 'operacion' and x.fecha >= $2), 0) gasto
         from bolsillos b
         left join (select mb.bolsillo_id, mb.monto, m.tipo, m.clase, m.fecha, c.tipo::text medio
                    from movimiento_bolsillos mb join movimientos m on m.id = mb.movimiento_id
                    join cuentas c on c.id = m.cuenta_id
                    where m.fecha < ($2::date + interval '1 month')) x on x.bolsillo_id = b.id
         where b.empresa_id = $1
         group by b.id order by b.orden`, [e, mesInicio]),
    sql(`select cg.nombre categoria, sum(m.monto) monto from movimientos m left join categorias_gasto cg on cg.id = m.categoria_id
         where m.empresa_id = $1 and m.tipo = 'egreso' and m.clase = 'operacion' and m.fecha between $2 and $3 group by 1 order by 2 desc`, [e, p.desde, p.corte]),
    uno(`select count(*) filter (where alerta = 'FALTA VALOR') sin_valor, count(*) filter (where alerta = 'POR PEDIR') por_pedir from v_pedidos where empresa_id = $1`, [e]),
    alertasRapidas(ctx),
    uno(`select min(fecha) desde from movimientos where empresa_id = $1 and clase = 'operacion'`, [e]),
    detalleCartera(e),
    masVendidos(e, p.desde, p.corte),
    verCostos ? perdidas(e, p.desde, p.corte) : null,
  ]);
  const a = sumar(serie.dias, p.desde, p.corte), b = sumar(serie.dias, p.antesDesde, p.antesHasta);
  // Un período anterior a medias (la app empezó a usarse en la mitad) no sirve para comparar
  const parcial = libro.desde && libro.desde > p.antesDesde ? libro.desde : null;
  const pasados = bols.filter(x => x.gasto > x.le_toco).length;
  const meta = veTodas ? conjunta.meta : null;

  // Gráficos: desde el primer día con datos, para no mostrar meses vacíos
  const primero = serie.dias.find(d => d.ingresos || d.gastos || d.ventas)?.fecha ?? p.corte;
  const conDatos = serie.dias.filter(d => d.fecha >= primero);
  const barras = {
    dia: agrupar(serie.dias.slice(-30), 'dia').map(g => ({ ...g, corto: corta(g.k), nombre: corta(g.k) })),
    semana: agrupar(conDatos, 'semana').slice(-12).map(g => ({ ...g, corto: corta(g.k), nombre: `Semana del ${corta(g.k)}` })),
    mes: agrupar(conDatos, 'mes').map(g => ({ ...g, corto: MESES[+g.k.slice(5) - 1], nombre: nombreMes(g.k) + (libro.desde?.startsWith(g.k) && !libro.desde.endsWith('-01') ? ` (libro desde el ${corta(libro.desde)})` : '') })),
  };
  // Evolución: ventas acumuladas del mes contra el mes anterior
  const del = m => serie.dias.filter(d => d.fecha.startsWith(m));
  const largo = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
  const antesCompleto = libro.desde && libro.desde <= `${mesAntes}-01`;
  const hayAntes = antesCompleto && del(mesAntes).some(d => d.ventas > 0);
  const suma = (m, dia) => del(m).reduce((s, d) => s + (+d.fecha.slice(8) <= dia ? d.ventas : 0), 0);
  const evolucion = Array.from({ length: Math.max(largo(mes), largo(mesAntes)) }, (_, i) => i + 1).map(dia => ({
    dia, actual: dia <= +p.corte.slice(8) ? suma(mes, dia) : null, anterior: hayAntes && dia <= largo(mesAntes) ? suma(mesAntes, dia) : null }));

  // Cartera por vencimiento
  const TRAMOS = [['Sin vencer', 0, 0, 'var(--serie-2)'], ['1 a 7 días vencida', 1, 7, 'var(--ambar)'], ['8 a 15 días vencida', 8, 15, 'var(--serie-5)'], ['16 a 30 días vencida', 16, 30, 'var(--rojo)'], ['Más de 30 días vencida', 31, Infinity, 'var(--rojo)']];
  const tramos = TRAMOS.map(([t, de, a_, c]) => { const l = cartera.filter(x => x.dias >= de && x.dias <= a_); return { t, c, n: l.length, monto: l.reduce((s, x) => s + x.monto, 0) }; });
  const mayorTramo = Math.max(1, ...tramos.map(t => t.monto));
  const verClientes = ctx.puede('cartera') || ctx.puede('revision');
  const vencidas = cartera.filter(x => x.dias > 0).sort((x, y) => y.dias - x.dias || y.monto - x.monto);
  // Inventario en tiendas
  // Con la bodega ya contada, el gráfico es de la bodega; mientras tanto, de lo que está en tiendas
  const contados = enBodega.filter(x => x.activo && x.estado !== 'sin'), hayBodega = contados.length > 0;
  const surtido = hayBodega ? contados : tiendas.productos;
  const deEstado = k => surtido.filter(x => x.estado === k);
  const faltantes = [...deEstado('agotado'), ...deEstado('pocas').sort((x, y) => (hayBodega ? x.existencias - y.existencias : x.disponible / x.entregado - y.disponible / y.entregado))];
  // Ventas: el mes en curso contra el anterior, solo si el anterior está completo
  const notaMeses = `Lo vendido cada mes, se haya cobrado o no${libro.desde && !libro.desde.endsWith('-01') && barras.mes.some(m => libro.desde.startsWith(m.k)) ? `. El Libro diario empezó el ${corta(libro.desde)}, así que ese mes está incompleto` : ''}`;

  // Actividad reciente
  const CLASE = { financiada: 'Registrada en seguimiento de ventas', pedido: 'Pedido entregado', consignacion: 'Vendido por la tienda' };
  const puedeIr = h => (h.startsWith('/pedidos') ? ctx.puede('pedidos') : h.startsWith('/ventas/productos') ? veVendidos(ctx) : h.startsWith('/cartera') ? ctx.puede('cartera') || ctx.puede('revision') : ['consignacion', 'consignacion_ver', 'consignacion_autorizar'].some(ctx.puede));
  const ultimasVentas = [
    ...serie.dias.slice(-60).filter(d => d.mostrador > 0).map(d => ({ fecha: d.fecha, texto: 'Ventas de mostrador', detalle: 'Total del día, sin cobros ni abonos', monto: d.mostrador })),
    ...serie.eventos.map(v => ({ fecha: v.fecha, texto: v.detalle, detalle: CLASE[v.clase], monto: v.monto, href: puedeIr(v.href) ? v.href : null })),
  ].sort((x, y) => (x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : 0)).slice(0, 6);
  const delLibro = (m, signo) => ({ fecha: m.fecha, texto: m.concepto, detalle: [m.categoria, m.tercero, signo && m.cuenta, signo && m.clase !== 'operacion' && { traslado: 'Traslado', prestamo: 'Préstamo', ajuste: 'Ajuste', saldo_inicial: 'Saldo inicial' }[m.clase]].filter(Boolean).join(' · '),
    monto: m.monto, href: m.href ? (ctx.puede('proveedores') ? m.href : null) : `/libro/movimiento/${m.id}`, signo: signo ? (m.tipo === 'ingreso' ? 1 : -1) : 0 });
  const conCosto = [...serie.eventos, ...serie.mostrador].filter(v => v.costo !== null && v.fecha >= p.desde && v.fecha <= p.corte).sort((x, y) => y.conCosto - x.conCosto).slice(0, 4);
  const top = vendidos.slice(0, 5), verCostoInv = ctx.puede('inventario_costos'), sinCostoInv = contados.filter(x => x.falta_costo).length;
  const aCosto = contados.reduce((s, x) => s + Number(x.valor), 0), aPrecio = contados.reduce((s, x) => s + x.existencias * Number(x.precio_ref ?? 0), 0), sinPrecio = contados.filter(x => x.existencias > 0 && !x.precio_ref).length;
  const bruto = a.ventas + a.devuelto;                         // lo vendido antes de restar devoluciones
  const enlace = (periodo, f) => `/?periodo=${periodo}&fecha=${f}`;

  return (
    <>
      <Encabezado titulo="Dashboard" sub={`${empresa.nombre} · ${P.titulo}${p.enCurso && p.tipo !== 'dia' ? ' (hasta hoy)' : ''}`}>
        <div className="segmentos" role="group" aria-label="Período">{PERIODOS.map(([k, t]) => <Link key={k} href={enlace(k, p.ref)} aria-current={p.tipo === k ? 'true' : undefined}>{t}</Link>)}</div>
        <div className="mes-nav">
          <Link href={enlace(p.tipo, p.anterior)} aria-label="Período anterior">‹</Link><span>{P.titulo}</span>
          {p.siguiente ? <Link href={enlace(p.tipo, p.siguiente)} aria-label="Período siguiente">›</Link> : <i aria-hidden="true">›</i>}
        </div>
      </Encabezado>

      <section className="kpis panel-kpis" aria-label="Indicadores financieros">
        <Indicador titulo="Ventas" que="Lo vendido en el período" icono="proyeccion" color="var(--marca-2)" valor={cop(a.ventas)}
          medida={bruto > 0 ? [a.mostrador / bruto, `${pct(a.mostrador / bruto)} mostrador · ${pct(1 - a.mostrador / bruto)} financiadas, pedidos y tiendas`] : null}>
          <Delta ahora={a.ventas} antes={b.ventas} contra={P.contra} parcial={parcial} /></Indicador>
        <Indicador titulo="Ingresos" que="Plata que ya entró" icono="billete" color="var(--serie-3)" valor={cop(a.ingresos)}
          medida={a.ingresos > 0 ? [a.banco / a.ingresos, `Cuentas ${cop(a.banco)} · Efectivo ${cop(a.efectivo)}`] : null}>
          <Delta ahora={a.ingresos} antes={b.ingresos} contra={P.contra} parcial={parcial} /></Indicador>
        <Indicador titulo="Gastos" que="Todo lo que salió" icono="baja" color="var(--serie-2)" valor={cop(a.gastos)}
          medida={a.gastos > 0 ? [a.mercancia / a.gastos, `${pct(a.mercancia / a.gastos)} mercancía y proveedores`] : null}>
          <Delta ahora={a.gastos} antes={b.gastos} bueno={false} contra={P.contra} parcial={parcial} /></Indicador>
        {verCostos && <Indicador titulo="Utilidad" que="Ganancia real" icono="barras" color="var(--serie-4)"
          valor={a.utilidad === null ? <span className="sin-dato">{a.ventas > 0 ? 'Falta el costo' : 'Sin ventas'}</span> : <span className={a.utilidad < 0 ? 'neg' : ''}>{cop(a.utilidad)}</span>}
          medida={a.ventas > 0 ? [a.cobertura, `Se conoce el costo del ${pct(a.cobertura)} de lo vendido`] : null}>
          {a.utilidad === null && a.conCosto > 0 && <div className="de">Ganancia de esa parte: <b>{cop(a.margen)}</b></div>}</Indicador>}
        <Indicador titulo="Por cobrar" que="Cartera pendiente hoy" icono="tarjeta" color="var(--serie-5)" valor={cop(cxc.total)}
          medida={[cxc.total ? cxc.vencido / cxc.total : 0, cxc.vencido > 0 ? <span className="neg">{cop(cxc.vencido)} vencido</span> : 'Nada vencido']}>
          {cxc.sin_entregar > 0 && <div className="de">Aparte, {cop(cxc.sin_entregar)} de pedidos sin entregar</div>}</Indicador>
      </section>
      <details className="caja como-se-calcula"><summary>¿Cómo se calcula cada cifra?</summary>
        <ul>
          <li><b>Ventas:</b> mostrador {cop(a.mostrador)} + registradas {cop(a.financiada)} + pedidos entregados {cop(a.pedido)} + consignación {cop(a.consignacion)}{a.devuelto > 0 && <> − devuelto por clientes {cop(a.devuelto)}</>} = {cop(a.ventas)}.</li>
          <li><b>Mostrador:</b> ingresos del Libro diario {cop(a.ingresos)} menos {cop(a.ingresos + a.cambio - a.mostrador)} de cobros y abonos que venían en esos totales, porque esa plata es de ventas que se cuentan aparte{a.cambio > 0 && <>, más {cop(a.cambio)} que se llevaron a cambio de productos devueltos</>} = {cop(a.mostrador)}.</li>
          <li><b>Ingresos:</b> todo lo que entró según el Libro diario, sea de ventas de hoy o de cobros. No incluye préstamos ni traslados.</li>
          <li><b>Utilidad:</b> ventas menos lo que costó lo vendido y menos los gastos de operación{a.reembolso > 0 && <> (sin contar los {cop(a.reembolso)} devueltos a clientes, que ya se restaron de las ventas)</>}. Solo aparece cuando se conoce el costo de al menos el 95 % de lo vendido. El costo sale de los pedidos, de las entregas a tiendas y de los productos de cada venta.</li>
        </ul>
        {a.sinLibro > 0 && <p className="aviso">Los productos vendidos que se anotaron suman {cop(a.sinLibro)} más que el total de mostrador del Libro diario de esos días. Esa parte no entra en la utilidad hasta que el total esté anotado.</p>}
        {a.sinUbicar > 0 && <p className="aviso error">Hay {cop(a.sinUbicar)} en cobros o abonos registrados que no se ven en el total del Libro diario de esos días. Puede que falte anotarlos o que hayan entrado a la otra empresa.</p>}
      </details>

      <div className="panel-graficos">
        <section className="caja">
          <VentasMensuales icono={<Icono n="proyeccion" />} meses={barras.mes} dias={evolucion} mes={nombreMes(mes)} mesAnterior={nombreMes(mesAntes)} notaMeses={notaMeses}
            notaDias={`Lo que se va sumando en ${nombreMes(mes)}${antesCompleto ? ', contra el mes anterior' : '. Se comparará cuando haya un mes anterior completo'}`} />
        </section>
        <section className="caja"><DistribucionGastos icono={<Icono n="billete" />} gastos={gastos.map(g => ({ t: g.categoria ?? 'Sin categoría', v: g.monto }))} periodo={P.titulo} /></section>
      </div>
      <div className="panel-mitades">
        <section className="caja">
          <Cab icono="tarjeta" titulo="Cartera">{cop(cxc.total)} por cobrar hoy{verClientes && <> · <Link href="/cartera">Ver todo</Link></>}</Cab>
          {cartera.length === 0 ? <p className="vacio">Nadie debe nada en este momento.</p> : <>
            <div className="barras-h dos-lineas">{tramos.map(t => (
              <div key={t.t} className={`barra-h${t.n ? '' : ' apagada'}`}><span>{t.t}</span><span className="n">{cop(t.monto)}</span><span className="muted n">{t.n}</span>
                <div className="pista"><div style={{ width: `${(t.monto / mayorTramo) * 100}%`, '--c': t.c }} /></div></div>))}</div>
            {verClientes && vencidas.length > 0 && <><h3 className="sub-graf">Vencidas</h3>
              <ul className="actividad">{vencidas.slice(0, 4).map((x, i) => <li key={i}><span className="fe neg">{x.dias} {x.dias === 1 ? 'día' : 'días'}</span><span className="tx">{puedeIr(x.href) ? <Link href={x.href}>{x.quien}</Link> : x.quien}<small>{x.detalle} · vencía el {corta(x.vence)}</small></span><b>{cop(x.monto)}</b></li>)}</ul>
              {vencidas.length > 4 && <p className="muted">Y {vencidas.length - 4} más.</p>}</>}
          </>}
        </section>
        <section className="caja">
          <Cab icono="caja" titulo="Inventario">{hayBodega && <>En la bodega: {contados.reduce((s, x) => s + x.existencias, 0)} unidades · <Link href="/inventario">Ver todo</Link><br /></>}En tiendas a consignación: {tiendas.unidades} {tiendas.unidades === 1 ? 'unidad' : 'unidades'}{!verCostoInv && ` · ${cop(tiendas.valor)}`}</Cab>
          {surtido.length === 0 ? <p className="vacio">No hay mercancía en tiendas.</p> : <>
            <Anillo centro={surtido.length === 1 ? 'producto' : 'productos'}
              partes={[['disponible', 'Disponibles', 'var(--serie-3)'], ['pocas', 'Quedan pocas', 'var(--ambar)'], ['agotado', 'Agotados', 'var(--rojo)']].map(([k, t, c]) => ({ t, c, v: deEstado(k).length }))} />
            {faltantes.length > 0 ? <><h3 className="sub-graf">Alertas</h3>
              <ul className="actividad">{faltantes.slice(0, 4).map((x, i) => <li key={i}><span className={`punto ${x.estado}`} aria-hidden="true" />{hayBodega ? <><span className="tx"><Link href={`/inventario/${x.id}`}>{x.descripcion}</Link><small>{x.estado === 'agotado' ? 'Sin unidades en la bodega' : `Avisar con ${x.minimo}`}</small></span><b>{x.existencias}</b></> : <><span className="tx">{x.nombre}<small>{x.estado === 'agotado' ? 'Sin unidades en la tienda' : 'Queda la tercera parte o menos'}</small></span><b>{x.disponible} de {x.entregado}</b></>}</li>)}</ul>
              {faltantes.length > 4 && <p className="muted">Y {faltantes.length - 4} más.</p>}</> : <p className="muted">Ningún producto agotado ni por agotarse.</p>}
          </>}
          {verCostoInv && (hayBodega || tiendas.unidades > 0) && <><h3 className="sub-graf">Cuánto vale la mercancía</h3>
            <ul className="actividad valor-merc">
              {hayBodega && <li><span className="tx">En la bodega, a costo{sinCostoInv > 0 && <small className="neg">Falta el costo de {sinCostoInv} {sinCostoInv === 1 ? 'producto' : 'productos'}</small>}</span><b>{cop(aCosto)}</b></li>}
              {tiendas.unidades > 0 && <li><span className="tx">En las tiendas, a costo<small>Nos pagarían {cop(tiendas.valor)}</small></span><b>{cop(tiendas.costo)}</b></li>}
              {hayBodega && tiendas.unidades > 0 && <li><span className="tx"><b>Total invertido</b></span><b>{cop(aCosto + tiendas.costo)}</b></li>}
              {hayBodega && aPrecio > 0 && <li><span className="tx">La bodega, al precio de venta{sinPrecio > 0 && <small>Sin contar {sinPrecio} {sinPrecio === 1 ? 'producto' : 'productos'} sin precio</small>}</span><b>{cop(aPrecio)}</b></li>}
            </ul></>}
          {!hayBodega && puedeVerInventario(ctx) && <p className="nota-graf"><Icono n="alerta" /><span>La bodega de {ctx.empresa.nombre} todavía no se ha contado.{ctx.puede('inventario') && <> <Link href="/inventario?tab=contar">Contarla ahora</Link></>}</span></p>}
        </section>
      </div>

      <VentasYFlujo datos={barras} />
      <div className="panel-mitades">
        {verCostos && <section className="caja">
          <Cab icono="barras" titulo="Rentabilidad">{P.titulo} · solo ventas con costo registrado</Cab>
          {a.conCosto > 0 ? <>
            <div className="rentabilidad"><b className={a.margen < 0 ? 'neg' : ''}>{pct(a.margen / a.conCosto)}</b><span>de ganancia: {cop(a.margen)} sobre {cop(a.conCosto)} vendidos</span></div>
            <ul className="actividad">{conCosto.map((v, i) => <li key={i}><span className="fe">{corta(v.fecha)}</span><span className="tx">{puedeIr(v.href) ? <Link href={v.href}>{v.detalle}</Link> : v.detalle}<small>{cop(v.conCosto)} vendidos · costó {cop(v.costo)}</small></span><b className={v.conCosto - v.costo < 0 ? 'neg' : 'pos'}>{cop(v.conCosto - v.costo)}</b></li>)}</ul>
          </> : <p className="vacio">Ninguna venta de este período tiene su costo registrado.</p>}
          {a.cobertura < 0.95 && a.ventas > 0 && <p className="muted">Faltan los costos de {cop(a.ventas - a.conCosto)} vendidos. {anotaVendidos(ctx) ? <>Se completa anotando qué se vendió en <Link href={`/ventas/productos?dia=${p.corte}`}>Productos vendidos</Link>, con el costo de cada producto.</> : 'El Libro diario guarda el total del día, sin decir qué se vendió ni cuánto costó.'}</p>}
          {perdido.valor > 0 && <p className="muted">Aparte, en este período se perdieron {cop(perdido.valor)} en mercancía dañada, perdida o usada. No están restados aquí.</p>}
        </section>}
        <section className="caja">
          <Cab icono="caja" titulo="Más vendidos">{P.titulo} · en el local y en las tiendas</Cab>
          {top.length === 0 ? <p className="vacio">No hay productos vendidos anotados en este período.</p> : <>
            <div className="barras-h dos-lineas mas-vendidos">{top.map(x => (
              <div key={x.id} className="barra-h"><span>{puedeVerInventario(ctx) ? <Link href={`/inventario/${x.id}`}>{x.nombre}</Link> : x.nombre}</span><span className="n">{x.unidades} {x.unidades === 1 ? 'unidad' : 'unidades'}</span><span className="muted n">{cop(x.monto)}</span>
                <div className="pista"><div style={{ width: `${(x.unidades / top[0].unidades) * 100}%`, '--c': 'var(--marca-2)' }} /></div></div>))}</div>
            {verCostos && top.some(x => x.ganancia !== null) && (g => <p className="muted">El que más ganancia dejó: <b>{g.nombre}</b>, {cop(g.ganancia)}.</p>)(vendidos.filter(x => x.ganancia !== null).sort((x, y) => y.ganancia - x.ganancia)[0])}
            {vendidos.length > 5 && <p className="muted">Y {vendidos.length - 5} productos más.</p>}</>}
          <p className="muted">No incluye los pedidos bajo encargo{anotaVendidos(ctx) ? <> · <Link href={`/ventas/productos?dia=${p.corte}`}>Anotar productos vendidos</Link></> : ''}.</p>
        </section>
        <section className={`caja${verCostos ? ' ancha' : ''}`}>
          <Cab icono="meta" titulo="Estado de la caja">{nombreMes(mes)}</Cab>
          <ul className="alertas">
            <li><Icono n="billete" /><span>{ctx.puede('libro') ? <Link href="/caja">Saldo en caja y bancos</Link> : 'Saldo en caja y bancos'}: <b className={saldo.saldo < 0 ? 'neg' : ''}>{cop(saldo.saldo)}</b><br /><span className="muted">Efectivo {cop(saldo.efectivo)} · Cuentas {cop(saldo.saldo - saldo.efectivo)} · al {fecha(p.corte)}</span></span></li>
            {meta > 0 && <li><Icono n="meta" /><span>Meta conjunta: <b>{pct(conjunta.ventas / meta)}</b><br /><span className="muted">{cop(conjunta.ventas)} recibidos entre las dos empresas, de {cop(meta)}</span></span></li>}
            {pasados > 0 && <li><Icono n="alerta" /><span><b>{pasados} de {bols.length}</b> bolsillos gastaron más de lo que les tocó</span></li>}
            {(ped.sin_valor > 0 || ped.por_pedir > 0) && <li><Icono n="caja" /><span>Pedidos: <b>{ped.por_pedir}</b> por pedir · <b>{ped.sin_valor}</b> sin valor</span></li>}
          </ul>
        </section>
      </div>

      <h2 className="seccion">Actividad reciente</h2>
      <div className="panel-mitades">
        <Actividad icono="recibo" titulo="Últimas ventas" sub="Lo vendido, aunque falte cobrarlo." filas={ultimasVentas} vacio="Todavía no hay ventas." />
        {act && <Actividad icono="carrito" titulo="Últimas compras" sub="Mercancía, pedidos y equipos." filas={act.compras.map(m => delLibro(m))} vacio="Todavía no hay compras." />}
        {act && <Actividad icono="tarjeta" titulo="Últimos pagos" sub="Proveedores, nómina, servicios y demás." filas={act.pagos.map(m => delLibro(m))} vacio="Todavía no hay pagos." />}
        {act && <Actividad icono="libro" titulo="Movimientos de caja" sub="Todo lo que entró y salió." href="/libro" filas={act.caja.map(m => delLibro(m, true))} vacio="Todavía no hay movimientos." />}
        <section className="caja ancha">
          <Cab icono="campana" titulo="Alertas"><Link href="/alertas">Ver todas</Link></Cab>
          <ListaAlertas lista={avisos} max={4} />
        </section>
      </div>

      <section className="caja">
        <h2>Bolsillos <small>saldo acumulado al cierre de {nombreMes(mes)}</small></h2>
        <div className="tabla-cont"><table className="tarjetas">
          <thead><tr><th>Bolsillo</th><th className="n">%</th><th className="n">Efectivo</th><th className="n">Banco</th><th className="n">Total</th>
            <th className="n">Le tocó este mes</th><th className="n">Gastó este mes</th></tr></thead>
          <tbody>{bols.map(b => (
            <tr key={b.codigo}>
              <td className="t-tit"><b>{b.codigo}</b> · {b.nombre}</td><td className="n" data-label="%">{b.porcentaje}</td>
              <td className={`n ${b.efectivo < 0 ? 'neg' : ''}`} data-label="Efectivo">{cop(b.efectivo)}</td>
              <td className={`n ${b.banco < 0 ? 'neg' : ''}`} data-label="Banco">{cop(b.banco)}</td>
              <td className={`n ${b.efectivo + b.banco < 0 ? 'neg' : ''}`} data-label="Total"><b>{cop(b.efectivo + b.banco)}</b></td>
              <td className="n" data-label="Le tocó este mes">{cop(b.le_toco)}</td>
              <td className={`n ${b.gasto > b.le_toco ? 'neg' : ''}`} data-label="Gastó este mes">{cop(b.gasto)}</td>
            </tr>))}
          </tbody>
          <tfoot><tr><td className="t-tit">Total</td><td data-label="%" /><td className="n" data-label="Efectivo">{cop(bols.reduce((s, b) => s + b.efectivo, 0))}</td>
            <td className="n" data-label="Banco">{cop(bols.reduce((s, b) => s + b.banco, 0))}</td>
            <td className="n" data-label="Total">{cop(bols.reduce((s, b) => s + b.efectivo + b.banco, 0))}</td>
            <td className="n" data-label="Le tocó este mes">{cop(bols.reduce((s, b) => s + b.le_toco, 0))}</td><td className="n" data-label="Gastó este mes">{cop(bols.reduce((s, b) => s + b.gasto, 0))}</td></tr></tfoot>
        </table></div>
      </section>
    </>
  );
}
