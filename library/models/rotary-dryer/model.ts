import { piece, rod, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'rotary-dryer', name: 'Rotary clothes line', sv: 'Torkvinda', category: 'Garden', words: 'outdoor laundry washing line dryer tvätt torkställning trädgård', type: 'box', plan: 'tent', paint: { metal: 'steel' } },
  (m, p) => { m.cyl(0, 0, 0.025, 0, 1.95, p.metal, 10); const A = [45, 135, 225, 315].map((a): V3 => [Math.cos(a / 57.2958) * 1.35, Math.sin(a / 57.2958) * 1.35, 1.9]); A.forEach((e, i) => { rod(m, [0, 0, 1.45], e, 0.012, p.metal, 0.01, 6); const n = A[(i + 1) % 4]!; for (const k of [1, 0.8, 0.6, 0.4]) { const f = (v: V3): V3 => [v[0] * k, v[1] * k, 1.45 + 0.45 * k]; rod(m, f(e), f(n), 0.003, p.metal, 0.003, 4); } }); });
