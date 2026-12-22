// A balcony (#123): a slab level with the floor outside an outer wall, and a glass railing on its
// three free sides. Pure geometry; floor.ts calls it. z is relative to the floor.

import type { Balcony, Rect, Side } from '../core/spec.ts';
import { Mesh } from './mesh.ts';
import { railingRun } from './site-features.ts';
import type { Materials } from './materials.ts';

const TOP = -0.02;     // the slab's top, under the floor's level so a threshold is not a step up
const HEIGHT = 1.0;

/** The railing's runs in plan: the three free sides, the front one between the side ones. */
export function railRuns(b: Balcony, t = 0.04): Rect[] {
  const [x0, y0, x1, y1] = b.rect;
  const opp = ({ n: 's', s: 'n', e: 'w', w: 'e' } as Record<Side, Side>)[b.against];
  return (['n', 's', 'e', 'w'] as Side[]).filter((s) => s !== b.against).map((s): Rect => {
    const r: Rect = s === 's' ? [x0, y0, x1, y0 + t] : s === 'n' ? [x0, y1 - t, x1, y1] : s === 'w' ? [x0, y0, x0 + t, y1] : [x1 - t, y0, x1, y1];
    if (s !== opp) return r;
    return s === 'n' || s === 's' ? [r[0] + t, r[1], r[2] - t, r[3]] : [r[0], r[1] + t, r[2], r[3] - t];
  });
}

/** The slab and the railing as two meshes. */
export function balconyMeshes(b: Balcony, mats: Materials): { slab: Mesh; rail: Mesh | null } {
  const [x0, y0, x1, y1] = b.rect;
  const slab = new Mesh();
  slab.box(x0, y0, x1, y1, TOP - b.thickness, TOP, mats.get(b.material));
  if (!b.railing) return { slab, rail: null };
  if (typeof b.railing === 'object') {   // a deck railing's styles on the same three runs (#201)
    const rail = new Mesh();
    for (const [a0, c0, a1, c1] of railRuns(b)) {
      const horiz = a1 - a0 >= c1 - c0, mid = horiz ? (c0 + c1) / 2 : (a0 + a1) / 2;
      railingRun(rail, horiz ? [[a0, mid], [a1, mid]] : [[mid, c0], [mid, c1]], b.railing, TOP, mats);
    }
    return { slab, rail };
  }
  const rail = new Mesh(), glass = mats.get('glass'), steel = mats.get('steel');
  for (const [a0, c0, a1, c1] of railRuns(b)) {
    rail.box(a0, c0, a1, c1, TOP, TOP + HEIGHT - 0.04, glass);
    rail.box(a0 - 0.01, c0 - 0.01, a1 + 0.01, c1 + 0.01, TOP + HEIGHT - 0.04, TOP + HEIGHT, steel);   // the handrail
  }
  return { slab, rail };
}
