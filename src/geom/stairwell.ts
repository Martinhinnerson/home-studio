// Stairwell openings (#132). A stair that climbs to a floor leaves that floor open over it: the
// room floors above the treads are cut away and a balustrade stands round the opening. Derived from
// the stairs below, not stored: a stair has `well` (false: no opening), `well_rail` (false: no
// balustrade), `well_rail_height` and `well_rail_material`. A floor's `voids` (#475) are openings
// without a stair and become wells of their own floor the same way. One function for the builder (the floors'
// cut), the plan (the opening and balustrade) and the stair commands' reports.
import type { Floor, Well } from '../core/spec.ts';
import { stairLayout } from './stair-layout.ts';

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
      const others = ws.filter((o) => o !== w).flatMap((o) => o.rects as R[]);
      w.rail = w.rail.filter((piece) => {
        const [x0, y0, x1, y1] = railLine(piece, w.rects as R[]);
        return !others.some((r) => inside([(x0 + x1) / 2, (y0 + y1) / 2], r, 0.005));
      });
    }
  }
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

/** A room's floor area: the whole outline, the part a floor opening without a stair takes (a void,
 *  a hatch: #475) and what is left. Stairwells stay in the area, as before. */
export function roomFloorArea(f: Pick<Floor, 'wells'>, r: { rects: number[][]; points?: number[][] }): { area: number; open: number; net: number } {
  const poly: V2[][] = r.points?.length ? [r.points as V2[]] : r.rects.map(([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  const area = poly.reduce((a, p) => a + Math.abs(polyArea(p)), 0);
  let open = 0;
  for (const w of f.wells ?? []) if (w.kind) for (const h of w.rects) for (const p of poly) open += Math.abs(polyArea(clipRect(p, h as R)));
  const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
  return { area: r4(area), open: r4(open), net: r4(area - open) };
}

/** Whether a point counts as a room's floor: inside the outline of a room drawn by points (its `rects` are only the
 *  bounding box), and not over a void or a hatch. The same floor as roomFloorArea's net area. */
export function onRoomFloor(f: Pick<Floor, 'wells'> | undefined, r: { points?: number[][] }): (x: number, y: number) => boolean {
  const poly = r.points && r.points.length >= 3 ? r.points : null;
  const open = (f?.wells ?? []).filter((w) => w.kind).flatMap((w) => w.rects);
  return (x, y) => {
    if (open.some((h) => x > h[0] && x < h[2] && y > h[1] && y < h[3])) return false;
    if (!poly) return true;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[j];
      if ((ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
    }
    return inside;
  };
}

function polyArea(p: V2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}

/** A polygon cut to a rect (Sutherland–Hodgman: any polygon against the convex rect). */
function clipRect(p: V2[], [x0, y0, x1, y1]: R): V2[] {
  const sides: [(q: V2) => number][] = [[(q) => q[0] - x0], [(q) => x1 - q[0]], [(q) => q[1] - y0], [(q) => y1 - q[1]]];
  let out = p;
  for (const [d] of sides) {
    const next: V2[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i], b = out[(i + 1) % out.length], da = d(a), db = d(b);
      if (da >= 0) next.push(a);
      if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    out = next;
    if (!out.length) break;
  }
  return out;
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
