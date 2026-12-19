const fmt = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
export const cop = v => (v === null || v === undefined ? '—' : `${v < 0 ? '−' : ''}$${fmt.format(Math.abs(Math.round(v)))}`);
export const num = v => (v === null || v === undefined ? '—' : fmt.format(v));
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const nombreMes = m => { const [a, n] = m.split('-').map(Number); return `${MESES[n - 1]} ${a}`; };
export const fecha = d => { if (!d) return '—'; const [a, m, dd] = String(d).slice(0, 10).split('-'); return `${dd}/${m}/${a}`; };
export const mesVecino = (m, delta) => {
  const [a, n] = m.split('-').map(Number); const d = new Date(a, n - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
// Fecha y hora de Colombia: 20/12/2026 3:45 p. m.
export const fechaHora = d => (d ? new Date(d).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
