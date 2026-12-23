import { cop, num } from '@/lib/formato';

// Los números de un período de consignación: movimiento de mercancía, plata y lo que queda en la tienda.
// Se usa en la vista previa del cierre y en el acta (con la foto guardada al cerrar).
export default function ResumenCierre({ r }) {
  const m = r.movimientos;
  return (
    <>
      <table className="totales">
        <tbody>
          <tr><td colSpan={2}><b>Mercancía en el período</b></td></tr>
          <tr><td>Entregada</td><td className="n">{num(m.entregado)} und.</td></tr>
          <tr><td>Vendida (aprobada)</td><td className="n">{num(m.vendido)} und.</td></tr>
          <tr><td>Devuelta</td><td className="n">{num(m.devuelto)} und.</td></tr>
          {m.ajustado !== 0 && <tr><td>Ajustes y reversiones</td><td className="n">{m.ajustado > 0 ? '+' : ''}{num(m.ajustado)} und.</td></tr>}
          <tr><td><b>Queda en la tienda al corte</b></td><td className="n"><b>{num(r.unidades_finales)} und. · {cop(r.valor_final)}</b></td></tr>
          <tr><td colSpan={2}><b>Plata</b></td></tr>
          <tr><td>Vendió la tienda en el período</td><td className="n">{cop(r.venta_bruta)}</td></tr>
          <tr><td>Liquidado en el período</td><td className="n">{cop(r.liquidado)}</td></tr>
          <tr><td>Pagos verificados en el período</td><td className="n">{cop(r.recaudado)}</td></tr>
          <tr><td>Ventas aprobadas sin liquidar</td><td className="n">{cop(r.por_liquidar)}</td></tr>
          <tr><td><b>Saldo por cobrar al corte</b></td><td className="n"><b>{cop(r.saldo)}</b>{r.vencido > 0 && <div className="neg">{cop(r.vencido)} vencido</div>}</td></tr>
          {r.a_favor > 0 && <tr><td>Saldo a favor de la tienda</td><td className="n">{cop(r.a_favor)}</td></tr>}
        </tbody>
      </table>
      {r.inventario.length > 0 && (
        <table>
          <thead><tr><th>Producto en la tienda al corte</th><th className="n">Unidades</th><th className="n">Valor pactado</th></tr></thead>
          <tbody>{r.inventario.map(x => (
            <tr key={`${x.codigo} ${x.descripcion}`}><td>{x.codigo} · {x.descripcion}</td><td className="n">{num(x.unidades)}</td><td className="n">{cop(x.valor_pactado)}</td></tr>))}</tbody>
        </table>)}
    </>
  );
}
