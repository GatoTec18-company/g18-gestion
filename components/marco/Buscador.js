'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Icono from '@/components/ui/Icono';

const sinTildes = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Buscador general (⌘K o Ctrl+K): pantallas del menú y registros que la persona puede ver
export default function Buscador({ pantallas }) {
  const [q, setQ] = useState(''), [abierto, setAbierto] = useState(false), [grupos, setGrupos] = useState([]), [estado, setEstado] = useState('listo'), [i, setI] = useState(0);
  const caja = useRef(null), campo = useRef(null), router = useRouter();
  const texto = q.trim();
  useEffect(() => {
    const tecla = e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); campo.current?.focus(); campo.current?.select(); } };
    const fuera = e => { if (!caja.current?.contains(e.target)) setAbierto(false); };
    document.addEventListener('keydown', tecla); document.addEventListener('pointerdown', fuera);
    return () => { document.removeEventListener('keydown', tecla); document.removeEventListener('pointerdown', fuera); };
  }, []);
  useEffect(() => {
    setI(0);
    if (texto.length < 2) { setGrupos([]); setEstado('listo'); return; }
    const control = new AbortController();
    setEstado('buscando');
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/buscar?q=${encodeURIComponent(texto)}`, { signal: control.signal });
        if (!r.ok) throw new Error();
        setGrupos((await r.json()).grupos); setEstado('listo');
      } catch (e) { if (e.name !== 'AbortError') { setGrupos([]); setEstado('error'); } }
    }, 220);
    return () => { clearTimeout(t); control.abort(); };
  }, [texto]);
  const todos = useMemo(() => {
    const p = texto.length < 2 ? [] : pantallas.filter(([, n, , m]) => sinTildes(`${n} ${m}`).includes(sinTildes(texto))).slice(0, 5).map(([href, n, icono, m]) => ({ href, texto: n, icono, detalle: n === m ? 'Ir a la pantalla' : m }));
    return [...(p.length ? [{ titulo: 'Pantallas', filas: p }] : []), ...grupos];
  }, [texto, grupos, pantallas]);
  const filas = todos.flatMap(g => g.filas);
  const ir = f => { if (!f) return; setAbierto(false); setQ(''); campo.current?.blur(); router.push(f.href); };
  const teclas = e => {
    if (e.key === 'Escape') { setAbierto(false); campo.current?.blur(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setI(k => Math.min(filas.length - 1, k + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI(k => Math.max(0, k - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); ir(filas[i]); }
  };
  let k = -1;
  return (
    <div className="buscador" ref={caja}>
      <Icono n="buscar" />
      <input ref={campo} value={q} onChange={e => { setQ(e.target.value); setAbierto(true); }} onFocus={() => setAbierto(true)} onKeyDown={teclas} placeholder="Buscar…"
        role="combobox" aria-expanded={abierto && texto.length > 1} aria-controls="resultados" aria-activedescendant={filas[i] ? `res-${i}` : undefined} aria-label="Buscar en toda la app" autoComplete="off" maxLength={60} />
      <kbd>⌘K</kbd>
      {abierto && texto.length > 1 && (
        <div className="resultados" id="resultados" role="listbox">
          {todos.map(g => <div key={g.titulo} role="group" aria-label={g.titulo}><div className="nav-titulo">{g.titulo}</div>
            {g.filas.map(f => { k++; const este = k; return (
              <button type="button" role="option" id={`res-${este}`} aria-selected={este === i} key={`${f.href}${este}`} tabIndex={-1} onPointerMove={() => setI(este)} onClick={() => ir(f)}>
                <Icono n={f.icono} /><span><b>{f.texto}</b><small>{f.detalle}</small></span></button>); })}</div>)}
          {filas.length === 0 && <p className="vacio">{estado === 'buscando' ? 'Buscando…' : estado === 'error' ? 'No se pudo buscar. Revisa el internet e intenta de nuevo.' : `Nada coincide con “${texto}”.`}</p>}
        </div>)}
    </div>
  );
}
