import { contexto } from '@/lib/sesion';
import { ROLES } from '@/lib/permisos';
import { Encabezado } from '@/components/ui/Comunes';
import FormAccion from '@/components/formularios/FormAccion';
import { cambiarMiClave, cambiarMiNombre } from '@/servidor/sesion';
import ActivarAvisos from '@/components/formularios/ActivarAvisos';
import { clavesPush } from '@/lib/push';

export default async function MiCuenta({ searchParams }) {
  const ctx = await contexto(searchParams);
  const u = ctx.usuario;
  const { publica } = await clavesPush();
  return (
    <>
      <Encabezado titulo="Mi cuenta" sub={u.email} />
      <section className="caja" id="avisos">
        <h2>Avisos en el teléfono <small>notificaciones de las alertas sin abrir la app</small></h2>
        <ActivarAvisos clavePublica={publica} />
        <p className="muted">Te llega una notificación (en la pantalla bloqueada y arriba del teléfono) cuando aparece una alerta nueva: un pago por vencer,
          una compra de Amazon sin registrar, un pedido atrasado o plata de Addi / Sumas Pay que no llegó. Solo lo nuevo, no lo repite, y no avisa de noche (9 p. m. a 7 a. m.).
          Actívalo en cada teléfono o computador donde lo quieras recibir.</p>
      </section>
      <div className="dos">
        <section className="caja">
          <h2>Mis datos</h2>
          <FormAccion action={cambiarMiNombre} boton="Guardar nombre" limpiar={false}>
            <label className="ancho">Nombre<input name="nombre" defaultValue={u.nombre} required maxLength={80} /></label>
          </FormAccion>
          <h3 className="subt">Mis empresas</h3>
          {u.empresas.map(e => <p key={e.id} style={{ margin: '0 0 4px' }}><b>{e.nombre}</b> <span className="muted">· {ROLES[e.rol]?.t ?? e.rol}</span></p>)}
          <p className="muted">El correo y los permisos los cambia el administrador.</p>
        </section>
        <section className="caja">
          <h2>Cambiar contraseña</h2>
          <FormAccion action={cambiarMiClave} boton="Cambiar contraseña">
            <label className="ancho">Contraseña actual<input name="actual" type="password" required autoComplete="current-password" /></label>
            <label>Nueva (mínimo 8)<input name="nueva" type="password" required minLength={8} autoComplete="new-password" /></label>
            <label>Repite la nueva<input name="nueva2" type="password" required minLength={8} autoComplete="new-password" /></label>
          </FormAccion>
        </section>
      </div>
    </>
  );
}
