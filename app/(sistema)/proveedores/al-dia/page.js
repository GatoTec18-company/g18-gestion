import Link from 'next/link';
import { requerir } from '@/lib/sesion';
import { cop, fecha, fechaHora } from '@/lib/formato';
import { pagosSinProveedor, proveedoresConSaldo } from '@/lib/proveedores';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { asignarProveedores, guardarSaldos } from '@/servidor/proveedores';

const Elegir = ({ m, proveedores }) => (
  <select name={`p_${m.id}`} defaultValue="" aria-label={`Proveedor de ${m.concepto}`}><option value="">Sin elegir</option>
    {proveedores.filter(p => p.empresa_id === m.empresa_id).map(p => <option key={p.proveedor_id} value={p.proveedor_id}>{p.nombre}</option>)}
    {proveedores.some(p => p.empresa_id !== m.empresa_id) && <optgroup label="De la otra empresa">{proveedores.filter(p => p.empresa_id !== m.empresa_id).map(p => <option key={p.proveedor_id} value={p.proveedor_id}>{p.nombre} ({p.empresa_corta})</option>)}</optgroup>}
    <option value="ninguno">No lleva proveedor</option></select>);
const Pagos = ({ filas, proveedores }) => <div className="todo-ancho tabla-cont"><table className="tarjetas"><thead><tr><th>Fecha</th><th>Pago</th><th className="n">Valor</th><th>¿A quién se le pagó?</th></tr></thead>
  <tbody>{filas.map(m => <tr key={m.id}><td className="nw" data-label="Fecha">{fecha(m.fecha)}</td><td className="t-tit">{m.concepto}<div className="muted">{m.empresa_corta}{m.directo ? '' : ` · ${m.categoria}`}</div></td><td className="n t-mon">{cop(m.monto)}</td>
    <td className="t-linea">{m.cerrado ? <span className="muted">Mes cerrado: no se puede cambiar</span> : <Elegir m={m} proveedores={proveedores} />}</td></tr>)}</tbody></table></div>;

// Para empezar bien: de quién es cada pago y cuánto se le debe hoy a cada proveedor
export default async function PonerAlDia({ searchParams }) {
  const ctx = await requerir(searchParams, 'proveedores'), ids = ctx.empresasCon('proveedores'), libro = ids.filter(e => ctx.empresasCon('libro').includes(e));
  const [proveedores, pagos] = await Promise.all([proveedoresConSaldo(ids), libro.length ? pagosSinProveedor(libro) : []]);
  const directos = pagos.filter(m => m.directo), otros = pagos.filter(m => !m.directo), varias = ids.length > 1, suma = l => l.reduce((s, m) => s + Number(m.monto), 0);
  return <>
    <Encabezado titulo="Poner al día a los proveedores" sub="Primero de quién es cada pago, después cuánto se debe hoy"><Link className="btn-sec btn-link" href="/proveedores">← Proveedores</Link></Encabezado>
    <section className="caja"><h2>1. ¿A quién se le hizo cada pago? <small>{directos.length ? `${directos.length} sin proveedor · ${cop(suma(directos))}` : ''}</small></h2>
      {directos.length === 0 ? <Vacio>Listo: todos los pagos a proveedores dicen a quién fueron.</Vacio> : <FormAccion action={asignarProveedores} boton="Guardar los que elegí" limpiar={false}><Pagos filas={directos} proveedores={proveedores} /></FormAccion>}
      {otros.length > 0 && <details><summary>Otros pagos de mercancía y de pedidos ({otros.length} · {cop(suma(otros))}), opcional</summary><FormAccion action={asignarProveedores} boton="Guardar los que elegí" limpiar={false}><Pagos filas={otros} proveedores={proveedores} /></FormAccion></details>}
      <p className="muted">Solo se anota el proveedor: el valor, la cuenta y la caja no cambian. {ctx.puede('configuracion') && <>¿Falta un proveedor en la lista? <Link href="/configuracion/proveedores">Agrégalo aquí</Link>.</>}</p>
    </section>
    <section className="caja"><h2>2. ¿Cuánto le debes hoy a cada uno?</h2>
      {proveedores.length === 0 ? <Vacio>Todavía no hay proveedores.</Vacio> : <FormAccion action={guardarSaldos} boton="Guardar los saldos"><div className="todo-ancho tabla-cont"><table className="tarjetas"><thead><tr><th>Proveedor</th><th className="n">Pagado hasta hoy</th><th className="n">Saldo en la app</th><th>Hoy le debo</th></tr></thead>
        <tbody>{proveedores.map(p => <tr key={p.proveedor_id}><td className="t-tit"><Link href={`/proveedores/${p.proveedor_id}`}>{p.nombre}</Link>{varias && <span className="muted"> · de {p.empresa_corta}</span>}{p.corte && <div className="muted">Dicho el {fechaHora(p.corte)}</div>}</td>
          <td className="n" data-label="Pagado hasta hoy">{cop(p.pagado)}</td><td className="n" data-label="Saldo en la app">{p.saldo < 0 ? <span className="muted">{cop(-p.saldo)} pagados sin compra</span> : cop(p.saldo)}</td>
          <td className="t-linea"><input name={`s_${p.proveedor_id}`} inputMode="numeric" placeholder="Dejar igual" aria-label={`Hoy le debo a ${p.nombre}`} /></td></tr>)}</tbody></table></div></FormAccion>}
      <p className="muted">Escribe solo los que quieras cambiar; 0 si no le debes nada. La app cuadra el saldo con los pagos que ya están anotados. No mueve la caja ni cuenta como compra del mes.</p>
    </section>
  </>;
}
