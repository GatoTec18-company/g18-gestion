import 'server-only';

export const numeroGarantia = n => `GA-${String(n).padStart(4, '0')}`;
export const ESTADOS = { recibida: ['Recibida', 'ambar'], proveedor: ['En el proveedor o taller', 'azul'], lista: ['Lista para entregar', 'verde'], entregada: ['Entregada', 'gris'] };
export const RESULTADOS = { reparado: 'Se reparó', cambiado: 'Se le cambió por otro', plata: 'Se le devolvió la plata', no_cubre: 'La garantía no lo cubre', sin_falla: 'No tenía falla' };
// La atiende quien vende, ve las ventas, las confirma o maneja el inventario. No muestra costos.
export const atiendeGarantias = ctx => [...new Set(['ventas_registrar', 'ventas_ver_todas', 'revision', 'inventario'].flatMap(k => ctx.empresasCon(k)))];
// Atrasada: pasó la fecha prometida, o lleva 15 días sin moverse (alias g, $hoy como parámetro)
export const ATRASADA = h => `(g.estado <> 'entregada' and (g.prometida < ${h}::date or (g.movido_en at time zone 'America/Bogota')::date <= ${h}::date - 15))`;
