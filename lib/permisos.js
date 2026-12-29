// Módulos de la app y permisos. Lo usa el servidor (para bloquear) y el navegador (para mostrar casillas).

export const MODULOS = [
  { k: 'panel', t: 'Dashboard', d: 'Ventas del día, egresos, saldos, bolsillos y alertas', grupo: 'Finanzas' },
  { k: 'libro', t: 'Libro diario', d: 'Ver y registrar los ingresos y egresos de la caja', grupo: 'Finanzas' },
  { k: 'gastos_fijos', t: 'Gastos fijos', d: 'Previsto contra pagado de arriendo, nómina, servicios…', grupo: 'Finanzas' },
  { k: 'proveedores', t: 'Proveedores', d: 'Estado de cuenta, cupos y pagos a proveedores', grupo: 'Finanzas' },
  { k: 'compras', t: 'Compras en línea', d: 'Compras de Amazon que llegan del correo: seguimiento y registrar desde dónde se pagaron', grupo: 'Finanzas' },
  { k: 'creditos', t: 'Créditos y bancos', d: 'Deudas con bancos, tarjetas y préstamos', grupo: 'Finanzas' },
  { k: 'horas', t: 'Horas trabajadas', d: 'Anotar las horas del personal que se paga por horas y registrar lo que se le paga', grupo: 'Finanzas' },
  { k: 'nomina', t: 'Nómina', d: 'Ver sueldos, adelantos y pagos de todo el personal, y cambiar los sueldos', grupo: 'Finanzas' },
  { k: 'reportes', t: 'Reportes', d: '¿A dónde se fue la plata? y comparación mes a mes', grupo: 'Finanzas' },
  { k: 'cierre', t: 'Cierre de mes', d: 'Cuadre de caja y cierre del mes (bloquea el mes)', grupo: 'Finanzas' },
  { k: 'ventas_registrar', t: 'Registrar ventas', d: 'Crear ventas. Las financiadas quedan pendientes de revisión', grupo: 'Ventas' },
  { k: 'ventas_ver_todas', t: 'Ver ventas de todos', d: 'Sin este permiso solo ve las ventas que él registró', grupo: 'Ventas' },
  { k: 'cartera', t: 'Pagos y facturas de ventas', d: 'Registrar cuándo paga la entidad y aplicar el pago en la factura', grupo: 'Ventas' },
  { k: 'revision', t: 'Confirmar ventas', d: 'Confirmar que la venta aparece en la plataforma, o rechazarla', grupo: 'Ventas' },
  { k: 'inventario_ver', t: 'Ver inventario', d: 'Productos, existencias y movimientos de la bodega, sin cambiar nada', grupo: 'Inventario' },
  { k: 'inventario', t: 'Manejar inventario', d: 'Crear productos, contar la bodega y cargar desde Excel', grupo: 'Inventario' },
  { k: 'inventario_costos', t: 'Ver costos del inventario', d: 'Cuánto costó cada producto y cuánto vale la bodega', grupo: 'Inventario' },
  { k: 'consignacion_ver', t: 'Ver consignación', d: 'Panel, inventario consignado, documentos y movimientos, sin cambiar nada', grupo: 'Consignación' },
  { k: 'consignacion', t: 'Operar consignación', d: 'Productos, consignatarios y entregas: crearlas, corregir borradores y registrar la recepción de las tiendas sin usuario', grupo: 'Consignación' },
  { k: 'consignacion_autorizar', t: 'Autorizar consignación', d: 'Autorizar entregas (la mercancía entra al inventario de la tienda) y anularlas con motivo', grupo: 'Consignación' },
  { k: 'pedidos', t: 'Pedidos bajo encargo', d: 'Crear pedidos, registrar abonos del cliente y cambiar el estado', grupo: 'Pedidos' },
  { k: 'clientes', t: 'Clientes', d: 'Lista de clientes con sus pedidos y ventas', grupo: 'Pedidos' },
  { k: 'pedidos_costos', t: 'Costos de pedidos', d: 'Ver lo pagado al proveedor y la utilidad; registrar pagos al proveedor', grupo: 'Pedidos' },
  { k: 'configuracion', t: 'Configuración', d: 'Usuarios, entidades, bolsillos, cuentas, categorías y datos de la empresa', grupo: 'Administración' },
];

export const ROLES = {
  admin: { t: 'Administrador', d: 'Acceso total a todo.', base: MODULOS.map(m => m.k) },
  vendedor: { t: 'Vendedor', d: 'Registra sus ventas (las financiadas van a revisión) y pedidos.', base: ['ventas_registrar', 'pedidos'] },
  cajero: { t: 'Cajero', d: 'Registra ventas y pedidos; ve las ventas de todos.', base: ['ventas_registrar', 'ventas_ver_todas', 'pedidos'] },
  colaborador: { t: 'Colaborador', d: 'Solo lo que el administrador le habilite.', base: [] },
};

export const permisosBase = rol => Object.fromEntries((ROLES[rol]?.base ?? []).map(k => [k, true]));

export function puede(rol, permisos, k) {
  if (rol === 'admin') return true;
  return permisos?.[k] === true;
}

// Página de inicio según lo que la persona puede ver
export function inicioPara(rol, permisos) {
  const orden = [['panel', '/'], ['ventas_registrar', '/ventas/nueva'], ['pedidos', '/pedidos'], ['cartera', '/cartera'], ['revision', '/cartera'], ['libro', '/libro'], ['inventario', '/inventario'], ['inventario_ver', '/inventario']];
  return orden.find(([k]) => puede(rol, permisos, k))?.[1] ?? '/sin-permiso';
}
