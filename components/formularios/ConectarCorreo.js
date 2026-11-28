'use client';
import { useState } from 'react';
import useEnvio from './useEnvio';
import { generarClaveCorreo } from '@/servidor/correo';
import { scriptGmail } from '@/lib/scriptGmail';

export default function ConectarCorreo({ url, conectado }) {
  const { estado, enviando, onSubmit } = useEnvio(generarClaveCorreo, conectado ? '¿Generar una clave nueva? El programa que ya está en Gmail dejará de funcionar hasta que pegues el nuevo.' : null);
  const [copiado, setCopiado] = useState(false);
  const codigo = estado?.clave ? scriptGmail(url, estado.clave) : null;
  return (
    <div>
      <form onSubmit={onSubmit}>
        <button className="btn" disabled={enviando}>{enviando ? 'Generando…' : conectado ? 'Generar programa nuevo' : '1. Generar el programa para Gmail'}</button>
      </form>
      {estado?.mensaje && !estado.ok && <p className="aviso error">{estado.mensaje}</p>}
      {codigo && <>
        <p className="aviso ok">Listo. Copia este programa ahora: por seguridad no se vuelve a mostrar (si lo pierdes, generas otro).</p>
        <button type="button" className="btn-sec" onClick={async () => { await navigator.clipboard.writeText(codigo); setCopiado(true); }}>{copiado ? '✓ Copiado' : '📋 Copiar programa'}</button>
        <textarea readOnly value={codigo} rows={14} style={{ width: '100%', marginTop: 8, fontFamily: 'ui-monospace, monospace', fontSize: 12 }} onFocus={e => e.target.select()} />
      </>}
    </div>
  );
}
