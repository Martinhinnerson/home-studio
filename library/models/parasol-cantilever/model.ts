import { piece, soft, rod, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'parasol-cantilever', name: 'Parasol, cantilever', sv: 'Frihängande parasoll', category: 'Garden', words: 'umbrella sunshade side pole hanging parasoll solskydd altan', type: 'box', plan: 'parasol', paint: { fabric: 'fabric_light', metal: 'grey', dark: 'stone' } },
  (m, p) => {
    const y = -1.32;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) soft(m, sx > 0 ? 0.003 : -0.46, y + (sy > 0 ? 0.003 : -0.46), 0, sx > 0 ? 0.46 : -0.003, y + (sy > 0 ? 0.46 : -0.003), 0.07, 0.01, p.dark);
    m.cyl(0, y, 0.035, 0.06, 2.55, p.metal, 12); rod(m, [0, y, 1.5], [0, -0.55, 2.62], 0.018, p.metal); rod(m, [0, y - 0.03, 2.48], [0, 0, 2.76], 0.026, p.metal); m.cyl(0, 0, 0.02, 2.2, 2.77, p.metal, 8);
    const n = 8, top0: V3 = [0, 0, 2.68], ring = (r: number, z: number): V3[] => Array.from({ length: n }, (_, j) => { const a = ((j + 0.5) / n) * Math.PI * 2; return [Math.cos(a) * r, Math.sin(a) * r, z]; }), A = ring(1.5, 2.24), B = ring(1.5, 2.1), C = ring(1.48, 2.235);
    for (let j = 0; j < n; j++) { const k = (j + 1) % n; m.face([A[j]!, A[k]!, top0], p.fabric); m.face([C[k]!, C[j]!, [0, 0, 2.665]], p.fabric_dark); m.face([B[j]!, B[k]!, A[k]!, A[j]!], p.fabric); m.face([A[j]!, A[k]!, B[k]!, B[j]!].map((v): V3 => [v[0] * 0.995, v[1] * 0.995, v[2]]), p.fabric_dark); rod(m, [A[j]![0] * 0.97, A[j]![1] * 0.97, 2.235], [0, 0, 2.655], 0.008, p.metal, 0.008, 4); }
  });
