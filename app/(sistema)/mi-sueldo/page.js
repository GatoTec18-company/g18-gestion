import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop } from '@/lib/formato';
import { personalNomina } from '@/lib/nomina';
import { Encabezado } from '@/components/ui/Comunes';
import HojaSueldo from '@/components/ui/HojaSueldo';

// Lo que ve cada persona de la nómina: su sueldo, sus adelantos y pagos, y cuánto le falta. Solo lectura y solo lo suyo.
export default async function MiSueldo({ searchParams }) {
  const ctx = await contexto(searchParams);
  const [yo] = await sql('select id, forma_pago from personal_horas where usuario_id = $1', [ctx.usuario.id]);
  if (yo?.forma_pago === 'horas') redirect('/mis-horas');
  if (!yo) return (<>
    <Encabezado titulo="Mi sueldo" />
    <section className="caja"><p>Tu usuario no está ligado a nadie de la nómina. Pídele al administrador que te lo habilite en Nómina.</p></section>
  </>);
  const [p] = await personalNomina(yo.id);
  const c = p.cuenta;
  return (
    <>
      <Encabezado titulo="Mi sueldo" sub={`${p.nombre} · tus adelantos y pagos`} />
      {c && <section className="kpis">
        <div className="kpi"><div className="et">{c.falta < 0 ? 'Recibiste de más' : 'Te falta recibir'}</div><div className={`va ${c.falta < 0 ? 'neg' : ''}`}>{cop(Math.abs(c.falta))}</div></div>
        <div className="kpi"><div className="et">Sueldo {c.forma === 'mes' ? 'de este mes' : 'de esta quincena'}</div><div className="va">{cop(c.sueldo)}</div></div>
        <div className="kpi"><div className="et">Adelantos {c.forma === 'mes' ? 'de este mes' : 'de esta quincena'}</div><div className="va">{cop(c.adelantos)}</div></div>
      </section>}
      <section className="caja">
        <h2>Mi cuenta <small>lo más reciente arriba</small></h2>
        <HojaSueldo p={p} propia />
        <p className="muted">Si ves algo que no cuadra, díselo al administrador para que lo corrija.</p>
      </section>
    </>
  );
}
