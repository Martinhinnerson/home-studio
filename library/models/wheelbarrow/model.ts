import { piece, loft, rod, tube, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'wheelbarrow', name: 'Wheelbarrow', sv: 'Skottkärra', category: 'Garden', words: 'garden tool cart skottkärra trädgård', type: 'box', plan: 'shelves', paint: { metal: 'plant', dark: 'black', soft_metal: 'steel' } },
  (m, p) => {
    const R = (z: number, a: number, b: number, w0: number, w1: number): V3[] => [[-w0, a, z], [w0, a, z], [w1, b, z], [-w1, b, z]]; const o = [R(0.3, -0.28, 0.3, 0.2, 0.13), R(0.58, -0.42, 0.55, 0.32, 0.27)], i = [R(0.31, -0.27, 0.29, 0.19, 0.12), R(0.58, -0.41, 0.54, 0.31, 0.26)];
    loft(m, [o[0]!, o[1]!, i[1]!, i[0]!], p.metal, [true, true], true); m.hcyl(0, 0.62, 0.18, 0.18, 0.08, p.dark, 'x', 18); m.hcyl(0, 0.62, 0.18, 0.07, 0.1, p.soft_metal, 'x', 12);
    for (const s of [-1, 1]) { tube(m, [[s * 0.07, 0.62, 0.18], [s * 0.15, 0.26, 0.285], [s * 0.21, -0.3, 0.3], [s * 0.27, -0.6, 0.56], [s * 0.27, -0.85, 0.6]], 0.016, p.soft_metal, 6); rod(m, [s * 0.27, -0.74, 0.584], [s * 0.27, -0.87, 0.604], 0.02, p.dark, 0.02, 8); tube(m, [[s * 0.19, -0.1, 0.295], [s * 0.21, -0.24, 0.015], [s * 0.21, -0.36, 0.015], [s * 0.22, -0.34, 0.33]], 0.013, p.soft_metal, 6); } m.hcyl(0, 0.62, 0.18, 0.01, 0.16, p.soft_metal, 'x', 6);
  });
