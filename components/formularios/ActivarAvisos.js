'use client';
import Icono from '@/components/ui/Icono';
import { useEffect, useState } from 'react';
import { guardarSuscripcion, probarAviso, quitarSuscripcion } from '@/servidor/avisos';

const aBytes = s => {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};
const datos = obj => { const fd = new FormData(); for (const [k, v] of Object.entries(obj)) fd.set(k, v); return fd; };

// Activar / apagar los avisos (notificaciones) de G18 en este teléfono o computador
export default function ActivarAvisos({ clavePublica }) {
  const [estado, setEstado] = useState('cargando'); // cargando | sin_soporte | instalar | bloqueado | apagado | activo
  const [sub, setSub] = useState(null);
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const instalada = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        return setEstado(ios && !instalada ? 'instalar' : 'sin_soporte');
      }
      if (ios && !instalada) return setEstado('instalar');
      if (Notification.permission === 'denied') return setEstado('bloqueado');
      const reg = await navigator.serviceWorker.register('/sw.js');
      const s = await reg.pushManager.getSubscription();
      setSub(s);
      setEstado(s ? 'activo' : 'apagado');
    })().catch(() => setEstado('sin_soporte'));
  }, []);

  async function activar() {
    setOcupado(true); setMsg(null);
    try {
      const permiso = await Notification.requestPermission();
      if (permiso !== 'granted') { setEstado(permiso === 'denied' ? 'bloqueado' : 'apagado'); return; }
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const s = (await reg.pushManager.getSubscription())
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(clavePublica) });
      const r = await guardarSuscripcion(null, datos({ suscripcion: JSON.stringify(s), dispositivo: navigator.userAgent }));
      setMsg(r); if (r?.ok) { setSub(s); setEstado('activo'); }
    } catch (e) {
      setMsg({ ok: false, mensaje: `No se pudieron activar los avisos: ${e?.message ?? e}` });
    } finally { setOcupado(false); }
  }

  async function apagar() {
    setOcupado(true); setMsg(null);
    try {
      if (sub) { await quitarSuscripcion(null, datos({ endpoint: sub.endpoint })); await sub.unsubscribe(); }
      setSub(null); setEstado('apagado'); setMsg({ ok: true, mensaje: 'Se apagaron los avisos en este dispositivo.' });
    } finally { setOcupado(false); }
  }

  async function probar() {
    setOcupado(true); setMsg(null);
    try { setMsg(await probarAviso(null, datos({}))); } finally { setOcupado(false); }
  }

  return (
    <div>
      {estado === 'cargando' && <p className="muted">Revisando este dispositivo…</p>}
      {estado === 'instalar' && <p className="aviso">En iPhone los avisos solo funcionan con la app instalada: en Safari toca <b>Compartir</b> → <b>Agregar a inicio</b>, abre G18 desde ese ícono y vuelve a esta pantalla.</p>}
      {estado === 'sin_soporte' && <p className="aviso">Este navegador no permite avisos. En iPhone usa la app instalada desde Safari (iOS 16.4 o más nuevo); en Android o computador, Chrome.</p>}
      {estado === 'bloqueado' && <p className="aviso error">Los avisos están bloqueados para G18. Actívalos en Ajustes del teléfono → Notificaciones → G18, y vuelve a esta pantalla.</p>}
      {estado === 'apagado' && <button className="btn" onClick={activar} disabled={ocupado}>{ocupado ? 'Activando…' : 'Activar avisos en este teléfono'}</button>}
      {estado === 'activo' && <div className="mini">
        <span><Icono n="listo" /> Los avisos están activos en este dispositivo.</span>
        <button className="btn-sec" onClick={probar} disabled={ocupado}>Mandar prueba</button>
        <button className="btn-sec" onClick={apagar} disabled={ocupado}>Apagar</button>
      </div>}
      {msg?.mensaje && <p className={`aviso ${msg.ok ? 'ok' : 'error'}`}>{msg.mensaje}</p>}
    </div>
  );
}
