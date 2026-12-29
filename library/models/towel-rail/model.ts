import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'towel-rail', name: 'Towel rail', sv: 'Handdukstork', category: 'Bathroom', words: 'towel warmer radiator ladder heated handduk element', type: 'radiator', plan: 'shelf', z: 0.6, paint: { metal: 'steel', fabric: 'fabric_light' } },
  (m, p) => { for (const s of [-1, 1]) { m.cyl(s * 0.235, 0, 0.015, 0, 1.2, p.metal, 10); for (const z of [0.12, 1.08]) m.hcyl(s * 0.235, -0.03, z, 0.009, 0.06, p.metal, 'y', 8); } for (const z of [0.06, 0.13, 0.2, 0.27, 0.46, 0.53, 0.6, 0.67, 0.86, 0.93, 1, 1.07, 1.14]) m.hcyl(0, 0, z, 0.009, 0.47, p.metal, 'x', 8);
    soft(m, -0.19, 0.01, 0.5, 0.19, 0.026, 0.95, 0.007, p.fabric); soft(m, -0.19, -0.026, 0.62, 0.19, -0.01, 0.95, 0.007, p.fabric); soft(m, -0.19, -0.026, 0.94, 0.19, 0.026, 0.957, 0.007, p.fabric); });
