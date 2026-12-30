import { piece, plate, type V2 } from '../../../tools/library/parts.ts';
import { mark, RUG_T, rugBase } from '../../../tools/library/lived.ts';

// a faded oriental rug of 1.7 by 2.4 metres: a soft red field, two borders and a medallion, worn pale
export const { meta, defaults, build } = piece({
  id: 'rug-oriental-faded', name: 'Rug, faded oriental', sv: 'Matta, blekt orientalisk', category: 'Decor', words: 'carpet persian oriental vintage faded medallion matta orientalisk persisk vintage blekt', type: 'rug', plan: 'rug', paint: { fabric: '#a56f62', soft: '#e2d3bd', dark: '#4f5a6b' } },
  (m, p) => {
    const w = 1.7, d = 2.4;
    rugBase(m, w, d, p.fabric);
    const frame = (e: number, b: number, mat: typeof p.soft, z: number) => {
      mark(m, -w / 2 + e, -d / 2 + e, w / 2 - e, -d / 2 + e + b, mat, z); mark(m, -w / 2 + e, d / 2 - e - b, w / 2 - e, d / 2 - e, mat, z);
      mark(m, -w / 2 + e, -d / 2 + e + b + 0.001, -w / 2 + e + b, d / 2 - e - b - 0.001, mat, z); mark(m, w / 2 - e - b, -d / 2 + e + b + 0.001, w / 2 - e, d / 2 - e - b - 0.001, mat, z);
    };
    frame(0.06, 0.1, p.dark, RUG_T);
    frame(0.2, 0.04, p.soft, RUG_T);
    // the medallion: a lozenge with a smaller one inside, and a quarter of one in each corner of the field
    const lozenge = (cx: number, cy: number, rx: number, ry: number): V2[] => Array.from({ length: 8 }, (_, i) => { const a = (i / 8) * Math.PI * 2; const k = i % 2 ? 0.62 : 1; return [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]; });
    plate(m, lozenge(0, 0, 0.36, 0.55), RUG_T - 0.002, RUG_T + 0.002, p.dark, 0.001);
    plate(m, lozenge(0, 0, 0.18, 0.28), RUG_T - 0.001, RUG_T + 0.003, p.soft, 0.001);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) plate(m, [[sx * 0.61, sy * 0.96], [sx * 0.61, sy * 0.72], [sx * 0.44, sy * 0.96]].map(([x, y]) => [x!, y!] as V2), RUG_T - 0.002, RUG_T + 0.002, p.dark, 0.001);
  });
