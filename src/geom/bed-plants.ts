// The flowers and low shrubs on a drawn bed (#861: `colors`, `density`), as a placed flowerbed is drawn
// (furniture-shapes.ts), scattered inside the bed's outline. Seeded from the outline, so the same file gives the
// same bed.
import { Mesh, type V3 } from './mesh.ts';
import type { Materials } from './materials.ts';
import type { SiteFeature } from '../core/spec.ts';
import { B } from './furniture-shapes.ts';
import { PyRandom } from './furniture-rng.ts';
import { areaOf, inside, type P } from './site-shape.ts';

const COLORS = ['#e2577a', '#f2c14e', '#f7f4ee', '#9b6fc4'];
/** How far from the edge a plant's middle stands. */
const CLEAR = 0.12;

const near = (p: P, ring: P[]) => ring.some((a, i) => {
  const b = ring[(i + 1) % ring.length]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) < CLEAR;
});

export function bedPlants(mesh: Mesh, outline: P[], f: SiteFeature, top: number, mats: Materials): void {
  const b = new B(mesh, mats), xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const rnd = new PyRandom(Math.trunc(x0 * 1000 + y0 * 7919));
  const colors = (f.colors ?? COLORS).map((c) => mats.get(c)), green = [mats.get('plant'), mats.get('plant_light')];
  const n = Math.min(4000, Math.trunc(areaOf([outline]) * (f.density ?? 7)));
  for (let i = 0, tries = 0; i < n && tries < n * 20; tries++) {
    const p: P = [rnd.uniform(x0, x1), rnd.uniform(y0, y1)];
    if (!inside(p, outline) || near(p, outline)) continue;
    i++;
    const s = rnd.uniform(0.09, 0.16);
    b.ball(p[0], p[1], top + s * 0.8, s, rnd.choice(green), 0.9, 1);
    const at: V3 = [p[0] + rnd.uniform(-0.03, 0.03), p[1] + rnd.uniform(-0.03, 0.03), top + s * 1.55];
    b.ball(at[0], at[1], at[2], s * 0.45, rnd.choice(colors), 0.7, 1);
  }
}
