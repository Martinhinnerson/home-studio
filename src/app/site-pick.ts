// Picking in the site plan from the garden's own geometry: a line feature within half its width of its
// centre line, an area the pointer is in, a garden thing (site.outdoor) on its footprint. Lines and things
// win over the areas they lie on. Tolerance is in metres. Pure.

import type { House } from '../core/spec.ts';
import { itemFootprint } from '../geom/site-features.ts';

type P = [number, number];

function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1e-12;
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}

/** Metres from p to the polygon's outline; 0 inside. */
export function polyDist(p: P, pts: P[]): number {
  let inside = false, d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    d = Math.min(d, segDist(p, pts[j], pts[i]));
  }
  return inside ? 0 : d;
}

/** The uid of the feature or garden thing at p, or null. */
export function sitePick(house: House, p: P, tol: number): string | null {
  type Hit = { uid: string; rank: number; d: number };
  const hits: Hit[] = [];
  const add = (uid: string, rank: number, d: number) => { if (d <= tol) hits.push({ uid, rank, d }); };
  for (const f of house.site.features ?? []) {
    const pts = f.points as P[];
    if (f.shape === 'area') { add(f.uid, 2, polyDist(p, pts)); continue; }
    let d = Infinity;
    const n = f.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) d = Math.min(d, segDist(p, pts[i], pts[(i + 1) % pts.length]));
    add(f.uid, 0, Math.max(0, d - (f.width ?? 0) / 2));
  }
  for (const it of house.site.outdoor) {
    if (!it.uid) continue;
    if (it.at && it.r !== undefined && !it.size && !it.rect) { add(it.uid, 1, Math.max(0, Math.hypot(p[0] - Number(it.at[0]), p[1] - Number(it.at[1])) - Number(it.r))); continue; }
    const q = itemFootprint(it);
    if (q) add(it.uid, 1, polyDist(p, q as P[]));
    else if (it.at) add(it.uid, 1, Math.hypot(p[0] - Number(it.at[0]), p[1] - Number(it.at[1])) - 0.3);
  }
  // lines before things before areas (they lie on them), then the closest
  hits.sort((a, b) => a.rank - b.rank || a.d - b.d);
  return hits[0]?.uid ?? null;
}
