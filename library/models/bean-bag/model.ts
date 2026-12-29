import { piece, loft, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bean-bag', name: 'Bean bag', sv: 'Saccosäck', category: 'Living', words: 'beanbag chair gaming soft sittsäck säck ungdom', type: 'armchair', plan: 'round', paint: { fabric: 'grey' } },
  (m, p) => {
    const rings: V3[][] = [];
    for (const [r, z, y] of [[0.3, 0, 0], [0.42, 0.07, 0], [0.45, 0.18, 0], [0.42, 0.32, -0.02], [0.35, 0.45, -0.07], [0.26, 0.6, -0.14], [0.16, 0.73, -0.19], [0.05, 0.8, -0.21]] as const)
      rings.push(Array.from({ length: 16 }, (_, j) => { const a = (j / 16) * Math.PI * 2, dent = z > 0.25 && z < 0.7 ? 1 - 0.16 * Math.max(0, Math.sin(a)) : 1; return [Math.cos(a) * r * (1 + 0.02 * Math.cos(a * 5)), y + Math.sin(a) * r * dent, z] as V3; }));
    loft(m, rings, p.fabric);
  });
