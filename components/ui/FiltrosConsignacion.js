import { fecha } from '@/lib/formato';

// Filtros de período, empresa, consignatario y estado para el tablero y los reportes de consignación.
// Es un formulario GET: los filtros quedan en la dirección y sirven para el Excel.
export default function FiltrosConsignacion({ f, ocultos = {}, fechas = true, empresas = [], tiendas = [], estados = null, estadoInicial = '', buscar = null }) {
  const tienda = tiendas.find(t => t.id === f.c);
  const empresa = empresas.find(e => e.id === f.empresa);
  const estado = estados?.[f.estado || estadoInicial];
  return (
    <>
      <form className="filtros-form" method="get">
        {Object.entries(ocultos).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        {fechas && <>
          <label>Desde<input type="date" name="desde" defaultValue={f.desde} /></label>
          <label>Hasta<input type="date" name="hasta" defaultValue={f.hasta} /></label>
        </>}
        {empresas.length > 1 && (
          <label>Empresa<select name="e" defaultValue={f.empresa ?? ''}>
            <option value="">Todas</option>{empresas.map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
          </select></label>)}
        {tiendas.length > 1 && (
          <label>Consignatario<select name="c" defaultValue={f.c ?? ''}>
            <option value="">Todos</option>{tiendas.map(t => <option key={t.id} value={t.id}>{t.codigo} · {t.nombre}</option>)}
          </select></label>)}
        {estados && (
          <label>Estado<select name="estado" defaultValue={f.estado || estadoInicial}>
            {Object.entries(estados).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>)}
        {buscar && <label>Buscar<input type="search" name="q" defaultValue={f.q} placeholder={buscar} /></label>}
        <button className="btn-sec">Ver</button>
      </form>
      <p className="muted filtros-resumen">
        {fechas ? `Del ${fecha(f.desde)} al ${fecha(f.hasta)}` : 'Corte de hoy'}
        {empresa ? ` · ${empresa.nombre}` : ''}{tienda ? ` · ${tienda.codigo} · ${tienda.nombre}` : ''}
        {estado ? ` · ${estado}` : ''}{f.q ? ` · “${f.q}”` : ''}
      </p>
    </>
  );
}
