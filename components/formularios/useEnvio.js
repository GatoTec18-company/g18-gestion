'use client';
import { startTransition, useActionState, useReducer, useState } from 'react';

// Envía el formulario a una acción del servidor SIN que React borre los campos
// (si hay un error, lo escrito se conserva; si sale bien, quien lo usa decide limpiar).
// preparar(fd): paso opcional antes de enviar (ej. comprimir la foto del comprobante).
// Cada envío lleva la empresa que se ve en pantalla (la guarda la página en <main data-empresa>)
export function agregarEmpresa(fd) {
  const id = typeof document !== 'undefined' && document.querySelector('main[data-empresa]')?.dataset.empresa;
  if (id && !fd.has('_empresa')) fd.set('_empresa', id);
  return fd;
}

// A veces React recibe la respuesta y no termina de pintarla: el dato quedó guardado pero el botón seguía
// en "Guardando…" (y alguien podía registrarlo dos veces). Un empujón la termina; si ya estaba lista, no hace nada.
export function useAccion(action) {
  const [, empujar] = useReducer(n => n + 1, 0);
  const enviar = async (previo, fd) => {
    try { return await action(previo, fd); }
    finally { for (const ms of [120, 400, 1200, 3000]) setTimeout(() => startTransition(empujar), ms); }   // también si la acción lleva a otra página
  };
  return useActionState(enviar, null);
}

export default function useEnvio(action, confirmar, preparar) {
  const [estado, accion, enviando] = useAccion(action);
  const [errorLocal, setErrorLocal] = useState(null);
  const onSubmit = async e => {
    e.preventDefault();
    if (confirmar && !window.confirm(confirmar)) return;
    let fd = new FormData(e.currentTarget);
    agregarEmpresa(fd);
    setErrorLocal(null);
    if (preparar) {
      try { fd = await preparar(fd); } catch (err) { setErrorLocal({ ok: false, mensaje: err.message }); return; }
    }
    startTransition(() => accion(fd));
  };
  return { estado: errorLocal ?? estado, enviando, onSubmit };
}
