// Parcel boundaries and setbacks (#253, F8): the inward setback guide of a possibly concave property outline
// with per-edge distances, and the encroachment check of every building footprint against it. Pure.
import type { House, P2, Parcel, Rect } from '../core/spec.ts';
import { selfCrossing } from './opening-shapes.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const EPS = 1e-9;

export const signedArea = (p: P2[]): number => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

/** The setback of edge i (point i -> point i+1): its own override, else the default. */
export const setbackOf = (parcel: Parcel, i: number): number => parcel.setbacks.edges[i] ?? parcel.setbacks.default;

/** The outline problem, or null: at least 3 points, not crossing itself, with an area. */
export function outlineProblem(points: P2[]): string | null {
  if (points.length < 3) return 'needs at least 3 points';
  if (selfCrossing(points)) return 'crosses itself';
  if (Math.abs(signedArea(points)) < 1e-6) return 'has no area';
  return null;
}

function distPointSeg(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 < EPS ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function segsCross(a: P2, b: P2, c: P2, d: P2): boolean {
  const cr = (o: P2, p: P2, q: P2) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}
function inRing(p: P2, ring: P2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
const corners = (r: Rect): P2[] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];

/** Shortest distance from a rectangle to a segment (0 when they touch or cross). */
export function rectSegDistance(r: Rect, a: P2, b: P2): number {
  const inR = (p: P2) => p[0] >= r[0] - EPS && p[0] <= r[2] + EPS && p[1] >= r[1] - EPS && p[1] <= r[3] + EPS;
  if (inR(a) || inR(b)) return 0;
  const c = corners(r);
  let d = Infinity;
  for (let i = 0; i < 4; i++) {
    const p = c[i], q = c[(i + 1) % 4];
    if (segsCross(a, b, p, q)) return 0;
    d = Math.min(d, distPointSeg(p, a, b), distPointSeg(a, p, q), distPointSeg(b, p, q));
  }
  return d;
}

/** The setback guide: each edge moved inward by its own distance, neighbours joined at their intersection.
 *  null when it degenerates (a distance too large for the plot, so the guide folds or crosses itself). */
export function setbackGuide(parcel: Parcel): P2[] | null {
  const pts = parcel.outline, n = pts.length, ccw = signedArea(pts) > 0;
  const lines = pts.map((a, i) => {
    const b = pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d = setbackOf(parcel, i);
    const nx = (ccw ? -(b[1] - a[1]) : b[1] - a[1]) / len, ny = (ccw ? b[0] - a[0] : -(b[0] - a[0])) / len;
    return { p: [a[0] + nx * d, a[1] + ny * d] as P2, v: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as P2 };
  });
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i + n - 1) % n], B = lines[i];
    const den = A.v[0] * B.v[1] - A.v[1] * B.v[0];
    if (Math.abs(den) < 1e-9) { out.push([r3(B.p[0]), r3(B.p[1])]); continue; }
    const t = ((B.p[0] - A.p[0]) * B.v[1] - (B.p[1] - A.p[1]) * B.v[0]) / den;
    out.push([r3(A.p[0] + A.v[0] * t), r3(A.p[1] + A.v[1] * t)]);
  }
  if (selfCrossing(out) || Math.sign(signedArea(out)) !== Math.sign(signedArea(pts)) || Math.abs(signedArea(out)) < 1e-6) return null;
  return out;
}

export interface Footprint { building: string | null; rect: Rect }
export interface EdgeDistance { edge: number; from: P2; to: P2; distance: number; setback: number; /** metres inside the setback (0 when clear) */ short: number }
export interface Encroachment {
  building: string | null;
  rect: Rect;
  /** ok: clear; setback: inside the parcel but closer than a setback; outside: crosses or lies outside the parcel */
  status: 'ok' | 'setback' | 'outside';
  minDistance: number;
  nearestEdge: number;
  edges: EdgeDistance[];
}

/** Each footprint against the parcel: its distance to every parcel edge, and whether it crosses a setback line or the parcel. */
export function encroachments(parcel: Parcel, footprints: Footprint[]): Encroachment[] {
  const pts = parcel.outline, n = pts.length;
  return footprints.map((f) => {
    const edges: EdgeDistance[] = pts.map((a, i) => {
      const b = pts[(i + 1) % n], d = rectSegDistance(f.rect, a, b), s = setbackOf(parcel, i);
      return { edge: i, from: a, to: b, distance: r3(d), setback: s, short: r3(Math.max(0, s - d)) };
    });
    const c = corners(f.rect);
    const crosses = pts.some((a, i) => c.some((p, k) => segsCross(a, pts[(i + 1) % n], p, c[(k + 1) % 4])));
    const outside = crosses || c.some((p) => !inRing(p, pts)) || pts.some((p) => p[0] > f.rect[0] && p[0] < f.rect[2] && p[1] > f.rect[1] && p[1] < f.rect[3]);
    const near = edges.reduce((m, e) => (e.distance < m.distance ? e : m), edges[0]);
    return { building: f.building, rect: f.rect, status: outside ? 'outside' : edges.some((e) => e.short > 1e-6) ? 'setback' : 'ok', minDistance: near.distance, nearestEdge: near.edge, edges };
  });
}

/** The footprint of the house and of each detached building: the outer walls of its lowest floor at or above ground. */
export function houseFootprints(house: House): Footprint[] {
  const names = new Set<string | null>(house.floors.map((f) => f.building ?? null));
  const out: Footprint[] = [];
  for (const name of names) {
    const own = house.floors.filter((f) => (f.building ?? null) === name);
    const above = own.filter((f) => f.z >= -1e-6), pool = above.length ? above : own;
    const base = pool.reduce((m, f) => (f.z < m.z ? f : m), pool[0]);
    let rs = base.walls.filter((w) => w.outer).map((w) => w.rect);
    if (!rs.length) rs = base.walls.map((w) => w.rect);
    if (!rs.length) continue;
    out.push({ building: name, rect: [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[2])), Math.max(...rs.map((r) => r[3]))].map(r3) as Rect });
  }
  return out;
}

/** The parcel report of a house: the guide and every building's encroachment. null without a site.parcel. */
export function setbackReport(house: House): { outline: P2[]; setbacks: Parcel['setbacks']; guide: P2[] | null; buildings: Encroachment[] } | null {
  const parcel = house.site.parcel;
  if (!parcel) return null;
  return { outline: parcel.outline, setbacks: parcel.setbacks, guide: setbackGuide(parcel), buildings: encroachments(parcel, houseFootprints(house)) };
}
