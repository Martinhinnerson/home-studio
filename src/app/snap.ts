// Snapping and plan geometry for the editor's tools. Pure functions on house coordinates (metres,
// x east, y north), tested in test/app-snap.test.ts.

import { analyzeWalls } from '../geom/wall-graph.ts';
import { arcBand, arcFrame, arcLocal, arcPolyline } from '../geom/arc.ts';
import type { Wall, WallArc } from '../core/spec.ts';

export type P = [number, number];

export interface WallLine {
  src: string;              // "ground.walls[3]"
  index: number;            // its index in the floor's walls
  from: P;
  to: P;
  thickness: number;
  outer: boolean;
  /** a curved wall's arc (#476): lengths and offsets run along it */
  arc?: WallArc;
}
type Line = { from: P; to: P; arc?: WallArc };

export interface Snapped {
  p: P;
  kind: 'none' | 'grid' | 'end' | 'face' | 'line' | 'axis';
  wall?: WallLine;
}

export const round = (v: number, step = 0.001): number => Math.round(v / step) * step;
export const r3 = (v: number): number => Math.round(v * 1000) / 1000;
export const dist = (a: P, b: P): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function snapGrid(p: P, step: number): P {
  if (!(step > 0)) return [p[0], p[1]];
  return [r3(Math.round(p[0] / step) * step), r3(Math.round(p[1] / step) * step)];
}

/** Where p falls on the wall's centre line: t (metres from `from`, unclamped), the foot of the
 *  perpendicular, the signed distance (positive on the left, seen from `from`) and the length. Along the
 *  arc of a curved wall. */
export function project(p: P, w: Line): { t: number; foot: P; d: number; len: number } {
  if (w.arc) {
    const { u, v } = arcLocal(w.arc, p);
    return { t: u, foot: arcFrame(w.arc, u).p as P, d: v, len: w.arc.length };
  }
  const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / len, uy = dy / len;
  const t = (p[0] - w.from[0]) * ux + (p[1] - w.from[1]) * uy;
  const d = -(p[0] - w.from[0]) * uy + (p[1] - w.from[1]) * ux;
  return { t, foot: [w.from[0] + ux * t, w.from[1] + uy * t], d, len };
}

/** A wall's length along its centre line. */
export const wallLength = (w: Line): number => (w.arc ? w.arc.length : dist(w.from, w.to));

/** The point t metres along a wall and s to its left, with the direction the wall runs there. */
export function wallFrame(w: Line, t: number, s = 0): { p: P; u: P } {
  if (w.arc) { const f = arcFrame(w.arc, t, s); return { p: f.p as P, u: f.t as P }; }
  const L = dist(w.from, w.to) || 1, u: P = [(w.to[0] - w.from[0]) / L, (w.to[1] - w.from[1]) / L];
  return { p: [w.from[0] + u[0] * t - u[1] * s, w.from[1] + u[1] * t + u[0] * s], u };
}

/** A wall's footprint (or the part a..b of it) at this thickness: four corners, or a curved wall's band. */
export function wallShape(w: Line & { thickness: number }, thickness = w.thickness, a = -w.thickness / 2, b = wallLength(w) + w.thickness / 2): P[] {
  const h = thickness / 2;
  if (!w.arc) return [wallFrame(w, a, -h).p, wallFrame(w, b, -h).p, wallFrame(w, b, h).p, wallFrame(w, a, h).p];
  const L = w.arc.length, a1 = Math.max(0, Math.min(L, a)), b1 = Math.max(0, Math.min(L, b));
  const ring = b1 - a1 > 1e-6 ? arcBand(w.arc, a1, b1, -h, h) as P[] : [];
  // it runs on past an end along the tangent
  const side = (s: number) => [...(a < a1 ? [wallFrame(w, a, s).p] : []), ...(ring.length ? arcPolyline(w.arc!, a1, b1, s) as P[] : []), ...(b > b1 ? [wallFrame(w, b, s).p] : [])];
  return [...side(-h), ...side(h).reverse()];
}

/** The wall nearest p within tol of its body (its centre line plus half its thickness). */
export function wallAt(p: P, walls: WallLine[], tol = 0.15): { wall: WallLine; t: number; d: number } | null {
  let best: { wall: WallLine; t: number; d: number } | null = null;
  let bestErr = Infinity;
  for (const w of walls) {
    const { t, d, len } = project(p, w);
    if (t < -w.thickness / 2 - tol || t > len + w.thickness / 2 + tol) continue;
    const err = Math.max(0, Math.abs(d) - w.thickness / 2);
    if (err <= tol && err < bestErr) {
      bestErr = err;
      best = { wall: w, t, d };
    }
  }
  return best;
}

/** The wall a point of the model lies on or in (a hit on the walls' shared objects): the one whose
 *  body is nearest, counting how far the point is outside it across and along the wall, so that at
 *  a junction the wall that runs on past the point wins over one that ends there. */
export function wallUnder(p: P, walls: WallLine[], tol = 0.2): { wall: WallLine; t: number } | null {
  let best: { wall: WallLine; t: number } | null = null;
  let bestErr = Infinity;
  for (const w of walls) {
    const { t, d, len } = project(p, w);
    const across = Math.max(0, Math.abs(d) - w.thickness / 2);
    const along = Math.max(0, -t, t - len);
    if (across > tol || along > w.thickness / 2 + tol) continue;
    const err = across + along;
    if (err < bestErr - 1e-9) {
      bestErr = err;
      best = { wall: w, t };
    }
  }
  return best;
}

/** Snap a point for drawing walls and rooms: wall ends first, then wall faces and centre lines,
 *  then the grid. `exclude` leaves out the wall being dragged. */
export function snapPoint(p: P, walls: WallLine[], opts: { grid: number; tol: number; exclude?: string }): Snapped {
  const ws = walls.filter((w) => w.src !== opts.exclude);
  let best: Snapped | null = null;
  let bd = opts.tol;
  for (const w of ws)
    for (const e of [w.from, w.to]) {
      const d = dist(p, e);
      if (d <= bd) {
        bd = d;
        best = { p: [e[0], e[1]], kind: 'end', wall: w };
      }
    }
  if (best) return best;
  bd = opts.tol;
  for (const w of ws) {
    const { t, d, len } = project(p, w);
    if (t < 0 || t > len) continue;
    const g = opts.grid > 0 ? r3(Math.round(t / opts.grid) * opts.grid) : t;
    const tt = Math.min(len, Math.max(0, Math.abs(g - t) <= opts.tol ? g : t));
    for (const [off, kind] of [[0, 'line'], [w.thickness / 2, 'face'], [-w.thickness / 2, 'face']] as [number, 'line' | 'face'][]) {
      const e = Math.abs(d - off);
      if (e <= bd) {
        bd = e;
        const q = wallFrame(w, tt, off).p;
        best = { p: [r3(q[0]), r3(q[1])], kind, wall: w };
      }
    }
  }
  if (best) return best;
  if (opts.grid > 0) return { p: snapGrid(p, opts.grid), kind: 'grid' };
  return { p: [p[0], p[1]], kind: 'none' };
}

/** Keep a new segment from `a` horizontal or vertical when it is nearly so (within `deg`). */
export function snapAxis(a: P, p: P, deg = 8): P {
  const dx = p[0] - a[0], dy = p[1] - a[1];
  const ang = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
  if (ang < deg || ang > 180 - deg) return [p[0], a[1]];
  if (Math.abs(ang - 90) < deg) return [a[0], p[1]];
  return p;
}

/** An item of footprint w × d (turned by rot degrees) centred near c: if one of its sides comes
 *  within tol of a wall face, push it flush against that face (axis-aligned walls and arbitrary rotations). */
export function snapToWalls(c: P, size: [number, number], rot: number, walls: WallLine[], tol = 0.2): P {
  return snappedToWalls(c, size, rot, walls, tol).at;
}
/** The same, and which of x and y a wall set. */
export function snappedToWalls(c: P, size: [number, number], rot: number, walls: WallLine[], tol = 0.2): { at: P; x: boolean; y: boolean } {
  const radians = rot * Math.PI / 180;
  const cos = Math.abs(Math.cos(radians)), sin = Math.abs(Math.sin(radians));
  const hw = (size[0] * cos + size[1] * sin) / 2;
  const hd = (size[1] * cos + size[0] * sin) / 2;
  let [x, y] = c;
  let bestX = tol, bestY = tol;
  let nx: number | null = null, ny: number | null = null;
  for (const w of walls) {
    const horiz = Math.abs(w.to[1] - w.from[1]) < 1e-6, vert = Math.abs(w.to[0] - w.from[0]) < 1e-6;
    const h = w.thickness / 2;
    if (horiz) {
      const lo = Math.min(w.from[0], w.to[0]) - h, hi = Math.max(w.from[0], w.to[0]) + h;
      if (x + hw < lo || x - hw > hi) continue;
      const wy = w.from[1];
      for (const cand of [wy + h + hd, wy - h - hd]) {
        const e = Math.abs(y - cand);
        if (e < bestY) { bestY = e; ny = cand; }
      }
    } else if (vert) {
      const lo = Math.min(w.from[1], w.to[1]) - h, hi = Math.max(w.from[1], w.to[1]) + h;
      if (y + hd < lo || y - hd > hi) continue;
      const wx = w.from[0];
      for (const cand of [wx + h + hw, wx - h - hw]) {
        const e = Math.abs(x - cand);
        if (e < bestX) { bestX = e; nx = cand; }
      }
    }
  }
  if (nx !== null) x = nx;
  if (ny !== null) y = ny;
  return { at: [r3(x), r3(y)], x: nx !== null, y: ny !== null };
}

/** The side of a wall a point is on, as the house file names a face: n/s on an east-west wall,
 *  e/w on a north-south one, left/right (seen from `from`) on a wall at an angle. */
export function faceSide(p: P, w: Line): 'n' | 's' | 'e' | 'w' | 'left' | 'right' {
  if (w.arc) return project(p, w).d >= 0 ? 'left' : 'right';
  const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1];
  if (Math.abs(dy) < 1e-6) return p[1] >= w.from[1] ? 'n' : 's';
  if (Math.abs(dx) < 1e-6) return p[0] >= w.from[0] ? 'e' : 'w';
  return project(p, w).d >= 0 ? 'left' : 'right';
}

// ---- candidate ranking (G03) ------------------------------------------------------------------
// Pure. `snapCandidates` lists every magnet near a point, best first, so a tool can show the same
// candidate in its preview and commit it. Nothing here touches the house; build a SnapContext once
// per floor and reuse it while the pointer moves.

export type SnapKind =
  | 'endpoint' | 'intersection' | 'midpoint' | 'centre' | 'perpendicular' | 'on-wall-line' | 'on-wall-face' | 'extension' | 'grid'
  | 'guide' | 'guide-intersection';       // construction guides (guides.ts)

/** Rank order, best first. A candidate of an earlier kind beats a later kind that is nearer;
 *  within one kind the nearer wins. A wall's centre line and its faces rank together (the nearer
 *  wins, #46), and so does a construction guide; a guide's crossings rank with the wall crossings
 *  (#211). The grid is the fallback. */
export const SNAP_KIND_ORDER: readonly SnapKind[] =
  ['endpoint', 'intersection', 'guide-intersection', 'midpoint', 'centre', 'perpendicular', 'on-wall-line', 'on-wall-face', 'guide', 'extension', 'grid'];
const SAME_RANK: Partial<Record<SnapKind, SnapKind>> = { 'on-wall-line': 'on-wall-face', guide: 'on-wall-face', 'guide-intersection': 'intersection' };
const RANK = (k: SnapKind): number => SNAP_KIND_ORDER.indexOf(SAME_RANK[k] ?? k);

export interface SnapCandidate {
  /** the thing snapped to: a wall `src`, a room or item id, "a|b" for the two walls of an intersection, "grid" for the grid */
  target: string;
  kind: SnapKind;
  /** metres from the query point to `point` */
  distance: number;
  point: P;
  /** which part of the target: 'from' | 'to' | 'left' | 'right' | 'corner0'… | 'side0'… ; makes a candidate unique */
  detail?: string;
}

export interface SnapRoom { id: string; points: P[] }
/** An item footprint: centre, size [width (x before rotation), depth] and rotation in degrees counter-clockwise. */
export interface SnapItem { id: string; at: P; size: [number, number]; rot?: number }

export interface SnapContext {
  walls: WallLine[];
  /** where two walls' centre lines cross or meet (T foot); built from `walls` */
  intersections: { target: string; point: P }[];
  rooms: SnapRoom[];
  items: SnapItem[];
  grid: { step: number; origin: P };
}

export interface SnapOptions {
  /** reach in metres (convert the screen tolerance first). The grid is not limited by it. */
  tolerance: number;
  /** classes to use; default all */
  enabled?: Partial<Record<SnapKind, boolean>>;
  /** the last point of the draft, for perpendicular */
  anchor?: P;
  /** target ids to leave out (the wall or item being dragged) */
  exclude?: readonly string[];
  /** the candidate chosen last time (pass the previous best back in) */
  previous?: Pick<SnapCandidate, 'target' | 'kind' | 'detail'> | null;
  /** metres: it wins a near tie and stays valid this far past the tolerance. Default tolerance / 4. */
  hysteresis?: number;
  /** candidates found elsewhere (construction guides, guides.ts), already within reach: ranked with the rest */
  extra?: readonly SnapCandidate[];
}

const MIN_LEN = 1e-4;
const EPS = 1e-6;
const clean = (v: number): number => Math.round(v * 1e9) / 1e9 + 0;
const pt = (x: number, y: number): P => [clean(x), clean(y)];
export const snapKey = (c: Pick<SnapCandidate, 'target' | 'kind' | 'detail'>): string => `${c.kind}\u0000${c.target}\u0000${c.detail ?? ''}`;

/** Wall lines for a floor's normalized walls (through analyzeWalls); zero-length walls are left out. */
export function wallLinesFromWalls(walls: readonly Wall[]): WallLine[] {
  const g = analyzeWalls(walls);
  return g.segments.filter((s) => s.length > MIN_LEN).map((s) => ({
    src: walls[s.index].src, index: s.index, from: [s.a[0], s.a[1]] as P, to: [s.b[0], s.b[1]] as P, thickness: s.thickness, outer: s.outer,
    ...(walls[s.index].arc ? { arc: walls[s.index].arc! } : {}),
  }));
}

/** Where the centre lines of two walls meet, ends included (a T foot or a crossing); null when parallel or apart.
 *  A point that is the end of both walls (an L corner) is left to the endpoint class. */
function meet(a: WallLine, b: WallLine): P | null {
  if (a.arc || b.arc) return null;                  // a curved wall is met on its line or its ends
  const rx = a.to[0] - a.from[0], ry = a.to[1] - a.from[1], sx = b.to[0] - b.from[0], sy = b.to[1] - b.from[1];
  const den = rx * sy - ry * sx;
  const la = Math.hypot(rx, ry), lb = Math.hypot(sx, sy);
  if (Math.abs(den) < 1e-9 * la * lb) return null;
  const qx = b.from[0] - a.from[0], qy = b.from[1] - a.from[1];
  const t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
  const ea = EPS / la, eb = EPS / lb;
  if (t < -ea || t > 1 + ea || u < -eb || u > 1 + eb) return null;
  if ((t < ea || t > 1 - ea) && (u < eb || u > 1 - eb)) return null;
  return pt(a.from[0] + rx * t, a.from[1] + ry * t);
}

export function buildSnapContext(input: {
  walls?: readonly WallLine[]; rooms?: readonly SnapRoom[]; items?: readonly SnapItem[]; grid?: number; gridOrigin?: P;
}): SnapContext {
  const walls = (input.walls ?? []).filter((w) => dist(w.from, w.to) > MIN_LEN);
  const intersections: SnapContext['intersections'] = [];
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
    const p = meet(walls[i], walls[j]);
    if (p) intersections.push({ target: [walls[i].src, walls[j].src].sort().join('|'), point: p });
  }
  return {
    walls, intersections, rooms: [...(input.rooms ?? [])], items: [...(input.items ?? [])],
    grid: { step: input.grid ?? 0, origin: input.gridOrigin ?? [0, 0] },
  };
}

/** The grid node nearest p, on a grid of `step` whose lines pass through `origin`. Exact halves go up. */
export function nearestGridNode(p: P, step: number, origin: P = [0, 0]): P {
  const q = (v: number, o: number) => Math.floor((v - o) / step + 0.5 + 1e-9) * step + o;
  return pt(q(p[0], origin[0]), q(p[1], origin[1]));
}

/** An item's four corners (counter-clockwise from the back-left: -w,-d  +w,-d  +w,+d  -w,+d). */
export function footprintCorners(it: SnapItem): P[] {
  const a = ((it.rot ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const hw = it.size[0] / 2, hd = it.size[1] / 2;
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as P[]).map(([x, y]) => pt(it.at[0] + x * c - y * s, it.at[1] + x * s + y * c));
}

function polygonCentre(pts: P[]): P {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    const k = x0 * y1 - x1 * y0;
    a += k; cx += (x0 + x1) * k; cy += (y0 + y1) * k;
  }
  if (Math.abs(a) < 1e-9) return pt(pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length);
  return pt(cx / (3 * a), cy / (3 * a));
}

/** Every snap candidate for p, best first. Deterministic: sorted by kind order, then distance (to 1 µm),
 *  then target, detail and coordinates. With `previous`, that candidate stays in reach up to `hysteresis`
 *  past the tolerance and beats a rival of its own kind that is not nearer by more than `hysteresis`. */
export function snapCandidates(p: P, ctx: SnapContext, opts: SnapOptions): SnapCandidate[] {
  const tol = opts.tolerance, hyst = opts.hysteresis ?? tol / 4;
  const on = (k: SnapKind) => opts.enabled?.[k] !== false;
  const skip = new Set(opts.exclude ?? []);
  const prevKey = opts.previous ? snapKey(opts.previous) : null;
  const out = new Map<string, SnapCandidate>();
  const add = (target: string, kind: SnapKind, point: P, detail?: string, reach = tol) => {
    if (!on(kind) || skip.has(target)) return;
    const distance = clean(dist(p, point));
    const c: SnapCandidate = { target, kind, distance, point, ...(detail ? { detail } : {}) };
    const k = snapKey(c);
    if (distance > reach + (k === prevKey ? hyst : 0) + EPS) return;
    if (!out.has(k)) out.set(k, c);
  };

  // the normal of the wall the anchor stands on: a new wall square from it (#46)
  const normals: { src: string; a: P; n: P }[] = [];
  if (opts.anchor) for (const w of ctx.walls) {
    const a = project(opts.anchor, w), len = a.len, u = wallFrame(w, a.t).u;
    if (len > MIN_LEN && Math.abs(a.d) <= w.thickness / 2 + EPS && a.t >= -EPS && a.t <= len + EPS)
      normals.push({ src: w.src, a: opts.anchor, n: [-u[1], u[0]] });
  }

  for (const w of ctx.walls) {
    if (dist(w.from, w.to) <= MIN_LEN) continue;
    add(w.src, 'endpoint', pt(...w.from), 'from');
    add(w.src, 'endpoint', pt(...w.to), 'to');
    const { t, foot, d, len } = project(p, w), [ux, uy] = wallFrame(w, 0).u;
    add(w.src, 'midpoint', pt(...wallFrame(w, len / 2).p));
    if (t >= 0 && t <= len) {
      // inside the wall's body its centre line or a face is always in reach, however far the view
      // is zoomed in (half a face-to-centre distance at most)
      const inside = Math.abs(d) <= w.thickness / 2 + EPS;
      const reach = inside ? Math.max(tol, w.thickness / 4) : tol;
      add(w.src, 'on-wall-line', pt(...foot), undefined, reach);
      for (const [side, off] of [['left', w.thickness / 2], ['right', -w.thickness / 2]] as const)
        add(w.src, 'on-wall-face', pt(...wallFrame(w, t, off).p), side, reach);
    } else {
      add(w.src, 'extension', pt(...foot), t < 0 ? 'from' : 'to');
    }
    if (opts.anchor) {
      const a = project(opts.anchor, w);
      if (Math.abs(a.d) > w.thickness / 2 + EPS && a.t >= 0 && a.t <= len) add(w.src, 'perpendicular', pt(...a.foot));
    }
    // a square line from the anchor's wall meeting this wall's centre line or a face
    for (const nl of normals) {
      if (nl.src === w.src || w.arc) continue;
      for (const [detail, off] of [['line', 0], ['left', w.thickness / 2], ['right', -w.thickness / 2]] as const) {
        const ox = -uy * off, oy = ux * off;
        const den = nl.n[0] * uy - nl.n[1] * ux;
        if (Math.abs(den) < 1e-9) continue;
        const qx = w.from[0] + ox - nl.a[0], qy = w.from[1] + oy - nl.a[1];
        const s = (qx * uy - qy * ux) / den;                     // along the normal
        const x = nl.a[0] + nl.n[0] * s, y = nl.a[1] + nl.n[1] * s;
        const along = (x - w.from[0]) * ux + (y - w.from[1]) * uy;
        if (along < -EPS || along > len + EPS) continue;
        add(`${nl.src}|${w.src}`, 'intersection', pt(x, y), `normal-${detail}`);
      }
    }
  }
  for (const nl of normals) {
    const s = (p[0] - nl.a[0]) * nl.n[0] + (p[1] - nl.a[1]) * nl.n[1];
    if (Math.abs(s) > EPS) add(nl.src, 'perpendicular', pt(nl.a[0] + nl.n[0] * s, nl.a[1] + nl.n[1] * s), 'normal');
  }
  for (const x of ctx.intersections) add(x.target, 'intersection', x.point);

  for (const r of ctx.rooms) {
    const pts = r.points.filter((q, i) => dist(q, r.points[(i + 1) % r.points.length]) > MIN_LEN);
    if (pts.length < 3) continue;
    pts.forEach((q, i) => {
      add(r.id, 'endpoint', pt(...q), `corner${i}`);
      const n = pts[(i + 1) % pts.length];
      add(r.id, 'midpoint', pt((q[0] + n[0]) / 2, (q[1] + n[1]) / 2), `side${i}`);
    });
    add(r.id, 'centre', polygonCentre(pts));
  }
  for (const it of ctx.items) {
    if (!(it.size[0] > 0) || !(it.size[1] > 0)) { add(it.id, 'centre', pt(...it.at)); continue; }
    const cs = footprintCorners(it);
    cs.forEach((q, i) => {
      add(it.id, 'endpoint', q, `corner${i}`);
      const n = cs[(i + 1) % 4];
      add(it.id, 'midpoint', pt((q[0] + n[0]) / 2, (q[1] + n[1]) / 2), `side${i}`);
    });
    add(it.id, 'centre', pt(...it.at));
  }
  if (ctx.grid.step > 0) add('grid', 'grid', nearestGridNode(p, ctx.grid.step, ctx.grid.origin), undefined, Infinity);

  for (const c of opts.extra ?? []) if (on(c.kind) && !out.has(snapKey(c))) out.set(snapKey(c), c);

  const rank = RANK;
  const list = [...out.values()];
  const cmp = (a: SnapCandidate, b: SnapCandidate): number =>
    rank(a.kind) - rank(b.kind) || a.distance - b.distance || (a.target < b.target ? -1 : a.target > b.target ? 1 : 0)
    || ((a.detail ?? '') < (b.detail ?? '') ? -1 : (a.detail ?? '') > (b.detail ?? '') ? 1 : 0)
    || a.point[0] - b.point[0] || a.point[1] - b.point[1];
  list.sort(cmp);
  // hysteresis: inside the kind of the previous winner, it goes first when it is not further than the nearest by more than `hyst`
  if (prevKey) {
    const i = list.findIndex((c) => snapKey(c) === prevKey);
    if (i > 0) {
      const first = list.findIndex((c) => RANK(c.kind) === RANK(list[i].kind));
      if (first < i && list[i].distance - list[first].distance <= hyst + EPS) list.splice(first, 0, ...list.splice(i, 1));
    }
  }
  return list;
}

/** The best candidate, or null. */
export function bestSnap(p: P, ctx: SnapContext, opts: SnapOptions): SnapCandidate | null {
  return snapCandidates(p, ctx, opts)[0] ?? null;
}

/** A wall end drawn onto a face of a wall it meets at an angle goes to that wall's centre line, so the
 *  two join (a T) instead of stopping short at the face (#46). Along a wall (parallel) a face stays:
 *  the new wall runs flush beside it. `other` is the segment's other end. */
export function endToCentre(p: P, other: P, walls: readonly WallLine[]): P {
  const L = dist(p, other);
  if (L < 1e-6) return p;
  for (const w of walls) {
    const { t, d, len, foot } = project(p, w);
    if (t < -EPS || t > len + EPS || Math.abs(Math.abs(d) - w.thickness / 2) > 1e-4) continue;
    const [ux, uy] = wallFrame(w, t).u;
    const sin = Math.abs(((other[0] - p[0]) * uy - (other[1] - p[1]) * ux) / L);
    if (sin > 0.2) return [r3(foot[0]), r3(foot[1])];
  }
  return p;
}
