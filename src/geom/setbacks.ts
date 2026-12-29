// Parcel boundaries and setbacks (#253, F8): the inward setback guide of a possibly concave property outline
// with per-edge distances, and the encroachment check of every building footprint against it. Pure.
import type { House, P2, Parcel, Rect } from '../core/spec.ts';
import { ringToSite } from '../core/frame.ts';
import { selfCrossing } from './opening-shapes.ts';
import { groundFloorOf, stackFloors } from './settle.ts';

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

export function distPointSeg(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 < EPS ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function segsCross(a: P2, b: P2, c: P2, d: P2): boolean {
  const cr = (o: P2, p: P2, q: P2) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}
export function inRing(p: P2, ring: P2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function onRing(p: P2, ring: P2[]): boolean { return ring.some((a, i) => distPointSeg(p, a, ring[(i + 1) % ring.length]) < 1e-6); }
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

/** Shortest distance from a polygon (its filled area) to a segment (0 when they touch, cross or the segment lies inside). */
export function polySegDistance(poly: P2[], a: P2, b: P2): number {
  if (inRing(a, poly) || inRing(b, poly)) return 0;
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    if (segsCross(a, b, p, q)) return 0;
    d = Math.min(d, distPointSeg(p, a, b), distPointSeg(a, p, q), distPointSeg(b, p, q));
  }
  return d;
}

/** The outer outline (counter-clockwise, collinear points dropped) of the union of rectangles, holes filled;
 *  the largest piece when they fall apart. null for no area. */
export function rectsOutline(rects: Rect[]): P2[] | null {
  const rs = rects.filter((r) => r[2] - r[0] > EPS && r[3] - r[1] > EPS);
  if (!rs.length) return null;
  const xs = [...new Set(rs.flatMap((r) => [r[0], r[2]]))].sort((a, b) => a - b), ys = [...new Set(rs.flatMap((r) => [r[1], r[3]]))].sort((a, b) => a - b);
  const nx = xs.length - 1, ny = ys.length - 1;
  const full = (i: number, j: number) => rs.some((r) => r[0] <= xs[i] + EPS && xs[i + 1] <= r[2] + EPS && r[1] <= ys[j] + EPS && ys[j + 1] <= r[3] + EPS);
  // cells in a grid padded by one empty cell; what the outside cannot reach is filled
  const W = nx + 2, H = ny + 2, cell = new Uint8Array(W * H);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (full(i, j)) cell[(j + 1) * W + i + 1] = 1;
  const out = new Uint8Array(W * H), stack = [0];
  out[0] = 1;
  while (stack.length) {
    const c = stack.pop()!, x = c % W, y = (c - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const u = x + dx, v = y + dy;
      if (u < 0 || v < 0 || u >= W || v >= H) continue;
      const k = v * W + u;
      if (!out[k] && !cell[k]) { out[k] = 1; stack.push(k); }
    }
  }
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && !out[y * W + x];
  const X = (i: number) => xs[Math.min(Math.max(i - 1, 0), nx)], Y = (j: number) => ys[Math.min(Math.max(j - 1, 0), ny)];
  const next = new Map<string, P2[]>();
  const add = (a: P2, b: P2) => { const k = a.join(','); (next.get(k) ?? next.set(k, []).get(k)!).push(b); };
  for (let x = 1; x <= nx; x++) for (let y = 1; y <= ny; y++) {
    if (!filled(x, y)) continue;
    const x0 = X(x), x1 = X(x + 1), y0 = Y(y), y1 = Y(y + 1);
    if (!filled(x, y - 1)) add([x0, y0], [x1, y0]);
    if (!filled(x + 1, y)) add([x1, y0], [x1, y1]);
    if (!filled(x, y + 1)) add([x1, y1], [x0, y1]);
    if (!filled(x - 1, y)) add([x0, y1], [x0, y0]);
  }
  let best: P2[] | null = null;
  while (next.size) {
    const [k0, l0] = next.entries().next().value!;
    const start = k0.split(',').map(Number) as P2, ring: P2[] = [start];
    let at = start;
    for (let guard = 0; guard < 100000; guard++) {
      const l = next.get(at.join(','));
      if (!l?.length) break;
      const to = l.pop()!;
      if (!l.length) next.delete(at.join(','));
      if (to[0] === start[0] && to[1] === start[1]) break;
      ring.push(to); at = to;
    }
    next.delete(k0); void l0;
    const tidy = ring.filter((p, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > EPS; });
    if (tidy.length >= 3 && (!best || signedArea(tidy) > signedArea(best))) best = tidy;
  }
  return best && best.map((p) => [r3(p[0]), r3(p[1])] as P2);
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

/** A building's footprint: its outline `poly` (default: the rectangle) and the bounding `rect`. */
export interface Footprint { building: string | null; rect: Rect; poly?: P2[] }
export interface EdgeDistance { edge: number; from: P2; to: P2; distance: number; setback: number; /** metres inside the setback (0 when clear) */ short: number }
export interface Encroachment {
  building: string | null;
  rect: Rect;
  poly: P2[];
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
    const poly = f.poly ?? corners(f.rect);
    const edges: EdgeDistance[] = pts.map((a, i) => {
      const b = pts[(i + 1) % n], d = polySegDistance(poly, a, b), s = setbackOf(parcel, i);
      return { edge: i, from: a, to: b, distance: r3(d), setback: s, short: r3(Math.max(0, s - d)) };
    });
    const crosses = pts.some((a, i) => poly.some((p, k) => segsCross(a, pts[(i + 1) % n], p, poly[(k + 1) % poly.length])));
    const outside = crosses || poly.some((p) => !inRing(p, pts)) || pts.some((p) => inRing(p, poly) && !onRing(p, poly));
    const near = edges.reduce((m, e) => (e.distance < m.distance ? e : m), edges[0]);
    return { building: f.building, rect: f.rect, poly, status: outside ? 'outside' : edges.some((e) => e.short > 1e-6) ? 'setback' : 'ok', minDistance: near.distance, nearestEdge: near.edge, edges };
  });
}

/** The footprint of the house and of each detached building: the real outline of the outer walls of its ground floor
 *  together with any floor over it (a part that sticks out on one floor only counts; a basement does not; a non-rectangular house gives an L, not its bounding box). With `eaves`, the roofs' overhang
 *  counts too: the outline grows by each roof's eaves (and verge at the gables), and a roof with its own rect adds it. */
export function houseFootprints(house: House, o: { eaves?: boolean } = {}): Footprint[] {
  const names = new Set<string | null>(house.floors.map((f) => f.building ?? null));
  const out: Footprint[] = [];
  for (const name of names) {
    // what counts is the ground floor and whatever a floor over it sticks out with; a basement does not (settle.ts)
    const base = groundFloorOf(house.floors, name, house.site)!;
    const rs = stackFloors(house.floors, name).filter((f) => f.z >= base.z - 1e-6).flatMap((f) => {
      const outer = f.walls.filter((w) => w.outer);
      return (outer.length ? outer : f === base ? f.walls : []).map((w) => w.rect);
    });
    if (!rs.length) continue;
    let rects = rs;
    if (o.eaves) {
      const bb: Rect = [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[2])), Math.max(...rs.map((r) => r[3]))];
      let dx = 0, dy = 0;
      const extra: Rect[] = [];
      const top = stackFloors(house.floors, null).at(-1);   // a roof without floor: sits on the house's top floor
      for (const roof of house.site.roofs) {
        const fl = roof.floor ? house.floors.find((f) => f.id === roof.floor) : top;
        if (!fl || (fl.building ?? null) !== name) continue;
        const r = roof.rect ?? bb, eave = roof.overhang ?? 0, verge = roof.verge ?? eave;
        const alongX = (roof.ridge ?? (r[2] - r[0] >= r[3] - r[1] ? 'x' : 'y')) === 'x';
        const gable = roof.type === 'gable' || roof.type === 'gambrel' || roof.type === 'half-hip';
        const rx = gable ? (alongX ? verge : eave) : eave, ry = gable ? (alongX ? eave : verge) : eave;
        if (roof.rect) extra.push([r[0] - rx, r[1] - ry, r[2] + rx, r[3] + ry]);
        else { dx = Math.max(dx, rx); dy = Math.max(dy, ry); }
      }
      rects = [...rs.map((r) => [r[0] - dx, r[1] - dy, r[2] + dx, r[3] + dy] as Rect), ...extra];
    }
    const own = rectsOutline(rects);
    if (!own) continue;
    const poly = ringToSite(base.frame, own) as P2[];      // where a turned building stands (#603)
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    out.push({ building: name, rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], poly });
  }
  return out;
}

/** The parcel report of a house: the guide and every building's encroachment. null without a site.parcel. */
export function setbackReport(house: House): { outline: P2[]; setbacks: Parcel['setbacks']; guide: P2[] | null; buildings: Encroachment[] } | null {
  const parcel = house.site.parcel;
  if (!parcel) return null;
  return { outline: parcel.outline, setbacks: parcel.setbacks, guide: setbackGuide(parcel), buildings: encroachments(parcel, houseFootprints(house, { eaves: !!parcel.setbacks.count_eaves })) };
}
