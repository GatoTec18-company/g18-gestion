import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import ConectarCorreo from '@/components/formularios/ConectarCorreo';
import FormAccion from '@/components/formularios/FormAccion';
import { releerCorreos } from '@/servidor/correo';

export default async function ConfigCorreo({ searchParams }) {
  const ctx = await requerir(searchParams, 'configuracion');
  if (!ctx.esAdmin) redirect('/sin-permiso');
  const h = await headers();
  const url = `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('host')}/api/correo-compras`;
  const [ajuste, ultimos, revision] = await Promise.all([
    sql(`select actualizado_en from ajustes where clave = 'token_correo'`),
    sql(`select asunto, recibido_en, compra_id is not null leido from compras_correos order by recibido_en desc limit 8`),
    sql(`select actualizado_en, extract(epoch from now() - actualizado_en)::int / 60 minutos from ajustes where clave = 'correo_ultima_revision'`),
  ]);
  const rev = revision[0];
  const conectado = ajuste.length > 0;
  return (
    <section className="caja">
      <h2>Compras de Amazon desde el correo</h2>
      <p>Un pequeño programa dentro de tu Gmail revisa cada 15 minutos si llegó un correo de Amazon (compra, envío o entrega) y lo manda al apartado <b>Compras</b>. Corre en tu propia cuenta: nadie más ve tu correo y solo se mandan los correos de Amazon.</p>
      {rev && (rev.minutos <= 40
        ? <p className="aviso ok">✓ Funcionando solo: la última revisión del correo fue hace {rev.minutos} min.</p>
        : <p className="aviso error">El programa de Gmail no revisa hace {Math.round(rev.minutos / 60)} h. Abre script.google.com, proyecto G18 Amazon, y ejecuta <b>instalar</b> otra vez.</p>)}
      {conectado && <p className="aviso ok">Conectado desde el {new Date(ajuste[0].actualizado_en).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}.</p>}
      <ConectarCorreo url={url} conectado={conectado} />
      <h3 className="subt">Cómo instalarlo (una sola vez, desde el computador)</h3>
      <ol className="pasos">
        <li>Toca <b>Generar el programa para Gmail</b> y luego <b>Copiar programa</b>.</li>
        <li>Abre <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com</a> con la misma cuenta de Gmail donde llegan los correos de Amazon. Se abre un proyecto nuevo.</li>
        <li>Borra lo que aparece escrito y <b>pega</b> el programa. Arriba, cambia el nombre “Proyecto sin título” por <b>G18 Amazon</b> y toca el ícono de <b>guardar</b> 💾.</li>
        <li>En la lista de funciones de arriba (junto a “Depurar”) elige <b>instalar</b> y toca <b>▶ Ejecutar</b>.</li>
        <li>Google pide permiso: <b>Revisar permisos</b> → elige tu cuenta → si sale “Google no verificó esta app”, toca <b>Configuración avanzada</b> → <b>Ir a G18 Amazon</b> → <b>Permitir</b>. Es normal: la app es tuya.</li>
        <li>Listo. Trae las compras del último mes y desde ahí revisa solo cada 15 minutos. Míralas en <b>Compras</b>.</li>
      </ol>
      <h3 className="subt">Volver a leer los correos</h3>
      <p className="muted">Arma otra vez las compras a partir de los correos ya recibidos. Úsalo si una compra quedó mal leída. Las compras que ya tienen el pago registrado no se tocan.</p>
      <FormAccion action={releerCorreos} boton="Volver a leer los correos" className="mini" limpiar={false}
        confirmar="¿Volver a leer todos los correos? Las compras sin pago registrado se arman de nuevo (se pierden las correcciones hechas a mano en ellas)." />
      <h3 className="subt">Últimos correos recibidos</h3>
      {ultimos.length === 0 ? <p className="muted">Todavía no ha llegado ninguno.</p> : ultimos.map((u, i) => (
        <p key={i} className="muted" style={{ margin: '0 0 4px' }}>{new Date(u.recibido_en).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · {u.leido ? '✓' : '— ignorado'} · {u.asunto}</p>))}
    </section>
  );
}
