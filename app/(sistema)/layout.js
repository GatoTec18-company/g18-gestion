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
import { atiendeGarantias } from '@/lib/garantias';
import { veVendidos } from '@/lib/ventasProductos';
import { cerrarSesion } from '@/servidor/sesion';

export const dynamic = 'force-dynamic';

// Menú por módulos: [módulo, ícono, subsecciones]. Cada subsección: [ruta, nombre, permiso].
// Las alertas no van aquí: están en la campana de arriba.
const MENU = [
  ['Dashboard', 'inicio', [['/', 'Dashboard', 'panel']]],
  ['Ventas', 'recibo', [
    ['/ventas/nueva', 'Vender', 'vender'],
    ['/ventas', 'Todas las ventas', 'ventas_registrar'],
    ['/ventas/cierre', 'Cierre del día', 'libro'],
    ['/ventas/productos', 'Productos vendidos', 'vendidos'],
    ['/ventas/vendedores', 'Ventas por vendedor', 'ventas_ver_todas'],
    ['/garantias', 'Garantías', 'garantias'],
    ['/pedidos', 'Pedidos bajo encargo', 'pedidos']]],
  ['Inventario', 'caja', [
    ['/inventario', 'Productos y existencias', 'inventario'],
    ['/inventario?tab=contar', 'Contar la bodega', 'inventario_contar'],
    ['/inventario/nuevo?tipo=entrada', 'Llegó mercancía', 'inventario_contar'],
    ['/inventario?tab=movimientos', 'Movimientos', 'inventario'],
    ['/consignacion', 'Consignación', 'consignacion'],
    ['/consignacion?tab=entregas', 'Entregas a tiendas', 'consignacion'],
    ['/mi-consignacion', 'Mi consignación', 'mi_consignacion'],
    ['/mi-tienda', 'Mi tienda', 'mi_tienda']]],
  ['Compras', 'carrito', [
    ['/compras/nueva', 'Registrar compra', 'proveedores'],
    ['/compras', 'Compras en línea', 'compras']]],
  ['Finanzas y caja', 'billete', [
    ['/caja', 'Caja y bancos', 'libro'],
    ['/libro', 'Libro diario', 'libro'],
    ['/gastos-fijos', 'Gastos', 'gastos_fijos'],
    ['/creditos', 'Créditos y bancos', 'creditos'],
    ['/prestamos', 'Préstamos', 'libro'],
    ['/cierre', 'Cierre de mes', 'cierre']]],
  ['Cartera', 'tarjeta', [
    ['/cartera/saldos', 'Me deben y debo', 'cartera'],
    ['/cartera', 'Seguimiento de ventas', 'cartera'],
    ['/consignacion?tab=cartera', 'Cartera de tiendas', 'consignacion']]],
  ['Clientes y proveedores', 'personas', [
    ['/clientes', 'Clientes', 'clientes'],
    ['/proveedores', 'Proveedores', 'proveedores']]],
  ['Personal', 'nomina', [
    ['/nomina', 'Nómina', 'nomina'],
    ['/horas', 'Horas trabajadas', 'horas'],
    ['/mis-horas', 'Mis horas', 'mis_horas'],
    ['/mi-sueldo', 'Mi sueldo', 'mi_sueldo']]],
  ['Informes', 'barras', [
    ['/reportes', '¿A dónde se fue la plata?', 'reportes'],
    ['/utilidad', 'Utilidad del mes', 'reportes'],
    ['/proyeccion', '¿Me alcanza la plata?', 'reportes'],
    ['/consignacion/reportes', 'Reportes de consignación', 'consignacion']]],
  ['Administración', 'candado', [
    ['/configuracion/usuarios', 'Usuarios y permisos', 'admin'],
    ['/historial', 'Historial de cambios', 'admin']]],
  ['Configuración', 'ajustes', [['/configuracion', 'Configuración', 'configuracion']]],
];
const ICONO = { '/ventas/nueva': 'carrito', '/compras': 'carrito', '/compras/nueva': 'carrito', '/pedidos': 'caja', '/libro': 'libro', '/mi-consignacion': 'tienda', '/mi-tienda': 'tienda', '/mis-horas': 'reloj', '/mi-sueldo': 'billete' };
// Barra de abajo en el celular: las 4 primeras que la persona pueda ver, en este orden; lo demás va en "Menú"
const BARRA = ['/mi-consignacion', '/mi-tienda', '/mis-horas', '/mi-sueldo', '/', '/libro', '/pedidos', '/compras', '/ventas/nueva', '/ventas', '/cartera', '/clientes', '/alertas'];

export default async function Sistema({ children }) {
  const ctx = await contexto();
  // "Mis horas" o "Mi sueldo" solo para quien está ligado a alguien de la nómina
  const [{ mis_horas: misHoras, mi_sueldo: miSueldo, mi_consig: miConsig, mi_tienda: miTienda }] = await sql(`select exists (select 1 from personal_horas where usuario_id = $1 and forma_pago = 'horas') mis_horas,
    exists (select 1 from personal_horas where usuario_id = $1 and forma_pago <> 'horas') mi_sueldo,
    exists (select 1 from consignatarios where usuario_id = $1 and activo) mi_consig,
    exists (select 1 from consig_empleados x join consignatarios c on c.id = x.consignatario_id where x.usuario_id = $1 and x.activo and c.activo) mi_tienda`, [ctx.usuario.id]);
  const ve = p => p === 'admin' ? ctx.esAdmin : p === 'mis_horas' ? misHoras : p === 'mi_sueldo' ? miSueldo : p === 'mi_consignacion' ? miConsig : p === 'mi_tienda' ? miTienda : p === 'vendidos' ? veVendidos(ctx) : p === 'garantias' ? atiendeGarantias(ctx).length > 0 : p === 'vender' ? ctx.puede('ventas_registrar') : !p || ctx.puede(p) || (p === 'ventas_registrar' && ctx.puede('ventas_ver_todas')) || (p === 'cartera' && ctx.puede('revision')) || (p === 'consignacion' && (ctx.puede('consignacion_ver') || ctx.puede('consignacion_autorizar'))) || (p === 'inventario' && ctx.puede('inventario_ver')) || (p === 'inventario_contar' && ctx.puede('inventario'));
  // Quien solo puede ver una parte de un módulo la encuentra por su nombre, sin tener que desplegar nada
  const modulos = MENU.map(([t, icono, subs]) => ({ t, icono, unica: subs.length === 1, subs: subs.filter(([, , p]) => ve(p)) }))
    .filter(m => m.subs.length).map(m => (m.subs.length === 1 && !m.unica ? { ...m, t: m.subs[0][1], icono: ICONO[m.subs[0][0]] ?? m.icono, modulo: m.t } : m));
  const avisos = await alertasRapidas(ctx);
  const rojas = avisos.filter(a => a.nivel === 'rojo').length;
  let pendientes = 0;
  if (ctx.puede('revision')) {
    pendientes = (await sql(`select count(*) n from ventas where empresa_id = any($1) and revision = 'pendiente'`, [ctx.empresasCon('revision')]))[0].n;
  }
  const contador = h => h === '/cartera' && pendientes ? pendientes : h === '/alertas' && avisos.length ? (rojas || avisos.length) : null;
  const todas = [...modulos.flatMap(m => m.subs.map(([h, n]) => [h, n, m.modulo ?? m.t, ICONO[h] ?? m.icono])), ['/alertas', 'Alertas', 'Avisos', 'campana']];
  const barra = BARRA.map(h => todas.find(x => x[0] === h)).filter(Boolean).slice(0, 4).map(([h, n, , i]) => [h, h === '/ventas' ? 'Ventas' : /^Mis? /.test(n) ? n : n.split(' ')[0], i, contador(h)]);
  const fechaHoy = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
  const iniciales = ctx.usuario.nombre.split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  return (
    <div className="app">
      <Lateral avisos={rojas} barra={barra}>
        <div className="marca solo-escritorio"><span className="logo">G18</span><span>Gestión</span></div>
        <Navegacion modulos={modulos.map(m => ({ t: m.t, icono: m.icono, subs: m.subs.map(([h, n]) => [h, n, contador(h)]) }))} />
        <div className="pie solo-celular">
          <Link href="/mi-cuenta" className="quien" title="Mi cuenta"><b>{ctx.usuario.nombre}</b><span>{ROLES[ctx.rol]?.t ?? ctx.rol} · Mi cuenta</span></Link>
          <form action={cerrarSesion}><button className="btn-salir">Cerrar sesión</button></form>
        </div>
      </Lateral>
      <div className="principal">
        <header className="superior no-imprimir">
          <SelectorEmpresa empresas={ctx.empresas} actual={ctx.empresa.id} />
          <Buscador pantallas={todas.map(([h, n, m, i]) => [h, n, i, m])} />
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
