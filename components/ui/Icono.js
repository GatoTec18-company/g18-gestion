// Íconos de línea de la app (24×24, del color del texto donde se ponen)
const T = {
  inicio: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5', campana: 'M6 9a6 6 0 0112 0c0 6 2.5 7 2.5 8h-17c0-1 2.5-2 2.5-8M10 21h4',
  recibo: 'M5 3v18l2.5-1.5L10 21l2-1.5 2 1.5 2.5-1.5L19 21V3zM9 8h6M9 12h6', tarjeta: 'M3 6h18v12H3zM3 10h18M7 15h3',
  caja: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', personas: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7M3 20c0-3.5 2.5-6 6-6s6 2.5 6 6M16 4.5a3.5 3.5 0 010 6M17.5 14.5c2 .7 3.5 2.700 3.500 5.500',
  tienda: 'M4 10v11h16V10M3 9l2-6h14l2 6a3 3 0 01-6 0 3 3 0 01-6 0 3 3 0 01-6 0M10 21v-6h4v6', libro: 'M5 4h13v16H7a2 2 0 01-2-2zM5 18a2 2 0 012-2h11M9 8h5',
  carrito: 'M3 4h2.500l2.500 11h10l2-8H6.500M9 20a1 1 0 100-.01M17 20a1 1 0 100-.01', prestamo: 'M4 8h13l-3-3M20 16H7l3 3', camion: 'M2 6h12v11H2zM14 10h4l4 4v3h-8M7 19.500a2 2 0 100-4 2 2 0 000 4M18 19.500a2 2 0 100-4 2 2 0 000 4',
  banco: 'M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18', pin: 'M12 21s7-6.500 7-12a7 7 0 00-14 0c0 5.500 7 12 7 12M12 11.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5', nomina: 'M9 11a4 4 0 100-8 4 4 0 000 8M2 21c0-4 3-7 7-7 1 0 2 .2 3 .6M18 13v8M20.500 14.500h-3.500a1.500 1.500 0 000 3h2a1.500 1.500 0 010 3H15.500',
  reloj: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 7v5l3 2', billete: 'M3 6h18v12H3zM12 15a3 3 0 100-6 3 3 0 000 6M6.500 9.500v0M17.500 14.500v0', proyeccion: 'M3 17l6-6 4 4 8-9M15 6h6v6', barras: 'M4 21V10M10 21V4M16 21v-8M21 21H3',
  calendario: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4', historial: 'M4 5v5h5M4.500 10A8.500 8.500 0 113.500 13.500M12 8v4l3 2', ajustes: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 9.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5M8 19.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5',
  descargar: 'M12 4v11M7 11l5 5 5-5M5 20h14', clip: 'M20 11l-8.500 8.500a5 5 0 01-7-7L13 4a3.300 3.300 0 015 5l-8.500 8.500a1.700 1.700 0 01-2.500-2.500L14.500 7.500', imprimir: 'M7 9V3h10v6M7 18H4v-7a2 2 0 012-2h12a2 2 0 012 2v7h-3M7 14h10v7H7z',
  editar: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4', candado: 'M5 11h14v10H5zM8 11V8a4 4 0 018 0v3', basura: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6', listo: 'M12 21a9 9 0 100-18 9 9 0 000 18M8 12l3 3 5-6', volver: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3', buscar: 'M11 18a7 7 0 100-14 7 7 0 000 14M16 16l5 5', correo: 'M3 5h18v14H3zM3 6l9 7 9-7',
  flecha: 'M6 9l6 6 6-6', menu: 'M4 7h16M4 12h16M4 17h16', cerrar: 'M6 6l12 12M18 6L6 18', meta: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 16.500a4.500 4.500 0 100-9 4.500 4.500 0 000 9M12 12v0', baja: 'M3 7l6 6 4-4 8 9M15 18h6v-6', alerta: 'M12 4l9.500 16h-19zM12 10v4M12 17v0',
};
// Las alertas guardan un emoji (también sale en los avisos del teléfono); aquí se dibuja como ícono
const EMOJI = { '🧾': 'recibo', '🏦': 'banco', '📌': 'pin', '🤝': 'prestamo', '🛒': 'carrito', '📧': 'correo', '🏪': 'tienda', '💵': 'billete', '💰': 'billete', '📋': 'libro', '↩️': 'volver', '📦': 'caja', '💳': 'tarjeta', '🔒': 'candado', '🔎': 'buscar' };
export default function Icono({ n }) {
  return <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={T[n] ?? T[EMOJI[n]] ?? T.campana} /></svg>;
}
