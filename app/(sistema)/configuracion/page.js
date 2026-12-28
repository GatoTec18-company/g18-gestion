import Icono from '@/components/ui/Icono';
import { uno } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import { mesActual } from '@/lib/fechas';
import { nombreMes } from '@/lib/formato';
import FormAccion from '@/components/formularios/FormAccion';
import { guardarEmpresa, guardarMetaConjunta } from '@/servidor/configuracion';
import { metaConjunta, veTodasLasEmpresas } from '@/lib/metaConjunta';
import { cop } from '@/lib/formato';

export default async function ConfigEmpresa({ searchParams }) {
  const ctx = await requerir(searchParams, 'configuracion');
  const { empresa, usuario } = ctx;
  const esAdmin = usuario.empresas.every(x => x.rol === 'admin');
  const mes = mesActual();
  const [e, conjunta, veTodas] = await Promise.all([
    uno('select nombre, nit, ventas_mueven_caja, telefono, direccion, ciudad, pie_recibo from empresas where id = $1', [empresa.id]),
    metaConjunta(`${mes}-01`),
    veTodasLasEmpresas(ctx, 'configuracion'),
  ]);
  return (
    <section className="caja">
      <h2>Datos de la empresa</h2>
      <FormAccion action={guardarEmpresa} boton="Guardar" limpiar={false}>
        <label>Nombre<input name="nombre" defaultValue={e.nombre} required /></label>
        <label>NIT<input name="nit" defaultValue={e.nit ?? ''} /></label>
        <label>Teléfono / WhatsApp<input name="telefono" defaultValue={e.telefono ?? ''} inputMode="tel" /></label>
        <label>Dirección<input name="direccion" defaultValue={e.direccion ?? ''} /></label>
        <label>Ciudad<input name="ciudad" defaultValue={e.ciudad ?? ''} /></label>
        <label className="ancho">Mensaje al pie del recibo<input name="pie_recibo" defaultValue={e.pie_recibo ?? ''} maxLength={200} placeholder="Ej. Garantía según condiciones del fabricante. ¡Gracias por su compra!" /></label>
        <label className="casilla ancho" style={{ flexDirection: 'row' }}>
          <input type="checkbox" name="ventas_mueven_caja" defaultChecked={e.ventas_mueven_caja} />
          <span>Las ventas, abonos y cobros que registra el personal entran a la caja
            <small>Desactivado (recomendado): la caja se lleva con el total del día en el Libro diario y lo que registra el personal es de control.
              Actívalo solo si dejas de registrar el total del día, para no sumar dos veces.</small></span>
        </label>
      </FormAccion>
      {veTodas && <>
        <h3 className="subt">Meta de ventas conjunta (las dos empresas)</h3>
        <p className="muted">Una sola meta para G18 y Gatotec juntas: se compara contra la suma de lo que venden las dos.
          {conjunta.meta ? ` Este mes (${nombreMes(mes)}): ${cop(conjunta.ventas)} de ${cop(conjunta.meta)} · ${Math.round(conjunta.ventas / conjunta.meta * 100)} %.` : ` ${nombreMes(mes)} todavía no tiene meta.`}</p>
        <FormAccion action={guardarMetaConjunta} boton="Guardar meta" limpiar={false}>
          <label>Mes<input type="month" name="mes" defaultValue={mes} required /></label>
          <label>Meta conjunta<input name="meta_ventas" inputMode="numeric" defaultValue={conjunta.meta ?? ''} placeholder="Ej. 150000000" /></label>
        </FormAccion>
        <p className="muted">Para cambiar la meta de otro mes, elige el mes y escribe el valor. Déjala vacía para quitarla.</p>
      </>}
      {esAdmin && <>
        <h3 className="subt">Respaldo de los datos</h3>
        <p className="muted">Descarga una copia de todo (las dos empresas) para guardarla en tu computador o en Drive. No incluye contraseñas.
          Hazlo al menos una vez al mes, después del cierre.</p>
        <a className="btn-sec btn-link" href="/api/respaldo" download><Icono n="descargar" /> Descargar respaldo</a>
      </>}
    </section>
  );
}
