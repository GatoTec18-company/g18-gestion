import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { requerir } from '@/lib/sesion';
import ConectarN8n from '@/components/formularios/ConectarN8n';
import FormAccion from '@/components/formularios/FormAccion';
import { desconectarN8n } from '@/servidor/integraciones';

const EJEMPLO = `{
  "encontrado": true,
  "cliente": "Jorman Pérez",
  "pedidos": [{
    "numero": "PED-012", "producto": "Pantalla HP 245 G7",
    "estado": "en_camino", "estado_texto": "Va en camino hacia nuestra tienda",
    "llega_a_tienda": "2026-12-04", "entrega_estimada": "2026-12-06",
    "valor": 450000, "abonado": 200000, "saldo": 250000,
    "resumen": "Pedido PED-012 (Pantalla HP 245 G7): Va en camino hacia nuestra tienda. ..."
  }],
  "resumen": "texto listo para que la IA lo use en la respuesta"
}`;

export default async function ConfigN8n({ searchParams }) {
  const ctx = await requerir(searchParams, 'configuracion');
  if (!ctx.esAdmin) redirect('/sin-permiso');
  const h = await headers();
  const url = `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('host')}/api/n8n/pedidos`;
  const ajuste = await sql(`select actualizado_en from ajustes where clave = 'token_n8n'`);
  const conectado = ajuste.length > 0;
  return (
    <section className="caja">
      <h2>Asistente de WhatsApp (n8n)</h2>
      <p>Cuando un cliente pregunta por WhatsApp “¿cómo va mi pedido?”, la IA de n8n consulta aquí con el <b>teléfono del cliente</b> y recibe sus pedidos: estado, cuándo llega, entrega estimada y saldo. No se comparten costos, ni la tienda donde se compró, ni el número de orden del proveedor.</p>
      <p className="muted">Se busca por los últimos 10 dígitos del teléfono guardado en el cliente del pedido (da igual si tiene +57, espacios o guiones). Por eso es importante que los vendedores escriban el teléfono del cliente al crear el pedido.</p>
      {conectado && <p className="aviso ok">Clave activa desde el {new Date(ajuste[0].actualizado_en).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}.</p>}
      <ConectarN8n conectado={conectado} />
      <h3 className="subt">Cómo configurarlo en n8n</h3>
      <ol className="pasos">
        <li>En tu flujo de n8n, agrega una herramienta (Tool) del agente de IA de tipo <b>HTTP Request</b>, con el nombre <b>consultar_pedidos</b>.</li>
        <li>Método <b>POST</b> · URL: <code>{url}</code></li>
        <li>En <b>Headers</b>: nombre <code>Authorization</code>, valor: el que copiaste arriba (empieza por <code>Bearer</code>).</li>
        <li>En <b>Body</b> (JSON): <code>{'{ "telefono": "{{ número de WhatsApp del cliente }}" }'}</code>.</li>
        <li>En la descripción de la herramienta escribe: <i>“Consulta el estado de los pedidos del cliente con su número de teléfono. Úsala cuando pregunte por su pedido.”</i></li>
        <li>En las instrucciones del agente agrega: <i>“Responde con la información del campo resumen. Si no hay pedidos, pide el nombre del cliente o el número del pedido (PED-…) y avisa que un asesor lo revisa.”</i></li>
      </ol>
      <h3 className="subt">Lo que responde</h3>
      <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{EJEMPLO}</pre>
      {conectado && <>
        <h3 className="subt">Desconectar</h3>
        <FormAccion action={desconectarN8n} boton="Desconectar n8n" className="mini" limpiar={false} confirmar="¿Desconectar? La IA ya no podrá consultar los pedidos." />
      </>}
    </section>
  );
}
