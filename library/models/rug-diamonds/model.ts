import { piece } from '../../../tools/library/parts.ts';
import { RUG_T, rugBase, strip, fringe } from '../../../tools/library/lived.ts';

// a light rug of 1.7 by 2.4 metres with a lattice of thin dark diamonds
export const { meta, defaults, build } = piece({
  id: 'rug-diamonds', name: 'Rug, thin diamonds', sv: 'Matta, tunna romber', category: 'Decor', words: 'carpet diamond lattice pattern berber matta romber rutmönster mönstrad', type: 'rug', plan: 'rug', paint: { fabric: '#e8e1d4', dark: '#4a4540' } },
  (m, p) => {
    const w = 1.7, d = 2.4, e = 0.08, x0 = -w / 2 + e, x1 = w / 2 - e, y0 = -d / 2 + e, y1 = d / 2 - e, step = 0.3;
    rugBase(m, w, d, p.fabric);
    fringe(m, w, d, p.fabric);
    // lines x - y = c and x + y = c, each family at its own height so that crossings are not doubled
    for (const [sign, z] of [[1, RUG_T + 0.002], [-1, RUG_T + 0.003]] as const) {
      for (let c = -3; c <= 3 + 1e-9; c += step) {
        const pts: [number, number][] = [];
        const add = (x: number, y: number) => { if (x >= x0 - 1e-9 && x <= x1 + 1e-9 && y >= y0 - 1e-9 && y <= y1 + 1e-9 && !pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 1e-6)) pts.push([x, y]); };
        // y = sign * (x - c) clipped to the inner rectangle
        add(x0, sign * (x0 - c)); add(x1, sign * (x1 - c)); add(c + sign * y0, y0); add(c + sign * y1, y1);
        if (pts.length === 2 && Math.hypot(pts[0]![0] - pts[1]![0], pts[0]![1] - pts[1]![1]) > 0.05) strip(m, pts[0]!, pts[1]!, 0.012, p.dark, z);
      }
    }
  });
