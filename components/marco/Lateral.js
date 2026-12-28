'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icono from '@/components/ui/Icono';

// Menú lateral. En el celular: barra superior con la marca y las alertas, y barra fija abajo
// con los módulos más usados; "Menú" despliega el menú completo por módulos.
export default function Lateral({ children, avisos = 0, barra = [] }) {
  const [abierto, setAbierto] = useState(false);
  const [destino, setDestino] = useState(null);
  const ruta = usePathname();
  useEffect(() => { setAbierto(false); setDestino(null); }, [ruta]);
  useEffect(() => { document.body.classList.toggle('menu-abierto', abierto); }, [abierto]);
  const actual = destino ?? ruta;
  const cabe = href => (href === '/' ? actual === '/' : actual === href || actual.startsWith(href + '/'));
  const activo = href => cabe(href) && !barra.some(([h]) => h.length > href.length && cabe(h));   // solo el más preciso: /ventas/nueva, no también /ventas
  const enBarra = barra.some(([h]) => activo(h));
  return (
    <aside className={`lateral${abierto ? ' abierto' : ''}`}>
      <div className="barra-movil">
        <div className="marca"><span className="logo">G18</span><span>Gestión</span></div>
        <Link href="/alertas" className="boton-menu" aria-label="Alertas"><Icono n="campana" />{avisos > 0 && <span className="contador">{avisos}</span>}</Link>
      </div>
      {/* al elegir una opción se cierra, aunque sea otra pestaña de la misma pantalla */}
      <div className="lateral-cuerpo" onClick={e => { if (e.target.closest('a')) setAbierto(false); }}>{children}</div>
      <nav className="barra-abajo" aria-label="Accesos rápidos">
        {barra.map(([href, txt, icono, contador]) => (
          <Link key={href} href={href} className={!abierto && activo(href) ? 'activo' : ''} onClick={() => { setAbierto(false); if (href !== ruta) setDestino(href); }}>
            <span className="ba-ico" aria-hidden="true"><Icono n={icono} />{contador ? <span className="contador">{contador}</span> : null}</span>{txt}
          </Link>
        ))}
        <button type="button" className={abierto || !enBarra ? 'activo' : ''} onClick={() => setAbierto(a => !a)} aria-expanded={abierto}>
          <span className="ba-ico" aria-hidden="true"><Icono n={abierto ? 'cerrar' : 'menu'} /></span>{abierto ? 'Cerrar' : 'Menú'}
        </button>
      </nav>
    </aside>
  );
}
