'use client';
import Link from 'next/link';
import { useTransition } from 'react';
import { cambiarEmpresa } from '@/servidor/sesion';

// Enlace a una pantalla que trabaja con la empresa activa: si es de la otra, primero cambia a esa
export default function IrA({ empresa, activa, href, children, className }) {
  const [yendo, ir] = useTransition();
  if (empresa === activa) return <Link href={href} className={className}>{children}</Link>;
  return <a href={href} className={className} aria-busy={yendo} onClick={e => {
    e.preventDefault();
    const fd = new FormData(); fd.set('empresa', empresa);
    ir(async () => {
      await cambiarEmpresa(fd);
      window.location.assign(href);
    });
  }}>{children}</a>;
}
