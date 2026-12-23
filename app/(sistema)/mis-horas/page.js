import { redirect } from 'next/navigation';
import { sql } from '@/lib/db';
import { contexto } from '@/lib/sesion';
import { cop } from '@/lib/formato';
import { hojaPersona, parametrosHoras } from '@/lib/horas';
import { Encabezado } from '@/components/ui/Comunes';
import HojaHoras, { horasTxt } from '@/components/ui/HojaHoras';

// Lo que ve la persona que se paga por horas: cuánto le debe la empresa, sus días y sus pagos. Solo lectura.
export default async function MisHoras({ searchParams }) {
  const ctx = await contexto(searchParams);
  const [p] = await sql('select id, nombre, valor_hora, forma_pago from personal_horas where usuario_id = $1', [ctx.usuario.id]);
  if (p && p.forma_pago !== 'horas') redirect('/mi-sueldo');
  if (!p) return (<>
    <Encabezado titulo="Mis horas" />
    <section className="caja"><p>Tu usuario no está ligado a nadie del personal por horas. Pídele al administrador que te lo habilite en Horas trabajadas.</p></section>
  </>);
  const [hoja, par] = await Promise.all([hojaPersona(p.id), parametrosHoras()]);
  const pagado = hoja.filas.filter(f => f.clase === 'pago').reduce((s, f) => s + Number(f.monto), 0);
  const ganado = hoja.filas.filter(f => f.clase === 'horas').reduce((s, f) => s + f.valor, 0);
  return (
    <>
      <Encabezado titulo="Mis horas" sub={`${p.nombre} · tus días trabajados y lo que se te ha pagado`} />
      <section className="kpis">
        <div className="kpi"><div className="et">Te debe la empresa</div><div className={`va ${hoja.saldo > 0 ? 'neg' : ''}`}>{cop(Math.max(0, hoja.saldo))}</div>
          {hoja.pendientes.length > 0 && <div className="de">{hoja.pendientes.length} {hoja.pendientes.length === 1 ? 'día' : 'días'} sin pagar</div>}</div>
        <div className="kpi"><div className="et">Valor de tu hora</div><div className="va">{cop(Number(p.valor_hora) || par.valorHora)}</div></div>
        <div className="kpi"><div className="et">Trabajado en total</div><div className="va">{horasTxt(hoja.horas)}</div><div className="de">{cop(ganado)} · {hoja.dias} días</div></div>
        <div className="kpi"><div className="et">Pagado en total</div><div className="va">{cop(pagado)}</div></div>
      </section>
      <section className="caja">
        <h2>Mi historial <small>lo más reciente arriba</small></h2>
        <HojaHoras hoja={hoja} quien="La empresa te debe" />
        <p className="muted">Si ves algo que no cuadra (un día que falta o unas horas mal anotadas), díselo al administrador para que lo corrija.</p>
      </section>
    </>
  );
}
