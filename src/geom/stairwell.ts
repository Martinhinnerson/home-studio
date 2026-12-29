// Stairwell openings (#132). A stair that climbs to a floor leaves that floor open over it: the
// room floors above the treads are cut away and a balustrade stands round the opening. Derived from
// the stairs below, not stored: a stair has `well` (false: no opening), `well_rail` (false: no
// balustrade), `well_rail_height` and `well_rail_material`. A floor's `voids` (#475) are openings
// without a stair and become wells of their own floor the same way. One function for the builder (the floors'
// cut), the plan (the opening and balustrade) and the stair commands' reports.
import type { Floor, Well } from '../core/spec.ts';
import { insideOrNull } from './room-inside.ts';
import { signedArea } from './mesh.ts';
import { convexPieces, minusRects } from './roof-faces.ts';
import { minusConvex } from './minus-convex.ts';
import { stairExit, stairLayout, treadPoly, treadWalk, type StairLayout } from './stair-layout.ts';
import { arcPoints, onCircle } from './stair-wedges.ts';

type R = [number, number, number, number];
type V2 = [number, number];
const EPS = 1e-6;
/** A tread whose top is this close under the floor above is where the stair arrives: not in the opening. */
const ARRIVE = 0.02;
/** A stair climbs to the floor whose level is within this of where it ends. */
const REACH = 0.35;
export const WELL_RAIL = 0.9;
/** The balustrade stands this far outside the opening's edge. */
const STAND = 0.03;

const inside = (p: V2, r: R, g = 0) => p[0] > r[0] - g && p[0] < r[2] + g && p[1] > r[1] - g && p[1] < r[3] + g;

/** The floor a stair on floor `fi` climbs to, if any: the one whose level is nearest where it ends. */
export function floorReached(floors: Pick<Floor, 'z' | 'height' | 'building'>[], fi: number, st: Parameters<typeof stairLayout>[0]): number {
  const A = floors[fi], L = stairLayout(st, A.height);
  const top = A.z + L.base + L.rise;
  let best = -1, d = REACH;
  floors.forEach((f, i) => {
    if (i === fi || f.z <= A.z + L.base + 0.3) return;
    if ((f.building || '') !== (A.building || '')) return;       // a stair stays in its own building (#601)
    if (Math.abs(f.z - top) <= d) { d = Math.abs(f.z - top); best = i; }
  });
  return best;
}

/** Fills `floor.wells` for every floor a stair climbs to (and clears it where none does). */
export function addWells(floors: Floor[]): void {
  for (const f of floors) delete f.wells;
  floors.forEach((A, fi) => {
    for (const st of A.stairs) {
      if (st.well === false) continue;
      const bi = floorReached(floors, fi, st);
      if (bi < 0) continue;
      const B = floors[bi];
      const L = stairLayout(st, A.height);
      const gap = B.z - A.z;
      if (L.parts.some((p) => p.wedges)) {
        const w = wedgeWell(st, A.id, L, gap, B);
        if (w) (B.wells ??= []).push(w);
        continue;
      }
      const open: R[] = [], arrive: R[] = [];
      for (const p of L.parts) for (const t of p.treads) (t.z < gap - ARRIVE ? open : arrive).push(t.rect);
      if (!open.length) continue;
      const rects = merge(open);
      const height = st.well_rail_height ?? WELL_RAIL;
      const rail = st.well_rail === false ? [] : edges(open, arrive, B.walls.map((w) => w.rect as R));
      (B.wells ??= []).push({ src: st.src, from: A.id, rects, rail, height, ...(st.well_rail_material ? { material: st.well_rail_material } : {}) });
    }
  });
  // openings without a stair (#475): a void's balustrade runs along its open edges, never along a wall
  for (const f of floors) for (const v of f.voids ?? []) {
    const rects = merge(v.rects as R[]);
    const rail = v.guard ? edges(rects, [], f.walls.map((w) => w.rect as R)) : [];
    (f.wells ??= []).push({ src: v.src, from: f.id, kind: v.kind, rects, rail, height: v.guard_height ?? WELL_RAIL, ...(v.guard_material ? { material: v.guard_material } : {}) });
  }
  // where two openings meet (a void beside a stairwell) the edge between them is open: no balustrade there
  for (const f of floors) {
    const ws = f.wells ?? [];
    if (ws.length < 2) continue;
    for (const w of ws) {
      const others = ws.filter((o) => o !== w && !o.polys).flatMap((o) => o.rects as R[]);
      w.rail = w.rail.filter((piece) => {
        const [x0, y0, x1, y1] = wellRail(w, piece);
        return !others.some((r) => inside([(x0 + x1) / 2, (y0 + y1) / 2], r, 0.005));
      });
    }
  }
}

type Wells = Pick<Well, 'rects' | 'polys'>[];

/** Where a balustrade piece of an opening stands. */
export const wellRail = (w: Pick<Well, 'rects' | 'polys'>, piece: R): R => (w.polys ? piece : railLine(piece, w.rects as R[]));

/** An opening as convex outlines. */
export const wellPolys = (w: Pick<Well, 'rects' | 'polys'>): V2[][] => w.polys ?? w.rects.map(([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);

/** Whether a point is over one of the openings. */
export function inWells(p: V2, wells: Wells): boolean {
  return wells.some((w) => (w.polys ? w.polys.some((q) => insideConvex(p, q)) : w.rects.some((h) => p[0] > h[0] && p[0] < h[2] && p[1] > h[1] && p[1] < h[3])));
}
function insideConvex(p: V2, q: V2[]): boolean {
  const s = signedArea(q) > 0 ? 1 : -1;
  return q.every((a, i) => { const b = q[(i + 1) % q.length]!; return s * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) > 0; });
}

/** What of a room's floor is left once the openings are cut away, as outlines: for openings of any shape. */
export function cutWells(r: { points?: number[][]; rects: number[][] }, wells: Wells): V2[][] {
  const boxes = wells.filter((w) => !w.polys);
  let left = r.points?.length ? minusRects(r.points as V2[], boxes.flatMap((w) => w.rects))
    : r.rects.flatMap((rect) => minusWells(rect as R, boxes)).map(([x0, y0, x1, y1]): V2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  for (const w of wells) if (w.polys) {
    const [x0, y0, x1, y1] = w.rects[0] as R;
    // an outline that is not convex (an L-shaped room) is cut in its convex pieces
    left = left.flatMap((p) => (p.some((q) => q[0] > x0) && p.some((q) => q[0] < x1) && p.some((q) => q[1] > y0) && p.some((q) => q[1] < y1) ? convexPieces(p) : [p]))
      .flatMap((p) => w.polys!.reduce<V2[][]>((ps, by) => ps.flatMap((q) => minusConvex(q, by as V2[])), [p]));
  }
  return left.filter((p) => Math.abs(signedArea(p)) > 1e-8);
}

/** The opening over a stair of wedge steps: over winders it is the flights and the turn, as rects; over a spiral stair, or
 *  a stair whose last step is a wedge, it is round, square or follows the steps. It leaves out the step one arrives on. */
function wedgeWell(st: Floor['stairs'][number], from: string, L: StairLayout, gap: number, B: Floor): Well | null {
  const walls = B.walls.map((w) => w.rect as R), height = st.well_rail_height ?? WELL_RAIL;
  const make = (w: Pick<Well, 'rects' | 'rail'> & Partial<Well>): Well => ({ src: st.src, from, ...w, height, ...(st.well_rail_material ? { material: st.well_rail_material } : {}) });
  const isOpen = (z: number) => z < gap - ARRIVE;
  const treads = L.parts.flatMap((p) => p.treads), open = treads.filter((t) => isOpen(t.z)), arrive = treads.filter((t) => !isOpen(t.z));
  if (!open.length) return null;
  const x = stairExit(L), exit = arrive.length && x ? { at: treadWalk(arrive.at(-1)!), dir: x.dir } : undefined;
  if (L.spiral) return make(spiralWell(st, L, open.length, arrive.length > 0, exit, walls));
  const turn = L.parts.find((p) => p.wedges)!;
  if (turn.treads.every((t) => isOpen(t.z))) {
    const rects = L.parts.flatMap((p) => (p.wedges ? p.wedges.cover! : p.treads.filter((t) => isOpen(t.z)).map((t) => t.rect)));
    return make({ rects: merge(rects), rail: st.well_rail === false ? [] : edges(rects, arrive.map((t) => t.rect), walls) });
  }
  // the stair ends in the turn: its steps one by one, a rail along each edge no other step shares
  const polys = open.flatMap((t) => convexPieces(treadPoly(t)));
  const all = [...polys, ...arrive.flatMap((t) => convexPieces(treadPoly(t)))];
  const rail: R[] = [];
  if (st.well_rail !== false) for (const p of polys) p.forEach((a, i) => {
    const b = p[(i + 1) % p.length]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.02) return;
    const s = signedArea(p) > 0 ? 1 : -1, out: V2 = [(s * (b[1] - a[1])) / len, (-s * (b[0] - a[0])) / len];
    const mid: V2 = [(a[0] + b[0]) / 2 + out[0] * 0.03, (a[1] + b[1]) / 2 + out[1] * 0.03];
    if (all.some((q) => insideConvex(mid, q)) || walls.some((r) => inside(mid, r, 0.01))) return;
    rail.push([a[0] + out[0] * STAND, a[1] + out[1] * STAND, b[0] + out[0] * STAND, b[1] + out[1] * STAND]);
  });
  return make({ rects: [boxOf(polys.flat())], polys, ...(exit ? { exit } : {}), rail });
}

const boxOf = (p: V2[]): R => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
/** A spiral stair's opening: the circle (or the square round it) less the last step and what is left of the turn after it,
 *  so one steps off onto the floor; the balustrade goes round it from where one arrives to the first step's edge. */
function spiralWell(st: Floor['stairs'][number], L: StairLayout, open: number, arrives: boolean, exit: Well['exit'], walls: R[]): Pick<Well, 'rects' | 'rail' | 'polys' | 'outline' | 'exit'> {
  const S = L.spiral!, d = S.sweep / L.steps, square = st.well_shape === 'square', c = S.centre, full = 2 * Math.PI;
  const end = open * d, from = Math.max(0, S.sweep - full, end - full), whole = end - from > full - 1e-6;
  const at = (a: number) => S.start + S.sign * a;
  /** The opening's edge from one angle to another, `off` outside it. */
  const rim = (a: number, b: number, off = 0, chord?: number): V2[] => {
    if (!square) return arcPoints(c, S.radius + off, at(a), at(b), chord);
    const R = S.radius + off, to = (v: number): V2 => { const p = onCircle([0, 0], 1, v), k = R / Math.max(Math.abs(p[0]), Math.abs(p[1])); return [c[0] + p[0] * k, c[1] + p[1] * k]; };
    const out = [to(at(a))], lo = Math.min(at(a), at(b)), hi = Math.max(at(a), at(b)), turns: number[] = [];
    for (let k = Math.ceil((lo - Math.PI / 4) / (Math.PI / 2)); k * (Math.PI / 2) + Math.PI / 4 < hi - 1e-9; k++) { const v = k * (Math.PI / 2) + Math.PI / 4; if (v > lo + 1e-9) turns.push(v); }
    if (S.sign < 0) turns.reverse();
    return [...out, ...turns.map(to), to(at(b))];
  };
  const span = end - from, parts = Math.max(1, Math.ceil(span / (Math.PI / 2) - 1e-9));   // sectors of a quarter turn at most: convex
  const polys = Array.from({ length: parts }, (_, k): V2[] => [c, ...rim(from + (span * k) / parts, from + (span * (k + 1)) / parts)]);
  const edge = rim(from, end), outline = whole ? edge.slice(0, -1) : [c, ...edge];
  const rail: R[] = [];
  if (st.well_rail !== false) {
    const near = (a: V2, b: V2) => [0.25, 0.5, 0.75].filter((k) => walls.some((r) => inside([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], r, 0.01))).length >= 2;
    const line = rim(from, end, STAND, 30).flatMap((p, i, all): V2[] => {      // pieces short enough to stop where a wall begins
      const q = all[i + 1];
      if (!q) return [p];
      const m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.6));
      return Array.from({ length: m }, (_, k): V2 => [p[0] + ((q[0] - p[0]) * k) / m, p[1] + ((q[1] - p[1]) * k) / m]);
    });
    if (!whole) line.unshift(onCircle(c, S.pole, at(from)));       // along the first step's front edge, or behind the last one
    for (let i = 0; i + 1 < line.length; i++) if (!near(line[i]!, line[i + 1]!)) rail.push([...line[i]!, ...line[i + 1]!] as R);
  }
  return { rects: [boxOf(polys.flat())], polys, outline, ...(arrives && exit ? { exit } : {}), rail };
}

/** An axis-aligned outline as rects (#475): the cells of its distinct x and y that lie inside it. */
export function outlineRects(points: V2[]): R[] | null {
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (Math.abs(a[0] - b[0]) > EPS && Math.abs(a[1] - b[1]) > EPS) return null;
  }
  const xs = [...new Set(points.map((p) => p[0]))].sort((a, b) => a - b), ys = [...new Set(points.map((p) => p[1]))].sort((a, b) => a - b);
  const within = (x: number, y: number) => {
    let c = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i], [xj, yj] = points[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const cells: R[] = [];
  for (let j = 0; j + 1 < ys.length; j++) for (let i = 0; i + 1 < xs.length; i++) {
    if (within((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)) cells.push([xs[i], ys[j], xs[i + 1], ys[j + 1]]);
  }
  return cells.length ? merge(cells) : null;
}

/** Whether a point counts as a room's floor: inside the walls (#712; the outline alone for a floor without walls, by
 *  its points when it is drawn by them, as its `rects` are only the bounding box) and not over a void or a hatch (#475).
 *  The same floor as roomInside's net area. */
export function onRoomFloor(f: (Pick<Floor, 'wells'> & Partial<Pick<Floor, 'walls' | 'blocks' | 'facade' | 'rooms'>>) | undefined, r: { key?: string; rects?: number[][]; points?: number[][] }): (x: number, y: number) => boolean {
  const room = f?.rooms?.find((x) => x.key === r.key) ?? (r as Parameters<typeof insideOrNull>[1]);
  const inside = f?.walls ? insideOrNull(f as Parameters<typeof insideOrNull>[0], room) : null;
  const poly = r.points && r.points.length >= 3 ? r.points : null;
  const open = (f?.wells ?? []).filter((w) => w.kind).flatMap((w) => w.rects);      // voids and hatches: always rects
  return (x, y) => {
    if (open.some((h) => x > h[0] && x < h[2] && y > h[1] && y < h[3])) return false;
    if (inside) return inside.contains([x, y]);
    if (!poly) return true;
    let on = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[j];
      if ((ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) on = !on;
    }
    return on;
  };
}

/** The grid the rects make: their distinct x and y, and which cells are inside one. */
function grid(rects: R[]) {
  const xs = [...new Set(rects.flatMap((r) => [r[0], r[2]]).map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((r) => [r[1], r[3]]).map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => a - b);
  const filled = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const c: V2 = [(xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2];
    return rects.some((r) => inside(c, r));
  };
  return { xs, ys, filled };
}

/** The union of rects as few rects: runs of cells along x, rows with the same run joined. */
export function merge(rects: R[]): R[] {
  const { xs, ys, filled } = grid(rects);
  const rows: R[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    for (let i = 0; i + 1 < xs.length; i++) {
      if (!filled(i, j)) continue;
      let k = i;
      while (filled(k + 1, j)) k++;
      rows.push([xs[i], ys[j], xs[k + 1], ys[j + 1]]);
      i = k;
    }
  }
  const out: R[] = [];
  for (const r of rows) {
    const same = out.find((o) => Math.abs(o[0] - r[0]) < EPS && Math.abs(o[2] - r[2]) < EPS && Math.abs(o[3] - r[1]) < EPS);
    if (same) same[3] = r[3]; else out.push([...r]);
  }
  return out;
}

/** The opening's edge as balustrade pieces: all of it but where the stair arrives on the floor and
 *  where a wall of the floor stands. Collinear neighbours are one piece. */
function edges(open: R[], arrive: R[], walls: R[]): R[] {
  const { xs, ys, filled } = grid(open);
  const keep = (mid: V2, out: V2): boolean => {
    const p: V2 = [mid[0] + out[0] * 0.03, mid[1] + out[1] * 0.03];
    return !arrive.some((r) => inside(p, r, 0.005)) && !walls.some((r) => inside(p, r, 0.01));
  };
  const pieces: R[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    for (let i = 0; i + 1 < xs.length; i++) {
      const here = filled(i, j);
      // the edge on the cell's west and south sides, where the neighbour differs
      if (here !== filled(i - 1, j)) {
        const out: V2 = here ? [-1, 0] : [1, 0], x = xs[i];
        if (keep([x, (ys[j] + ys[j + 1]) / 2], out)) pieces.push([x, ys[j], x, ys[j + 1]]);
      }
      if (here !== filled(i, j - 1)) {
        const out: V2 = here ? [0, -1] : [0, 1], y = ys[j];
        if (keep([(xs[i] + xs[i + 1]) / 2, y], out)) pieces.push([xs[i], y, xs[i + 1], y]);
      }
    }
  }
  // the east and north sides of the last cells
  for (let j = 0; j + 1 < ys.length; j++) if (filled(xs.length - 2, j) && keep([xs.at(-1)!, (ys[j] + ys[j + 1]) / 2], [1, 0])) pieces.push([xs.at(-1)!, ys[j], xs.at(-1)!, ys[j + 1]]);
  for (let i = 0; i + 1 < xs.length; i++) if (filled(i, ys.length - 2) && keep([(xs[i] + xs[i + 1]) / 2, ys.at(-1)!], [0, 1])) pieces.push([xs[i], ys.at(-1)!, xs[i + 1], ys.at(-1)!]);
  // join collinear touching pieces
  const out: R[] = [];
  for (const p of pieces.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const horiz = Math.abs(p[1] - p[3]) < EPS;
    const q = out.find((o) => (Math.abs(o[1] - o[3]) < EPS) === horiz && (horiz ? Math.abs(o[1] - p[1]) < EPS && Math.abs(o[2] - p[0]) < EPS : Math.abs(o[0] - p[0]) < EPS && Math.abs(o[3] - p[1]) < EPS));
    if (q) { q[2] = p[2]; q[3] = p[3]; } else out.push([...p]);
  }
  return out;
}

/** The side a balustrade piece stands on: away from the opening, `STAND` out from its edge. */
export function railLine(piece: R, rects: R[]): R {
  const horiz = Math.abs(piece[1] - piece[3]) < EPS;
  const mid: V2 = [(piece[0] + piece[2]) / 2, (piece[1] + piece[3]) / 2];
  const probe = (d: number): V2 => (horiz ? [mid[0], mid[1] + d] : [mid[0] + d, mid[1]]);
  const out = rects.some((r) => inside(probe(0.02), r)) ? -1 : 1;
  return horiz ? [piece[0], piece[1] + out * STAND, piece[2], piece[3] + out * STAND] : [piece[0] + out * STAND, piece[1], piece[2] + out * STAND, piece[3]];
}

/** What of a room's rects is left once the openings are cut away. */
export function minusWells(rect: R, wells: Pick<Well, 'rects'>[]): R[] {
  let pieces: R[] = [rect];
  for (const w of wells) for (const h of w.rects) {
    const next: R[] = [];
    for (const r of pieces) {
      if (h[0] >= r[2] - EPS || h[2] <= r[0] + EPS || h[1] >= r[3] - EPS || h[3] <= r[1] + EPS) { next.push(r); continue; }
      const x0 = Math.max(r[0], h[0]), x1 = Math.min(r[2], h[2]);
      if (h[0] > r[0] + EPS) next.push([r[0], r[1], h[0], r[3]]);
      if (h[2] < r[2] - EPS) next.push([h[2], r[1], r[2], r[3]]);
      if (h[1] > r[1] + EPS) next.push([x0, r[1], x1, h[1]]);
      if (h[3] < r[3] - EPS) next.push([x0, h[3], x1, r[3]]);
    }
    pieces = next;
  }
  return pieces;
}
