import Link from 'next/link';
import { alertasRapidas } from '@/lib/alertas';
import { contexto } from '@/lib/sesion';
import { ROLES } from '@/lib/permisos';
import { sql } from '@/lib/db';
import Lateral from '@/components/marco/Lateral';
import Navegacion from '@/components/marco/Navegacion';
import Buscador from '@/components/marco/Buscador';
import SelectorEmpresa from '@/components/marco/SelectorEmpresa';
import Icono from '@/components/ui/Icono';
import { cerrarSesion } from '@/servidor/sesion';

export const dynamic = 'force-dynamic';

// Menú por grupos. Cada opción: [ruta, nombre, permiso, ícono (components/ui/Icono.js)]
const MENU = [
  [null, [['/', 'Panel', 'panel', 'inicio'], ['/alertas', 'Alertas', null, 'campana']]],
  ['Ventas y clientes', [
    ['/ventas', 'Ventas por confirmar', 'ventas_registrar', 'recibo'],
    ['/cartera', 'Seguimiento de ventas', 'cartera', 'tarjeta'],
    ['/pedidos', 'Pedidos bajo encargo', 'pedidos', 'caja'],
    ['/clientes', 'Clientes', 'clientes', 'personas'],
    ['/consignacion', 'Consignación', 'consignacion', 'tienda'],
    ['/mi-consignacion', 'Mi consignación', 'mi_consignacion', 'tienda'],
    ['/mi-tienda', 'Mi tienda', 'mi_tienda', 'tienda']]],
  ['Plata del día a día', [
    ['/libro', 'Libro diario', 'libro', 'libro'],
    ['/compras', 'Compras', 'compras', 'carrito'],
    ['/prestamos', 'Préstamos', 'libro', 'prestamo']]],
  ['Pagos y deudas', [
    ['/proveedores', 'Proveedores', 'proveedores', 'camion'],
    ['/creditos', 'Créditos y bancos', 'creditos', 'banco'],
    ['/gastos-fijos', 'Gastos fijos', 'gastos_fijos', 'pin'],
    ['/nomina', 'Nómina', 'nomina', 'nomina'],
    ['/horas', 'Horas trabajadas', 'horas', 'reloj'],
    ['/mis-horas', 'Mis horas', 'mis_horas', 'reloj'],
    ['/mi-sueldo', 'Mi sueldo', 'mi_sueldo', 'billete']]],
  ['Análisis', [
    ['/proyeccion', '¿Me alcanza la plata?', 'reportes', 'proyeccion'],
    ['/reportes', 'Reportes', 'reportes', 'barras'],
    ['/cierre', 'Cierre de mes', 'cierre', 'calendario']]],
  ['Administración', [
    ['/historial', 'Historial de cambios', 'admin', 'historial'],
    ['/configuracion', 'Configuración', 'configuracion', 'ajustes']]],
];
// Barra de abajo en el celular: las 4 primeras que la persona pueda ver, en este orden; lo demás va en "Más"
const BARRA = ['/mi-consignacion', '/mi-tienda', '/mis-horas', '/mi-sueldo', '/', '/libro', '/pedidos', '/compras', '/ventas', '/cartera', '/clientes', '/alertas'];

export default async function Sistema({ children }) {
  const ctx = await contexto();
  // "Mis horas" o "Mi sueldo" solo para quien está ligado a alguien de la nómina
  const [{ mis_horas: misHoras, mi_sueldo: miSueldo, mi_consig: miConsig, mi_tienda: miTienda }] = await sql(`select exists (select 1 from personal_horas where usuario_id = $1 and forma_pago = 'horas') mis_horas,
    exists (select 1 from personal_horas where usuario_id = $1 and forma_pago <> 'horas') mi_sueldo,
    exists (select 1 from consignatarios where usuario_id = $1 and activo) mi_consig,
    exists (select 1 from consig_empleados x join consignatarios c on c.id = x.consignatario_id where x.usuario_id = $1 and x.activo and c.activo) mi_tienda`, [ctx.usuario.id]);
  const ve = p => p === 'admin' ? ctx.esAdmin : p === 'mis_horas' ? misHoras : p === 'mi_sueldo' ? miSueldo : p === 'mi_consignacion' ? miConsig : p === 'mi_tienda' ? miTienda : !p || ctx.puede(p) || (p === 'ventas_registrar' && ctx.puede('ventas_ver_todas')) || (p === 'cartera' && ctx.puede('revision')) || (p === 'consignacion' && (ctx.puede('consignacion_ver') || ctx.puede('consignacion_autorizar')));
  const grupos = MENU.map(([t, its]) => [t, its.filter(([, , p]) => ve(p))]).filter(([, its]) => its.length);
  const avisos = await alertasRapidas(ctx);
  const rojas = avisos.filter(a => a.nivel === 'rojo').length;
  let pendientes = 0;
  if (ctx.puede('revision')) {
    pendientes = (await sql(`select count(*) n from ventas where empresa_id = any($1) and revision = 'pendiente'`, [ctx.empresasCon('revision')]))[0].n;
  }
  const contador = h => h === '/cartera' && pendientes ? pendientes : h === '/alertas' && avisos.length ? (rojas || avisos.length) : null;
  const todas = grupos.flatMap(([, its]) => its);
  const barra = BARRA.map(h => todas.find(x => x[0] === h)).filter(Boolean).slice(0, 4).map(([h, n, , i]) => [h, n.startsWith('¿Me') ? 'Plata' : /^Mis? /.test(n) ? n : n.split(' ')[0], i, contador(h)]);
  const fechaHoy = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
  const iniciales = ctx.usuario.nombre.split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  return (
    <div className="app">
      <Lateral avisos={rojas} barra={barra}>
        <div className="marca solo-escritorio"><span className="logo">G18</span><span>Gestión</span></div>
        <Navegacion grupos={grupos.map(([t, its]) => [t, its.map(([h, n, , i]) => [h, n, contador(h), i])])} />
        <div className="pie solo-celular">
          <Link href="/mi-cuenta" className="quien" title="Mi cuenta"><b>{ctx.usuario.nombre}</b><span>{ROLES[ctx.rol]?.t ?? ctx.rol} · Mi cuenta</span></Link>
          <form action={cerrarSesion}><button className="btn-salir">Cerrar sesión</button></form>
        </div>
      </Lateral>
      <div className="principal">
        <header className="superior no-imprimir">
          <SelectorEmpresa empresas={ctx.empresas} actual={ctx.empresa.id} />
          <Buscador pantallas={todas.map(([h, n, , i]) => [h, n, i])} />
          <div className="superior-der solo-escritorio">
            <span className="fecha-hoy"><Icono n="calendario" />{fechaHoy}</span>
            <Link href="/alertas" className="boton-menu" aria-label={`Notificaciones${avisos.length ? `: ${avisos.length}` : ''}`}><Icono n="campana" />{avisos.length > 0 && <span className="contador">{rojas || avisos.length}</span>}</Link>
            <details className="menu-usuario" name="menu-usuario">
              <summary><span className="avatar">{iniciales}</span><span className="menu-nombre"><b>{ctx.usuario.nombre}</b><small>{ROLES[ctx.rol]?.t ?? ctx.rol}</small></span></summary>
              <div><Link href="/mi-cuenta">Mi cuenta</Link><form action={cerrarSesion}><button>Cerrar sesión</button></form></div>
            </details>
          </div>
        </header>
        <main className="contenido" data-empresa={ctx.empresa.id}>{children}</main>
      </div>
    </div>
  );
}
