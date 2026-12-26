// Picking in the site plan from the garden's own geometry: a line feature within half its width of its
// centre line, an area the pointer is in, a garden thing (site.outdoor) on its footprint. Lines and things
// win over the areas they lie on; of the areas, the one the plan draws on top wins (a bed or paving over
// the lawn), and a lawn only where it shows (not under the house or what cuts it, #355). Tolerance is in
// metres. Pure.

import type { House, SiteFeature } from '../core/spec.ts';
import { itemFootprint, lawnPieces } from '../geom/site-features.ts';
import { widthQuads } from '../geom/path-outline.ts';
import { FEATURE_ORDER } from './plan-site.ts';
import { rampOutline } from '../geom/outbuild.ts';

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
  // rank: lines 0, things 1, areas 2; top: for areas, how high the plan draws it (higher wins)
  type Hit = { uid: string; rank: number; d: number; top: number; lawn?: SiteFeature };
  const hits: Hit[] = [];
  const add = (uid: string, rank: number, d: number, top = 0, lawn?: SiteFeature) => { if (d <= tol) hits.push({ uid, rank, d, top, lawn }); };
  (house.site.features ?? []).forEach((f, i) => {
    const pts = f.points as P[];
    if (f.shape === 'area') { add(f.uid, 2, polyDist(p, pts), (FEATURE_ORDER[f.type] ?? 5) * 1e4 + i, f.type === 'lawn' ? f : undefined); return; }
    const varying = widthQuads(f);                                    // a width that varies along it: its real outline
    if (varying) { add(f.uid, 0, Math.min(...varying.map((q) => polyDist(p, q as P[])))); return; }
    let d = Infinity;
    const n = f.closed ? pts.length : pts.length - 1;
    for (let k = 0; k < n; k++) d = Math.min(d, segDist(p, pts[k], pts[(k + 1) % pts.length]));
    add(f.uid, 0, Math.max(0, d - (f.width ?? 0) / 2));
  });
  // a ramp (#771): its drive and walls, over the areas it cuts through
  for (const r of house.site.ramps ?? []) add(r.uid, 2, polyDist(p, rampOutline(r) as P[]), 1e9);
  for (const it of house.site.outdoor) {
    if (!it.uid) continue;
    if (it.at && it.r !== undefined && !it.size && !it.rect) { add(it.uid, 1, Math.max(0, Math.hypot(p[0] - Number(it.at[0]), p[1] - Number(it.at[1])) - Number(it.r))); continue; }
    const q = itemFootprint(it);
    if (q) add(it.uid, 1, polyDist(p, q as P[]));
    else if (it.at) add(it.uid, 1, Math.hypot(p[0] - Number(it.at[0]), p[1] - Number(it.at[1])) - 0.3);
  }
  // lines before things before areas (they lie on them); of the areas, one the pointer is in before a near
  // miss, then the one drawn on top; then the closest
  const inside = (h: Hit) => (h.d <= 1e-9 ? 0 : 1);
  hits.sort((a, b) => a.rank - b.rank || (a.rank === 2 && b.rank === 2 ? inside(a) - inside(b) || b.top - a.top : 0) || a.d - b.d);
  // a lawn the pointer is in counts only where it shows: not under the house, a path or a bed that cuts it
  // (lawnPieces is a few ms, so only for a lawn that would win)
  while (hits[0]?.lawn && hits[0].d <= 1e-9 && !lawnPieces(house, hits[0].lawn).some((q) => polyDist(p, q) <= 1e-9)) hits.shift();
  return hits[0]?.uid ?? null;
}
