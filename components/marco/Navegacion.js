'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icono from '@/components/ui/Icono';

// Menú lateral por grupos (en el celular se abre con el botón "Más" de la barra de abajo)
export default function Navegacion({ grupos }) {
  const ruta = usePathname();
  const [destino, setDestino] = useState(null);   // marca el módulo apenas se toca, sin esperar a que cargue
  useEffect(() => { setDestino(null); }, [ruta]);
  const actual = destino ?? ruta;
  const activo = href => (href === '/' ? actual === '/' : actual === href || actual.startsWith(href + '/'));
  return (
    <nav className="nav">
      {grupos.map(([titulo, items]) => (
        <div key={titulo ?? 'inicio'} className="nav-grupo">
          {titulo && <div className="nav-titulo">{titulo}</div>}
          {items.map(([href, txt, contador, icono]) => (
            <Link key={href} href={href} className={activo(href) ? 'activo' : ''} onClick={() => href !== ruta && setDestino(href)}>
              <span className="nav-ico" aria-hidden="true"><Icono n={icono} /></span><span className="nav-txt">{txt}</span>{contador ? <span className="contador">{contador}</span> : null}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}
