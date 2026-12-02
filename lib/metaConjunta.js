import 'server-only';
import { sql, uno } from './db';

// Meta de ventas conjunta del mes y lo que van vendiendo entre las dos empresas.
export async function metaConjunta(mesInicio) {
  const [meta, porEmpresa] = await Promise.all([
    uno('select meta_ventas from metas_conjuntas where mes = $1', [mesInicio]),
    sql(`select e.nombre, coalesce(r.ventas_caja, 0) ventas from empresas e
         left join v_resumen_mes r on r.empresa_id = e.id and r.mes = $1 order by e.nombre`, [mesInicio]),
  ]);
  const ventas = porEmpresa.reduce((s, x) => s + Number(x.ventas), 0);
  return { meta: meta ? Number(meta.meta_ventas) : null, ventas, porEmpresa };
}

// La meta conjunta muestra las ventas de las dos empresas: solo la ve quien tiene acceso a todas.
export async function veTodasLasEmpresas(ctx, permiso) {
  const { n } = await uno('select count(*)::int n from empresas');
  return ctx.empresasCon(permiso).length >= n;
}
