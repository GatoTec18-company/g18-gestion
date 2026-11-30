'use client';
import { useState } from 'react';
import useEnvio from './useEnvio';
import { generarClaveN8n } from '@/servidor/integraciones';

export default function ConectarN8n({ conectado }) {
  const { estado, enviando, onSubmit } = useEnvio(generarClaveN8n, conectado ? '¿Generar una clave nueva? n8n dejará de funcionar hasta que pegues la nueva.' : null);
  const [copiado, setCopiado] = useState(false);
  const valor = estado?.clave ? `Bearer ${estado.clave}` : null;
  return (
    <div>
      <form onSubmit={onSubmit}>
        <button className="btn" disabled={enviando}>{enviando ? 'Generando…' : conectado ? 'Generar clave nueva' : 'Generar clave para n8n'}</button>
      </form>
      {estado?.mensaje && !estado.ok && <p className="aviso error">{estado.mensaje}</p>}
      {valor && <>
        <p className="aviso ok">Cópiala ahora: por seguridad no se vuelve a mostrar (si la pierdes, generas otra).</p>
        <button type="button" className="btn-sec" onClick={async () => { await navigator.clipboard.writeText(valor); setCopiado(true); }}>{copiado ? '✓ Copiada' : '📋 Copiar valor de Authorization'}</button>
        <input readOnly value={valor} style={{ width: '100%', marginTop: 8, fontFamily: 'ui-monospace, monospace' }} onFocus={e => e.target.select()} />
      </>}
    </div>
  );
}
