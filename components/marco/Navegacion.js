'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import Icono from '@/components/ui/Icono';

// Qué tanto corresponde una opción del menú a la pantalla actual (gana la más específica; 0 = nada)
function cercania(href, ruta, tab) {
  const [camino, q] = href.split('?');
  if (q) return ruta === camino && q === tab ? href.length : 0;
  return ruta === camino || (camino !== '/' && ruta.startsWith(`${camino}/`)) ? camino.length : 0;
}

// Menú lateral por módulos: el que tiene varias subsecciones se despliega; solo queda uno abierto a la vez.
// En el celular se abre con el botón "Menú" de la barra de abajo.
export default function Navegacion({ modulos }) {
  const ruta = usePathname(), sp = useSearchParams(), k = sp.has('tipo') ? 'tipo' : 'tab', tab = `${k}=${sp.get(k)}`;
  const [destino, setDestino] = useState(null);   // marca la opción apenas se toca, sin esperar a que cargue
  let actual = destino, mejor = 0;
  if (!actual) for (const m of modulos) for (const [href] of m.subs) { const c = cercania(href, ruta, tab); if (c > mejor) { mejor = c; actual = href; } }
  const suyo = modulos.find(m => m.subs.some(([h]) => h === actual))?.t ?? null;
  const [abierto, setAbierto] = useState(suyo);
  useEffect(() => { setDestino(null); }, [ruta, tab]);
  useEffect(() => { setAbierto(suyo); }, [suyo]);
  const enlace = (href, clase, contenido) => (
    <Link key={href} href={href} className={`${clase}${href === actual ? ' activo' : ''}`} aria-current={href === actual ? 'page' : undefined} onClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && href !== actual) setDestino(href); }}>{contenido}</Link>);
  return (
    <nav className="nav" aria-label="Menú principal">
      {modulos.map((m, i) => {
        const cab = <><span className="nav-ico" aria-hidden="true"><Icono n={m.icono} /></span><span className="nav-txt">{m.t}</span></>;
        const total = m.subs.reduce((s, [, , n]) => s + (n ?? 0), 0);
        if (m.subs.length === 1) return enlace(m.subs[0][0], 'nav-mod', <>{cab}{total > 0 && <span className="contador">{total}</span>}</>);
        const ab = abierto === m.t;
        return (
          <div key={m.t}>
            <button type="button" className={`nav-mod${suyo === m.t ? ' dentro' : ''}`} aria-expanded={ab} aria-controls={`mod-${i}`} onClick={() => setAbierto(ab ? null : m.t)}>
              {cab}{!ab && total > 0 && <span className="contador">{total}</span>}<span className="nav-flecha" aria-hidden="true"><Icono n="flecha" /></span>
            </button>
            <div className="nav-subs" id={`mod-${i}`} hidden={!ab}>
              {m.subs.map(([href, txt, n]) => enlace(href, '', <><span className="nav-txt">{txt}</span>{n ? <span className="contador">{n}</span> : null}</>))}
            </div>
          </div>);
      })}
    </nav>
  );
}
