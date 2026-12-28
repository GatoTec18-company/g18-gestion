import Link from 'next/link';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { cop, fecha } from '@/lib/formato';
import { fechaValida } from '@/lib/entrada';
import { cierreDelDia, diasPorCerrar } from '@/lib/cierreDia';
import { masDias } from '@/lib/tablero';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormCierreDia from '@/components/formularios/FormCierreDia';

const ORIGEN = { venta: ['Venta', 'azul'], abono: ['Abono de pedido', 'gris'], entidad: ['Pago de entidad', 'verde'] };

// Cierre de ventas del día: la app suma lo registrado por cuenta y la persona confirma el total del Libro diario
export default async function CierreDelDia({ searchParams }) {
  const ctx = await requerir(searchParams, 'libro');
  const { sp } = ctx, e = ctx.empresa.id, hoy = hoyCol();
  const dia = fechaValida(sp.dia) && sp.dia <= hoy ? sp.dia : hoy;
  const [d, faltan] = await Promise.all([cierreDelDia(e, dia), diasPorCerrar(e, hoy)]);
  const ir = f => `/ventas/cierre?dia=${f}`, nombre = Object.fromEntries(d.filas.map(c => [c.id, c.nombre]));
  const propuesto = d.filas.reduce((s, c) => s + c.propuesto, 0), anotado = d.filas.some(c => c.libro !== null), libro = d.filas.reduce((s, c) => s + (c.libro ?? 0), 0);
  const enlace = x => (x.origen === 'abono' || (x.origen === 'entidad' && !x.numero && x.detalle.startsWith('Abono '))) ? (ctx.puede('pedidos') ? `/pedidos/${x.ref}` : null) : x.numero && ctx.puede('ventas_ver_todas') ? `/ventas/${x.ref}` : null;
  return <>
    <Encabezado titulo="Cierre del día" sub={`${ctx.empresa.nombre} · ${dia === hoy ? 'hoy, ' : ''}${fecha(dia)}`}>
      <div className="filtros no-imprimir"><Link href={ir(masDias(dia, -1))} aria-label="Día anterior">←</Link>{dia !== hoy && <><Link href={ir(masDias(dia, 1))} aria-label="Día siguiente">→</Link><Link href={ir(hoy)}>Hoy</Link></>}</div>
    </Encabezado>
    {faltan.length > 0 && <p className="aviso">Ventas de contado que faltan en el Libro diario: {faltan.map((f, i) => <span key={f.fecha}>{i > 0 && ', '}<Link href={ir(f.fecha)}>{fecha(f.fecha).slice(0, 5)}</Link> ({cop(f.falta)})</span>)}.</p>}
    <div className="kpis">
      <div className="kpi"><div className="et">Según la app</div><div className="va">{cop(propuesto)}</div><div className="de">Lo registrado que entró este día</div></div>
      <div className="kpi"><div className="et">En el Libro diario</div><div className="va">{anotado ? cop(libro) : '—'}</div><div className="de">{!anotado ? 'Sin confirmar' : libro < propuesto ? <span className="neg">Faltan {cop(propuesto - libro)}</span> : 'Confirmado'}</div></div>
      <div className="kpi"><div className="et">Vendido por cobrar</div><div className="va">{cop(d.financiado)}</div><div className="de">Lo paga una entidad después: no entra este día</div></div>
    </div>
    <section className="caja"><h2>Compara y confirma</h2>
      {d.cerrado ? <p className="aviso">Ese mes ya está cerrado: el total no se puede cambiar.</p> :
        <FormCierreDia key={`${e}${dia}`} fecha={dia} filas={d.filas.map(({ id, nombre: n, tipo, libro: l, salio, venta, abono, entidad, propuesto: p }) => ({ id, nombre: n, tipo, libro: l, salio, venta, abono, entidad, propuesto: p }))} />}
      {d.sinCuenta > 0 && <p className="aviso">Hay {cop(d.sinCuenta)} de abonos o pagos de entidades sin indicar a qué cuenta entraron: súmalos donde correspondan.</p>}
      {d.listas > 0 && <p className="aviso">En <Link href={`/ventas/productos?dia=${dia}`}>Productos vendidos</Link> hay {cop(d.listas)} anotados sin forma de pago. No están en la suma: agrégalos a la cuenta donde entraron.</p>}
      <p className="muted">Al confirmar, el total queda como ventas del día en el Libro diario y reemplaza el que hubiera. Si un pago ya lo sumaste en otro día, réstalo aquí. Lo que pagan las tiendas de consignación entra aparte.</p>
    </section>
    <section className="caja"><h2>De dónde sale la suma</h2>
      {d.entradas.length === 0 ? <Vacio>No hay ventas de contado, abonos ni pagos de entidades registrados este día.</Vacio> :
        <div className="tabla-cont"><table className="tarjetas"><thead><tr><th>Qué fue</th><th>Detalle</th><th>Cuenta</th><th className="n">Valor</th></tr></thead>
          <tbody>{d.entradas.map((x, i) => <tr key={i}><td data-label="Qué fue"><span className={`chip ${ORIGEN[x.origen][1]}`}>{ORIGEN[x.origen][0]}</span></td>
            <td className="t-tit">{enlace(x) ? <Link href={enlace(x)}>{x.numero ?? x.detalle}</Link> : x.numero ?? x.detalle}<div className="muted">{[x.numero && x.detalle, x.quien].filter(Boolean).join(' · ')}</div>{x.otra && <div className="neg">Es de {x.otra}, pero se registró en una cuenta de {ctx.empresa.nombre}. Revisa que sea la correcta.</div>}</td>
            <td data-label="Cuenta">{nombre[x.cuenta_id] ?? 'Sin indicar'}</td><td className="n t-mon">{cop(x.monto)}</td></tr>)}</tbody></table></div>}
    </section>
  </>;
}
