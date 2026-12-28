import 'server-only';
import { monto, texto } from './entrada';
import { Aviso, exigir } from '@/servidor/comun';

// Guarda los datos de un producto del catálogo (lo usan Inventario y Consignación).
// producto: el que se está cambiando, o null si es nuevo. conCosto: si la persona puede ver y cambiar el costo.
export async function guardarDatosProducto(q, fd, { producto = null, empresa, conCosto }) {
  const corto = (v, n) => texto(v)?.slice(0, n) ?? null;
  const descripcion = corto(fd.get('descripcion'), 160);
  exigir(descripcion, 'Escribe la descripción del producto.');
  const costo = !conCosto ? producto?.costo_ref ?? null : texto(fd.get('costo_ref')) ? monto(fd.get('costo_ref')) : null;
  const precio = texto(fd.get('precio_ref')) ? monto(fd.get('precio_ref')) : null;
  exigir((costo === null || costo >= 0) && (precio === null || precio >= 0), 'Los valores no pueden ser negativos.');
  let codigo = corto(fd.get('codigo'), 30)?.toUpperCase() ?? null;
  const datos = [descripcion, corto(fd.get('referencia'), 120), costo, precio, fd.get('maneja_serial') === 'on'];
  if (producto) {
    exigir(codigo, 'El código no puede quedar vacío.');
    // Con entregas o movimientos hechos no se puede cambiar si maneja serial (quedaron hechos de una forma)
    if (producto.maneja_serial !== datos[4]) {
      const [usado] = await q(`select 1 from consig_entrega_lineas where producto_id = $1 union all select 1 from inv_movimientos where producto_id = $1 limit 1`, [producto.id]);
      exigir(!usado, 'Este producto ya tiene entregas o movimientos: no se puede cambiar si maneja serial.');
    }
  } else codigo ??= await codigoLibre(q, empresa);
  const [otro] = await q('select descripcion from productos where upper(codigo) = $1 and id is distinct from $2', [codigo, producto?.id ?? null]);
  if (otro) throw new Aviso(`Ya existe un producto con el código ${codigo}: ${otro.descripcion}. El catálogo es uno solo para las dos empresas.`);
  if (producto) {
    await q(`update productos set codigo = $2, descripcion = $3, referencia = $4, costo_ref = $5, precio_ref = $6, maneja_serial = $7, activo = $8 where id = $1`,
      [producto.id, codigo, ...datos, fd.get('activo') === 'on']);
    return { id: producto.id, codigo };
  }
  const [n] = await q(`insert into productos (empresa_id, codigo, descripcion, referencia, costo_ref, precio_ref, maneja_serial) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [empresa, codigo, ...datos]);
  return { id: n.id, codigo };
}

// Siguiente código automático (P-0001) que nadie esté usando
export async function codigoLibre(q, empresa) {
  for (;;) {
    const c = `P-${String((await q(`select siguiente_numero($1, 'consig_producto') n`, [empresa]))[0].n).padStart(4, '0')}`;
    if (!(await q('select 1 from productos where upper(codigo) = $1', [c])).length) return c;
  }
}
