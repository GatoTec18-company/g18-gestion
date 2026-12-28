import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { cop, fecha } from '@/lib/formato';
import { bodega } from '@/lib/inventario';
import { MOTIVOS } from '@/lib/inventarioMov';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import LineasInventario from '@/components/formularios/LineasInventario';
import { recibirMercancia, sacarMercancia, trasladarMercancia } from '@/servidor/inventario';

const TITULO = { entrada: ['Llegó mercancía', 'Suma a la bodega de'], traslado: ['Traslado entre empresas', 'Sale de la bodega de'], ajuste: ['Daño o pérdida', 'Sale de la bodega de'] };
const ESTADO = { pedido: 'pedida', enviado: 'en camino', entregado: 'entregada' };

export default async function NuevoDocumento({ searchParams }) {
  const ctx = await requerir(searchParams, 'inventario');
  const tipo = TITULO[ctx.sp.tipo] ? ctx.sp.tipo : 'entrada', e = ctx.empresa.id, costos = ctx.puede('inventario_costos');
  const otras = ctx.empresas.filter(x => x.id !== e && ctx.empresasCon('inventario').includes(x.id)), otra = tipo === 'traslado' ? otras.find(x => x.id === ctx.sp.a) ?? otras[0] : null;
  const [propios, ajenos, compras] = await Promise.all([bodega(e), otra ? bodega(otra.id) : [],
    tipo === 'entrada' ? sql(`select c.id, c.producto, c.tienda, c.numero_pedido, c.fecha, c.total, c.estado, c.empresa_id, x.nombre empresa from compras c left join empresas x on x.id = c.empresa_id
      where c.pedido_id is null and c.estado <> 'cancelado' and not exists (select 1 from inv_documentos d where d.compra_id = c.id and d.anulado_en is null) order by c.fecha desc, c.creado_en desc limit 100`) : []]);
  const compra = compras.find(c => c.id === ctx.sp.compra) ?? null, deOtra = Object.fromEntries(ajenos.map(p => [p.id, p]));
  const productos = propios.filter(p => p.activo && (tipo === 'entrada' || p.existencias > 0)).map(p => ({ id: p.id, codigo: p.codigo, descripcion: p.descripcion, serial: p.maneja_serial, hay: p.existencias, contado: !!p.contado_en,
    seriales: tipo === 'entrada' ? [] : p.seriales ?? [], hayOtra: deOtra[p.id]?.existencias ?? 0, contadoOtra: !!deOtra[p.id]?.contado_en, ...(costos && { costo: p.costo ?? p.costo_ref }) }));
  const accion = { entrada: recibirMercancia, traslado: trasladarMercancia, ajuste: sacarMercancia }[tipo];
  return <>
    <Encabezado titulo={TITULO[tipo][0]} sub={`${TITULO[tipo][1]} ${ctx.empresa.nombre}`}><Link className="btn-sec btn-link" href="/inventario">← Inventario</Link></Encabezado>
    {tipo === 'entrada' && compras.length > 0 && <section className="caja">
      <h2>¿Es una compra en línea?</h2>
      {compra ? <>
        <p><b>{compra.producto ?? 'Compra sin nombre'}</b> · {compra.tienda}{compra.numero_pedido ? ` ${compra.numero_pedido}` : ''} · {fecha(compra.fecha)}{costos && compra.total ? ` · ${cop(compra.total)}` : ''}</p>
        {compra.empresa_id && compra.empresa_id !== e && <p className="aviso">Esta compra la pagó {compra.empresa}. Si la mercancía es de esa empresa, cámbiala arriba antes de guardar.</p>}
        {compra.estado === 'entregado' && <p className="aviso">Esta compra ya figura como entregada. Si estos productos ya los contaste en la bodega, no la recibas: quedarían dos veces.</p>}
        <p><Link href="/inventario/nuevo?tipo=entrada">No es esta compra</Link></p></> : <form className="filtros-form" action="/inventario/nuevo"><input type="hidden" name="tipo" value="entrada" />
          <label className="ancho-sel">Compra<select name="compra" defaultValue="" required><option value="" disabled>Elige…</option>{compras.map(c => <option key={c.id} value={c.id}>{fecha(c.fecha)} · {c.producto ?? 'Sin nombre'} · {ESTADO[c.estado]}{costos && c.total ? ` · ${cop(c.total)}` : ''}</option>)}</select></label><button className="btn-sec">Usar esta</button></form>}
    </section>}
    {tipo === 'traslado' && !otra ? <Vacio>Para trasladar necesitas permiso de inventario en las dos empresas.</Vacio>
      : tipo !== 'entrada' && productos.length === 0 ? <Vacio>En la bodega de {ctx.empresa.nombre} no hay unidades registradas. Primero cuéntala o registra una entrada.</Vacio> : <section className="caja">
      <h2>{tipo === 'entrada' ? '¿Qué llegó?' : tipo === 'traslado' ? '¿Qué se traslada?' : '¿Qué sale?'}</h2>
      <FormAccion key={`${e}${tipo}${compra?.id ?? ''}`} action={accion} boton={{ entrada: 'Sumar a la bodega', traslado: `Trasladar a ${otra?.nombre}`, ajuste: 'Sacar de la bodega' }[tipo]} limpiar={false}>
        {compra && <input type="hidden" name="compra_id" value={compra.id} />}
        {otra && (otras.length > 1 ? <label>Va para<select name="destino_id" defaultValue={otra.id}>{otras.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label> : <input type="hidden" name="destino_id" value={otra.id} />)}
        {tipo === 'entrada' && !compra && <><label>Proveedor<input name="proveedor" maxLength={120} placeholder="Opcional" /></label><label>Factura<input name="factura" maxLength={60} placeholder="Opcional" /></label></>}
        {tipo === 'ajuste' && <label>Motivo<select name="motivo" required defaultValue=""><option value="" disabled>Elige…</option>{MOTIVOS.map(m => <option key={m}>{m}</option>)}</select></label>}
        <LineasInventario productos={productos} tipo={tipo} costos={costos} totalCompra={compra?.total ?? null} otra={otra?.nombre ?? null} />
        <label className="ancho">Nota<input name="nota" maxLength={300} placeholder="Opcional" /></label>
      </FormAccion>
      <p className="muted">{tipo === 'entrada' ? <>Esto solo suma la mercancía. {ctx.puede('proveedores') ? <>Si es de un proveedor, mejor usa <Link href="/compras/nueva">Registrar compra</Link>: suma a la bodega y también deja la deuda o el pago.</> : 'El pago se registra aparte.'}</> : tipo === 'traslado' ? 'Pasa con el mismo costo que tenía. No mueve plata: si una empresa le queda debiendo a la otra, anótalo en Préstamos.' : 'Si solo quieres corregir una cantidad, usa "Contar la bodega".'}</p>
    </section>}
  </>;
}
