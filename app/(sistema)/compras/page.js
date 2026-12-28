import Link from 'next/link';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { hoy as hoyCol } from '@/lib/fechas';
import { NOMBRE_ESTADO_PEDIDO } from '@/lib/enlaceCompras';
import { cop, fecha } from '@/lib/formato';
import { puedeVerInventario } from '@/lib/inventario';
import { numeroInv } from '@/lib/inventarioMov';
import { Encabezado, Vacio } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { borrarCompra, enlazarCompraPedido, guardarCompra, marcarVariasYaRegistradas, marcarYaRegistrada, pagarCompra, quitarPagoCompra } from '@/servidor/compras';

const ESTADO = { pedido: ['Pedido', 'gris'], enviado: ['Enviado', 'azul'], entregado: ['Entregado', 'verde'], cancelado: ['Cancelado', 'rojo'] };
const etiquetaPedido = p => `${p.numero} · ${p.producto ?? ''}${p.cliente ? ` · ${p.cliente}` : ''}${p.estado === 'por_pedir' ? ' (por pedir)' : ''}`;
const VISTAS = [['pagar', 'Por registrar pago'], ['camino', 'En camino'], ['todas', 'Todas']];

function Grupos({ lista, empresas, etiqueta }) {
  return empresas.map(e => (
    <optgroup key={e.id} label={e.nombre}>
      {lista.filter(x => x.empresa_id === e.id).map(x => <option key={x.id} value={x.id}>{etiqueta(x)}</option>)}
    </optgroup>));
}

export default async function Compras({ searchParams }) {
  const ctx = await requerir(searchParams, 'compras');
  const e = ctx.empresa.id, h = hoyCol();
  const conLibro = ctx.empresasCon('libro');
  const empresas = ctx.empresas.filter(x => conLibro.includes(x.id));
  const vista = VISTAS.some(([k]) => k === ctx.sp.ver) ? ctx.sp.ver : 'pagar';
  const [todas, cuentas, bolsillos, categorias, pedidos, conectado] = await Promise.all([
    sql(`select c.*, m.monto pagado, m.fecha fecha_pago, cu.nombre cuenta, b.codigo bolsillo, x.nombre empresa, p.numero pedido_numero, p.estado pedido_estado, cl.nombre cliente, d.id entrada_id, d.numero entrada_numero, (select nombre from empresas where id = d.empresa_id) entrada_empresa
         from compras c left join movimientos m on m.id = c.movimiento_id left join cuentas cu on cu.id = m.cuenta_id
         left join bolsillos b on b.id = m.bolsillo_id left join empresas x on x.id = c.empresa_id left join pedidos p on p.id = c.pedido_id left join terceros cl on cl.id = p.cliente_id
         left join inv_documentos d on d.compra_id = c.id and d.anulado_en is null
         order by c.fecha desc, c.creado_en desc limit 300`),
    sql(`select id, empresa_id, nombre, tipo from cuentas where empresa_id = any($1) and activa order by (tipo = 'banco') desc, nombre`, [conLibro]),
    sql(`select id, empresa_id, codigo, nombre from bolsillos where empresa_id = any($1) order by orden`, [conLibro]),
    sql(`select id, empresa_id, nombre from categorias_gasto where empresa_id = any($1) and activa order by (nombre ilike 'mercanc%') desc, nombre`, [conLibro]),
    sql(`select id, numero, producto, cliente, estado from v_pedidos where empresa_id = any($1) and (estado not in ('entregado', 'cancelado') or id in (select pedido_id from compras where pedido_id is not null))
         order by (estado = 'por_pedir') desc, numero desc`, [ctx.empresasCon('pedidos')]),
    sql(`select 1 from ajustes where clave = 'token_correo'`),
  ]);
  const porPagar = todas.filter(c => !c.movimiento_id && !c.pago_aparte && c.estado !== 'cancelado');
  const enCamino = todas.filter(c => ['pedido', 'enviado'].includes(c.estado));
  const lista = vista === 'pagar' ? porPagar : vista === 'camino' ? enCamino : todas;
  const def = (arr, pred) => (arr.find(x => x.empresa_id === e && pred(x)) ?? arr.find(x => x.empresa_id === e))?.id;

  return (
    <>
      <Encabezado titulo="Compras en línea" sub="Compras de Amazon que llegan solas del correo · seguimiento y de dónde salió la plata" />
      {!conectado.length && (
        <div className="aviso error" style={{ marginBottom: 14 }}>
          Todavía no está conectado el correo. {ctx.esAdmin ? <Link href="/configuracion/correo">Conéctalo aquí</Link> : 'Pídele al administrador que lo conecte.'} Mientras tanto puedes agregar compras a mano abajo.
        </div>)}
      <section className="kpis">
        <div className="kpi"><div className="et">Por registrar el pago</div><div className="va">{porPagar.length}</div><div className="de">{cop(porPagar.reduce((s, c) => s + (c.total ?? 0), 0))}</div></div>
        <div className="kpi"><div className="et">En camino</div><div className="va">{enCamino.length}</div></div>
        <div className="kpi"><div className="et">Entregadas este mes</div><div className="va">{todas.filter(c => c.estado === 'entregado' && String(c.actualizado_en?.toISOString?.() ?? c.actualizado_en).slice(0, 7) === h.slice(0, 7)).length}</div></div>
      </section>

      <div className="filtros">{VISTAS.map(([k, t]) => <Link key={k} href={`/compras?ver=${k}`} className={vista === k ? 'activo' : ''}>{t}</Link>)}</div>

      {vista === 'pagar' && porPagar.length > 1 && (
        <details className="caja" style={{ marginBottom: 12 }}>
          <summary>¿Varias de estas ya están anotadas en el Libro diario? Márcalas todas de una vez</summary>
          <p className="muted">Quedan completadas sin crear otro egreso (para no cobrar dos veces). Se marcan todas las pendientes hasta la fecha que elijas.</p>
          <FormAccion action={marcarVariasYaRegistradas} boton="Marcar como ya registradas" className="mini" limpiar={false}
            confirmar="¿Marcar como ya registradas en el libro todas las compras pendientes hasta esa fecha?">
            <label>Hasta el <input type="date" name="hasta" defaultValue={porPagar[0]?.fecha ?? h} max={h} required /></label>
          </FormAccion>
        </details>)}

      {lista.length === 0 ? <Vacio>{vista === 'pagar' ? 'No hay compras pendientes por registrar el pago.' : 'No hay compras en esta vista.'}</Vacio> : (
        <div className="tarjetas-venta">
          {lista.map(c => {
            const [txt, tono] = ESTADO[c.estado];
            return (
              <article className="tarjeta-venta" key={c.id}>
                <div className="tv-cab">
                  <div><b>{c.producto ?? 'Producto sin nombre'}</b>
                    <div className="muted">{c.tienda}{c.numero_pedido ? ` · ${c.numero_pedido}` : ''} · {fecha(c.fecha)}{c.origen === 'manual' ? ' · a mano' : c.origen === 'pedido' ? ' · desde el pedido' : ''}</div></div>
                  <div style={{ textAlign: 'right' }}><b>{c.total ? cop(c.total) : '—'}</b><div><span className={`chip ${tono}`}>{txt}</span></div></div>
                </div>
                <div className="tv-datos">
                  {c.entrega_estimada && c.estado !== 'entregado' && <span>Llega: <b>{fecha(c.entrega_estimada)}</b></span>}
                  {c.pedido_numero && <span>Para el pedido de cliente <Link href={`/pedidos/${c.pedido_id}`}><b>{c.pedido_numero}</b></Link>{c.cliente ? ` · ${c.cliente}` : ''}
                    {' · '}el pedido está <b>{NOMBRE_ESTADO_PEDIDO[c.pedido_estado]}</b></span>}
                  {c.movimiento_id && <span className="pos">✓ Pagado {cop(c.pagado)} el {fecha(c.fecha_pago)} · {c.empresa} · {c.cuenta} · bolsillo {c.bolsillo}</span>}
                  {c.pago_aparte && <span className="pos">✓ Ya estaba registrada en el Libro diario</span>}
                  {c.entrada_id && <span className="pos">✓ Entró a la bodega de {c.entrada_empresa} · {puedeVerInventario(ctx) ? <Link href={`/inventario/doc/${c.entrada_id}`}>{numeroInv({ tipo: 'entrada', numero: c.entrada_numero })}</Link> : numeroInv({ tipo: 'entrada', numero: c.entrada_numero })}</span>}
                  {c.nota && <span className="muted">{c.nota}</span>}
                  {!c.total && !c.pago_aparte && <span className="muted">No se pudo leer el valor del correo: escríbelo al registrar el pago.</span>}
                </div>
                <div className="tv-acciones">
                  {!c.pedido_id && !c.entrada_id && c.estado !== 'cancelado' && ctx.puede('inventario') && <Link className="btn-sec btn-link" href={`/inventario/nuevo?tipo=entrada&compra=${c.id}`}>Llegó: sumar a la bodega</Link>}
                  {!c.pedido_id && !c.entrada_id && c.estado !== 'cancelado' && ctx.empresasCon('pedidos').length > 0 && (
                    <FormAccion action={enlazarCompraPedido} boton="Enlazar" className="mini" limpiar={false}>
                      <input type="hidden" name="compra_id" value={c.id} />
                      <label>¿Es para un pedido de cliente?<select name="pedido_id" defaultValue={c.pedido_id ?? ''}>
                        <option value="">No, es mercancía para la tienda</option>{pedidos.map(p => <option key={p.id} value={p.id}>{etiquetaPedido(p)}</option>)}</select></label>
                    </FormAccion>)}
                  {!c.movimiento_id && c.estado !== 'cancelado' && (
                    <FormAccion action={marcarYaRegistrada} boton={c.pago_aparte ? 'Deshacer: no estaba en el libro' : '✓ Ya está en el libro'} className="mini" limpiar={false}
                      confirmar={c.pago_aparte ? null : '¿Esta compra ya está anotada en el Libro diario? Queda completada sin crear otro egreso.'}>
                      <input type="hidden" name="compra_id" value={c.id} /><input type="hidden" name="valor" value={c.pago_aparte ? 'no' : 'si'} />
                    </FormAccion>)}
                  {!c.movimiento_id && !c.pago_aparte && c.estado !== 'cancelado' && (empresas.length ? (
                    <FormAccion action={pagarCompra} boton="Registrar pago" className="formulario" limpiar={false}>
                      <input type="hidden" name="compra_id" value={c.id} />
                      <label>Pagó la empresa<select name="empresa_id" defaultValue={e}>{empresas.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
                      <label>Cuenta / tarjeta<select name="cuenta_id" defaultValue={def(cuentas, x => x.tipo === 'banco')}><Grupos lista={cuentas} empresas={empresas} etiqueta={x => x.nombre} /></select></label>
                      <label>Bolsillo<select name="bolsillo_id" defaultValue={def(bolsillos, x => x.codigo === '75')}><Grupos lista={bolsillos} empresas={empresas} etiqueta={x => `${x.codigo} · ${x.nombre}`} /></select></label>
                      <label>Categoría<select name="categoria_id" defaultValue={c.pedido_id ? def(categorias, x => /pedidos de clientes/i.test(x.nombre)) : def(categorias, x => /^mercanc/i.test(x.nombre))}><Grupos lista={categorias} empresas={empresas} etiqueta={x => x.nombre} /></select></label>
                      <label>Valor pagado<input name="monto" inputMode="numeric" defaultValue={c.total ?? ''} required /></label>
                      <label>Fecha del pago<input type="date" name="fecha" defaultValue={c.fecha} required /></label>
                      <input type="hidden" name="pedido_id" value={c.pedido_id ?? ''} />
                    </FormAccion>) : <span className="muted">Necesitas permiso de Libro diario para registrar el pago.</span>)}
                  {c.movimiento_id && (
                    <FormAccion action={quitarPagoCompra} boton="Quitar pago registrado" className="mini" limpiar={false} confirmar="¿Quitar el pago? Se borra el egreso del libro.">
                      <input type="hidden" name="compra_id" value={c.id} /></FormAccion>)}
                  <details><summary>Corregir datos</summary>
                    <FormAccion action={guardarCompra} boton="Guardar" className="formulario" limpiar={false}>
                      <input type="hidden" name="compra_id" value={c.id} />
                      <label className="ancho">Producto<input name="producto" defaultValue={c.producto ?? ''} /></label>
                      <label>Valor<input name="total" inputMode="numeric" defaultValue={c.total ?? ''} /></label>
                      <label>Estado<select name="estado" defaultValue={c.estado}>{Object.entries(ESTADO).map(([k, [t]]) => <option key={k} value={k}>{t}</option>)}</select></label>
                      <label>Llega el<input type="date" name="entrega_estimada" defaultValue={c.entrega_estimada ?? ''} /></label>
                      <label className="ancho">Nota<input name="nota" defaultValue={c.nota ?? ''} /></label>
                    </FormAccion>
                    {!c.movimiento_id && <FormAccion action={borrarCompra} boton="Borrar compra" className="mini" limpiar={false} confirmar="¿Borrar esta compra de la lista?">
                      <input type="hidden" name="compra_id" value={c.id} /></FormAccion>}
                    {c.pedido_id && ctx.empresasCon('pedidos').length > 0 && (
                      <FormAccion action={enlazarCompraPedido} boton="Cambiar pedido" className="mini" limpiar={false}>
                        <input type="hidden" name="compra_id" value={c.id} />
                        <label>Pedido de cliente<select name="pedido_id" defaultValue={c.pedido_id}>
                          <option value="">No era para un pedido: es mercancía para la tienda</option>{pedidos.map(p => <option key={p.id} value={p.id}>{etiquetaPedido(p)}</option>)}</select></label>
                      </FormAccion>)}
                    {c.asunto && <p className="muted">Correo: “{c.asunto}”</p>}
                  </details>
                </div>
              </article>);
          })}
        </div>)}

      <section className="caja" style={{ marginTop: 16 }}>
        <details>
          <summary className="btn-sec" style={{ display: 'inline-block' }}>+ Agregar una compra a mano</summary>
          <FormAccion action={guardarCompra} boton="Agregar">
            <label>Tienda<input name="tienda" defaultValue="Amazon" /></label>
            <label>N° de pedido<input name="numero_pedido" placeholder="Opcional" /></label>
            <label>Fecha<input type="date" name="fecha" defaultValue={h} /></label>
            <label className="ancho">Producto<input name="producto" required /></label>
            <label>Valor<input name="total" inputMode="numeric" /></label>
            <label>Estado<select name="estado" defaultValue="pedido">{Object.entries(ESTADO).map(([k, [t]]) => <option key={k} value={k}>{t}</option>)}</select></label>
            <label>Llega el<input type="date" name="entrega_estimada" /></label>
          </FormAccion>
        </details>
        <p className="muted">Las compras de Amazon que registres aquí <b>no las registres también en el Libro diario</b>: al registrar el pago, la app crea el egreso sola.</p>
      </section>
    </>
  );
}
