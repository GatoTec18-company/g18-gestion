'use client';
import { useEffect, useState } from 'react';
import { moverGarantia, recibirGarantia } from '@/servidor/garantias';
import CamposCliente from './CamposCliente';
import FormAccion from './FormAccion';
import useEnvio from './useEnvio';

export default function FormGarantia({ venta, lineas, conCliente, clientes, hoy }) {
  const { estado, enviando, onSubmit } = useEnvio(recibirGarantia);
  const [envio, setEnvio] = useState(''), [k, setK] = useState(lineas?.length === 1 ? '0' : '');
  useEffect(() => setEnvio(crypto.randomUUID()), []);
  const l = lineas?.[k];
  return (
    <form onSubmit={onSubmit}>
      <input type="hidden" name="envio" value={envio} />{venta && <input type="hidden" name="venta_id" value={venta} />}
      <section className="caja"><h2>1. ¿Qué trae el cliente?</h2>
        <div className="formulario">
          {lineas ? <><label className="ancho">Producto de la venta<select value={k} onChange={e => setK(e.target.value)} required><option value="" disabled>Elegir…</option>{lineas.map((x, i) => <option key={i} value={i}>{x.descripcion}</option>)}</select></label><input type="hidden" name="producto" value={l?.descripcion ?? ''} /></>
            : <label className="ancho">Producto<input name="producto" required maxLength={200} /></label>}
          {l?.seriales?.length > 1 ? <label>Serial o IMEI<select name="serial" key={k} required defaultValue=""><option value="" disabled>Elegir…</option>{l.seriales.map(s => <option key={s}>{s}</option>)}</select></label>
            : <label>Serial o IMEI<input name="serial" key={k} defaultValue={l?.seriales?.[0] ?? ''} maxLength={80} placeholder="Opcional" /></label>}
          {!venta && <label>¿Cuándo lo compró?<input type="date" name="comprado_en" max={hoy} /></label>}
          <label className="ancho">¿Qué le pasa?<textarea name="falla" rows={2} required maxLength={500} placeholder="No prende, no carga, sin sonido…" /></label>
          <label className="ancho">¿Con qué lo entrega?<input name="entrega_con" maxLength={200} placeholder="Caja, cargador, cable… y en qué estado llega" /></label>
        </div></section>
      <section className="caja"><h2>2. {conCliente ? '¿Para cuándo?' : '¿De quién es?'}</h2>
        <div className="formulario">{!conCliente && <CamposCliente clientes={clientes} obligatorio={false} />}
          <label>Fecha prometida<input type="date" name="prometida" min={hoy} /><small className="muted">Opcional. La app avisa si se pasa</small></label></div></section>
      <p><button className="btn" disabled={enviando || !envio}>{enviando ? 'Guardando…' : 'Recibir garantía'}</button></p>
      {estado?.mensaje && <p role="status" className={`aviso ${estado.ok ? 'ok' : 'error'}`}>{estado.mensaje}</p>}
    </form>
  );
}

export function PasoGarantia({ g, estados, resultados, sugerido, hoy }) {
  const [e, setE] = useState(sugerido);
  const cierra = ['lista', 'entregada'].includes(e);
  return (
    <FormAccion action={moverGarantia} boton="Guardar">
      <input type="hidden" name="id" value={g.id} />
      <label>¿En qué va?<select name="estado" value={e} onChange={x => setE(x.target.value)}>{estados.map(([v, t]) => <option key={v} value={v}>{t}{v === g.estado ? ' (así está)' : ''}</option>)}</select></label>
      {e === 'proveedor' && <label>¿A quién se le mandó?<input name="proveedor" defaultValue={g.proveedor ?? ''} required maxLength={120} /></label>}
      {cierra && <label>¿Cómo se resolvió?<select name="resultado" required defaultValue={g.resultado ?? ''}><option value="" disabled>Elegir…</option>{resultados.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>}
      {e !== 'entregada' ? <label>Fecha prometida<input type="date" name="prometida" defaultValue={g.prometida ?? ''} min={g.prometida && g.prometida < hoy ? g.prometida : hoy} /></label> : <input type="hidden" name="prometida" value={g.prometida ?? ''} />}
      <label className="ancho">Nota<input name="nota" maxLength={500} placeholder="Opcional: qué dijo el proveedor, qué se le hizo…" /></label>
    </FormAccion>
  );
}
