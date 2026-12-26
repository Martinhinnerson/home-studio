// The Railing tool's targets (#762): what a railing's points snap to besides the walls (the base snap does
// those): the corners and edges of decks and terraces, of the viewed floor's balconies and stairs, and the
// other railings' points. And where a drawn railing stands: on the deck or terrace under it, on a balcony
// of the floor (its slab top), at the floor, or on the garden. Pure: the tool and the tests call it.

import type { House, P2 } from '../core/spec.ts';
import { toSite } from '../core/frame.ts';
import { heldAt } from '../geom/site-features.ts';

type P = [number, number];
export interface RailTargets { corners: P[]; edges: [P, P][] }

const rectCorners = (r: readonly number[]): P[] => [[r[0]!, r[1]!], [r[2]!, r[1]!], [r[2]!, r[3]!], [r[0]!, r[3]!]];
const ring = (pts: P[]): [P, P][] => pts.map((p, i) => [p, pts[(i + 1) % pts.length]!]);

/** The targets on the site (floor null) or on that floor: decks and terraces everywhere, the floor's balconies and stairs. */
export function railTargets(house: House | null | undefined, floor: string | null, skip?: { uid: string; index: number }): RailTargets {
  const out: RailTargets = { corners: [], edges: [] };
  if (!house) return out;
  for (const f of house.site.features ?? []) {
    if (f.type === 'deck' || f.type === 'terrace') {
      const pts = f.points.map((p) => [p[0], p[1]] as P);
      out.corners.push(...pts);
      out.edges.push(...ring(pts));
    } else if (f.type === 'railing') {
      f.points.forEach((p, i) => { if (!(skip && skip.uid === f.uid && skip.index === i)) out.corners.push([p[0], p[1]]); });
    }
  }
  const fl = floor ? house.floors.find((x) => x.id === floor) : null;
  if (fl) {
    const rects = [...(fl.balconies ?? []).map((b) => b.rect), ...fl.stairs.map((s) => s.rect)];
    for (const r of rects) {
      const pts = rectCorners(r).map((p) => toSite(fl.frame, p) as P);
      out.corners.push(...pts);
      out.edges.push(...ring(pts));
    }
  }
  return out;
}

/** The nearest target within `tol`: a corner first, else the foot on an edge. */
export function snapRail(p: P, t: RailTargets, tol: number, corners = true): P | null {
  let best: P | null = null, bd = tol;
  if (corners) for (const q of t.corners) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = q; } }
  if (best) return best;
  bd = tol;
  for (const [a, b] of t.edges) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) continue;
    const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const q: P = [a[0] + dx * u, a[1] + dy * u], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

const inPoly = (p: P2, poly: readonly P2[]): boolean => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i]!, [bx, by] = poly[j]!;
    if ((ay > p[1]) !== (by > p[1]) && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
};
const nearPoly = (p: P2, poly: readonly P2[], d: number): boolean => inPoly(p, poly) || poly.some((a, i) => {
  const b = poly[(i + 1) % poly.length]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(a[0] + dx * u - p[0], a[1] + dy * u - p[1]) <= d;
});

/** Where a railing drawn along `pts` stands (#762): `on` the deck or terrace its middle lies on (one of the viewed
 *  floor's first), on a balcony of the floor (its slab top, 2 cm under the floor), at the floor, or (floor null) on the garden. */
export function railingRest(house: House | null | undefined, pts: readonly P2[], floor: string | null): { on?: string; level?: string; z?: number } {
  if (!house || pts.length < 2) return floor ? { level: floor } : {};
  // the middle of each segment: most of them must lie on it
  const mids: P2[] = pts.slice(1).map((b, i) => [(pts[i]![0] + b[0]) / 2, (pts[i]![1] + b[1]) / 2]);
  const on = (poly: readonly P2[]) => mids.filter((m) => nearPoly(m, poly, 0.15)).length * 2 >= mids.length;
  const decks = (house.site.features ?? []).filter((f) => (f.type === 'deck' || f.type === 'terrace') && on(f.points));
  const here = decks.find((d) => (heldAt(house, d) ?? null) === floor) ?? decks.find((d) => !heldAt(house, d)) ?? (floor ? null : decks[0]);
  if (here) return { on: here.uid };
  const fl = floor ? house.floors.find((x) => x.id === floor) : null;
  if (fl) {
    const b = (fl.balconies ?? []).find((x) => on(rectCorners(x.rect).map((p) => toSite(fl.frame, p))));
    return b ? { level: fl.id, z: -0.02 } : { level: fl.id };
  }
  return {};
}
