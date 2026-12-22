// The enclosure finder (R07). Pure: for a clicked point on one floor, find the bounded interior face the
// walls make around it, using the walls' real thicknesses. Never changes the house, never guesses.
//
// Method: the walls' centre lines are cut at every joint (corners, T feet, crossings) into a planar
// arrangement. Its faces are walked as half-edge cycles; the face around the point is the smallest
// counter-clockwise cycle that contains it. Each cycle edge is then moved in by half its wall's
// thickness and neighbouring edges are joined at the real inner corner (a mitre), so a thick outer wall
// next to a thin partition gives the true room outline. A door, window or open passage is bridged by the
// wall itself unless its kind is listed in `passages`. When the point is not enclosed, the module tries
// closing each small gap between free wall ends and reports the ones that would make it enclosed (leaks).
import type { P2, Wall } from '../core/spec.ts';
import { openingSpan, wallFrame } from './openings.ts';
import { RoomGeometryError, roomOutline } from './room-geometry.ts';
import { refOf, wallSegment, type WallRef } from './wall-graph.ts';

export interface EnclosureOptions {
  /** Points closer than this are one point; metres. Default 0.01. */
  tolerance?: number;
  /** Opening kinds that count as passable, so the space runs on through them. Default none: a door, window or opening is bridged. */
  passages?: ('door' | 'window' | 'open')[];
  /** Largest gap between wall ends tried as a leak; metres. Default 1.5. */
  maxGap?: number;
  /** Walls standing free inside the space (a shaft, a pillar) are not an issue: the outline is the ring round them. */
  ignoreIslands?: boolean;
}

export interface BridgedOpening { wall: WallRef; /** index into that wall's ops (sorted by a) */ opening: number; kind: 'window' | 'door' | 'open' }

export interface BoundaryEdge {
  /** the wall(s) that stand here (more than one: duplicated or overlapping walls) */
  walls: WallRef[];
  /** the inside face of the wall along this stretch, in order round the polygon (counter-clockwise) */
  from: P2;
  to: P2;
  /** the wall's centre line between the same joints */
  centreFrom: P2;
  centreTo: P2;
  thickness: number;
  /** openings of this wall on the stretch, bridged by it */
  openings: BridgedOpening[];
}

export interface Leak {
  /** the gap's two sides: a free wall end, and a free end or a point on a wall */
  from: P2;
  to: P2;
  at: P2;
  width: number;
  /** the walls whose ends or bodies bound the gap */
  walls: WallRef[];
  /** closing this gap alone encloses the point (false: only together with the other leaks) */
  alone: boolean;
}

export type EnclosureIssueCode = 'island' | 'overlap' | 'sharp-angle' | 'degenerate' | 'inconsistent';
export interface EnclosureIssue { code: EnclosureIssueCode; message: string; walls: WallRef[]; at?: P2 }

export type EnclosureStatus =
  | 'enclosed'      // polygon and area are given
  | 'leak'          // not closed; `leaks` say where
  | 'exterior'      // outside every closed ring, and no small gap explains it
  | 'on-wall'       // the point is inside a wall
  | 'unsupported';  // see issues; polygon, when given, is only the outer outline

export interface Enclosure {
  status: EnclosureStatus;
  point: P2;
  /** the interior outline, counter-clockwise, no repeated or straight-through points */
  polygon?: P2[];
  /** m² */
  area?: number;
  boundary?: BoundaryEdge[];
  /** distinct boundary walls */
  walls?: WallRef[];
  /** the doors, windows and openings the boundary bridges */
  bridged?: BridgedOpening[];
  leaks?: Leak[];
  onWall?: WallRef[];
  issues: EnclosureIssue[];
}

// ---- small geometry ------------------------------------------------------------------------

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const crs = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const len = (a: P2) => Math.hypot(a[0], a[1]);
const add = (a: P2, b: P2, k = 1): P2 => [a[0] + b[0] * k, a[1] + b[1] * k];
const dist = (a: P2, b: P2) => len(sub(a, b));

function signedArea(pts: P2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}
function inside(pts: P2[], p: P2): boolean {
  let c = false;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) c = !c;
  }
  return c;
}

// ---- pieces: walls cut at the passages ---------------------------------------------------------

interface Piece { wall: number; a: P2; b: P2; t: number; extA: number; extB: number; virtual?: boolean }

function piecesOf(walls: readonly Wall[], passages: readonly string[], tol: number): Piece[] {
  const out: Piece[] = [];
  walls.forEach((w, i) => {
    const s = wallSegment(w, i);
    if (s.length <= tol) return;
    const cuts = passages.length ? w.ops.filter((o) => passages.includes(o.kind)).map((o) => openingSpan(wallFrame(w, i), o)).sort((p, q) => p.from - q.from) : [];
    let at = 0;
    const put = (u0: number, u1: number) => {
      if (u1 - u0 <= tol) return;
      out.push({ wall: i, a: add(s.a, s.dir, u0), b: add(s.a, s.dir, u1), t: s.thickness, extA: u0 <= tol ? s.ext[0] : 0, extB: u1 >= s.length - tol ? s.ext[1] : 0 });
    };
    for (const c of cuts) { put(at, Math.min(c.from, s.length)); at = Math.max(at, c.to); }
    put(at, s.length);
  });
  return out;
}

// ---- the arrangement --------------------------------------------------------------------------

interface Edge { u: number; v: number; t: number; walls: number[]; extU: number; extV: number; mixed: boolean; virtual: boolean }
interface Arr {
  nodes: P2[];
  edges: Edge[];
  /** per node: outgoing half-edge ids sorted counter-clockwise; half-edge 2e is u->v, 2e+1 is v->u */
  out: number[][];
  cycles: Cycle[];
  /** connected group of each node */
  group: number[];
}
interface Cycle { half: number[]; area: number; poly: P2[] }

const tail = (a: Arr, h: number) => (h & 1 ? a.edges[h >> 1].v : a.edges[h >> 1].u);
const head = (a: Arr, h: number) => (h & 1 ? a.edges[h >> 1].u : a.edges[h >> 1].v);

function arrange(pieces: readonly Piece[], tol: number): Arr {
  const nodes: P2[] = [];
  const nodeAt = (p: P2): number => {
    for (let i = 0; i < nodes.length; i++) if (dist(nodes[i], p) <= tol) return i;
    nodes.push([p[0], p[1]]);
    return nodes.length - 1;
  };
  for (const p of pieces) { nodeAt(p.a); nodeAt(p.b); }
  // crossings become nodes
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
    const p = pieces[i], q = pieces[j];
    const dp = sub(p.b, p.a), dq = sub(q.b, q.a), lp = len(dp), lq = len(dq);
    const c = crs(dp, dq) / (lp * lq);
    if (Math.abs(c) < 1e-9) continue;
    const w = sub(q.a, p.a);
    const s = crs(w, dq) / crs(dp, dq) * lp, r = crs(w, dp) / crs(dp, dq) * lq;
    if (s > tol && s < lp - tol && r > tol && r < lq - tol) nodeAt(add(p.a, dp, s / lp));
  }
  // cut every piece at the nodes on its body
  const edges: Edge[] = [];
  const key = new Map<string, number>();
  for (const p of pieces) {
    const dp = sub(p.b, p.a), lp = len(dp), d: P2 = [dp[0] / lp, dp[1] / lp];
    const cuts: { u: number; node: number }[] = [];
    nodes.forEach((n, k) => {
      const u = dot(sub(n, p.a), d);
      if (u >= -tol && u <= lp + tol && Math.abs(crs(d, sub(n, p.a))) <= tol) cuts.push({ u: Math.max(0, Math.min(lp, u)), node: k });
    });
    cuts.sort((x, y) => x.u - y.u);
    for (let k = 1; k < cuts.length; k++) {
      const [x, y] = [cuts[k - 1], cuts[k]];
      if (x.node === y.node) continue;
      const first = k === 1, last = k === cuts.length - 1;
      const e: Edge = { u: x.node, v: y.node, t: p.t, walls: p.virtual ? [] : [p.wall], extU: first ? p.extA : 0, extV: last ? p.extB : 0, mixed: false, virtual: !!p.virtual };
      const lo = Math.min(e.u, e.v), hi = Math.max(e.u, e.v), id = `${lo}:${hi}`;
      const at = key.get(id);
      if (at === undefined) { key.set(id, edges.length); edges.push(e); continue; }
      const m = edges[at];                                 // the same stretch twice: merge, remember it
      const [eu, ev] = m.u === e.u ? [e.extU, e.extV] : [e.extV, e.extU];
      if (!e.virtual) {
        m.mixed = m.mixed || Math.abs(m.t - e.t) > 1e-6;
        m.walls = [...new Set([...m.walls, ...e.walls])];
        m.t = Math.max(m.t, e.t);
      }
      m.extU = Math.max(m.extU, eu); m.extV = Math.max(m.extV, ev);
      m.virtual = m.virtual && e.virtual;
    }
  }
  // half-edges around the nodes
  const out: number[][] = nodes.map(() => []);
  edges.forEach((e, i) => { out[e.u].push(2 * i); out[e.v].push(2 * i + 1); });
  const arr: Arr = { nodes, edges, out, cycles: [], group: [] };
  const angle = (h: number) => { const d = sub(nodes[head(arr, h)], nodes[tail(arr, h)]); return Math.atan2(d[1], d[0]); };
  out.forEach((l) => l.sort((x, y) => angle(x) - angle(y)));
  // groups
  const g = nodes.map((_, i) => i);
  const f = (i: number): number => (g[i] === i ? i : (g[i] = f(g[i])));
  edges.forEach((e) => { g[f(e.u)] = f(e.v); });
  arr.group = nodes.map((_, i) => f(i));
  // faces: walk with the face on the left
  const seen = new Set<number>();
  for (let h0 = 0; h0 < edges.length * 2; h0++) {
    if (seen.has(h0)) continue;
    const half: number[] = [];
    for (let h = h0; !seen.has(h); ) {
      seen.add(h); half.push(h);
      const twin = h ^ 1, l = out[head(arr, h)];
      h = l[(l.indexOf(twin) - 1 + l.length) % l.length];
    }
    const poly = half.map((h) => nodes[tail(arr, h)]);
    arr.cycles.push({ half, poly, area: signedArea(poly) });
  }
  return arr;
}

/** The smallest bounded cycle around a point, or null. */
function faceAround(a: Arr, p: P2): Cycle | null {
  let best: Cycle | null = null;
  for (const c of a.cycles) if (c.area > 1e-9 && inside(c.poly, p) && (!best || c.area < best.area)) best = c;
  return best;
}

// ---- the inside outline --------------------------------------------------------------------------

interface Joined { points: P2[]; sharp: boolean; overlap: boolean }

/** Where the inside faces of two consecutive cycle edges meet at the node between them. */
function join(a: Arr, hi: number, hj: number): Joined {
  const ei = a.edges[hi >> 1], ej = a.edges[hj >> 1];
  const v = a.nodes[head(a, hi)];
  const di = unit(sub(a.nodes[head(a, hi)], a.nodes[tail(a, hi)])), dj = unit(sub(a.nodes[head(a, hj)], a.nodes[tail(a, hj)]));
  const ni: P2 = [-di[1], di[0]], nj: P2 = [-dj[1], dj[0]];
  const ci = ei.t / 2, cj = ej.t / 2;
  const pi = add(v, ni, ci), pj = add(v, nj, cj);
  const cr = crs(di, dj), dt = dot(di, dj);
  if (Math.abs(cr) < 0.02) {
    if (dt > 0) return { points: Math.abs(ci - cj) < 1e-9 ? [pi] : [pi, pj], sharp: false, overlap: false };
    if ((hi ^ 1) === hj) {                                   // the tip of a wall that ends in the room
      const ext = (hi & 1 ? ei.extU : ei.extV);
      return { points: [add(pi, di, ext), add(pj, di, ext)], sharp: false, overlap: false };
    }
    return { points: [pi, pj], sharp: false, overlap: true }; // two different walls run back along each other
  }
  const s = crs(sub(pj, pi), dj) / cr;
  return { points: [add(pi, di, s)], sharp: dt < 0 && Math.abs(cr) < 0.1, overlap: false };
}
const unit = (a: P2): P2 => { const l = len(a); return l ? [a[0] / l, a[1] / l] : [1, 0]; };

/** Drop repeated and straight-through points. */
function simplify(pts: P2[]): P2[] {
  let out = pts.filter((p, i) => dist(p, pts[(i + pts.length - 1) % pts.length]) > 1e-7);
  for (let again = true; again && out.length > 3; ) {
    again = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
      if (Math.abs(crs(sub(b, a), sub(c, b))) < 1e-9 && dot(sub(b, a), sub(c, b)) > 0) { out = out.filter((_, k) => k !== i); again = true; break; }
    }
  }
  return out;
}

// ---- the finder ----------------------------------------------------------------------------------

export function findEnclosure(walls: readonly Wall[], point: P2, opts: EnclosureOptions = {}): Enclosure {
  const tol = opts.tolerance ?? 0.01, maxGap = opts.maxGap ?? 1.5;
  const passages = opts.passages ?? [];
  const refs = walls.map((w, i) => refOf(wallSegment(w, i)));
  const ref = (i: number) => refs[i];
  const base = (status: EnclosureStatus): Enclosure => ({ status, point, issues: [] });
  const pieces = piecesOf(walls, passages, tol);

  // inside a wall
  const onWall = new Set<number>();
  for (const p of pieces) {
    const d = unit(sub(p.b, p.a)), l = dist(p.a, p.b), w = sub(point, p.a);
    const u = dot(w, d), v = Math.abs(crs(d, w));
    if (u >= -p.extA && u <= l + p.extB && v < p.t / 2 - 1e-9) onWall.add(p.wall);
  }
  if (onWall.size) return { ...base('on-wall'), onWall: [...onWall].sort((a, b) => a - b).map(ref) };

  const arr = arrange(pieces, tol);
  const face = faceAround(arr, point);
  if (!face) return notEnclosed(walls, pieces, arr, point, tol, maxGap, ref, base);

  const res = base('enclosed');
  const issues = res.issues;
  const atNode = (h: number) => arr.nodes[tail(arr, h)];

  // topology the finder does not support
  const myGroup = arr.group[tail(arr, face.half[0])];
  const islands = new Map<number, Set<number>>();
  arr.edges.forEach((e) => {
    const gp = arr.group[e.u];
    if (gp === myGroup || e.virtual || !inside(face.poly, arr.nodes[e.u])) return;
    (islands.get(gp) ?? islands.set(gp, new Set()).get(gp)!).add(e.walls[0]);
  });
  if (!opts.ignoreIslands) for (const ws of islands.values()) {
    const list = [...ws].filter((w) => w !== undefined).sort((a, b) => a - b).map(ref);
    issues.push({ code: 'island', message: `walls ${list.map((r) => r.id).join(', ')} stand free inside this space (a shaft or pillar): an enclosure with a hole is not supported`, walls: list, at: arr.nodes[arr.edges.findIndex((e) => !e.virtual && ws.has(e.walls[0]))] });
  }

  // the inside outline
  const joins: Joined[] = face.half.map((h, k) => join(arr, h, face.half[(k + 1) % face.half.length]));
  face.half.forEach((h, k) => {
    const e = arr.edges[h >> 1];
    if (e.mixed) issues.push({ code: 'overlap', message: `walls ${e.walls.map((w) => ref(w).id).join(', ')} lie on top of each other with different thicknesses along this boundary`, walls: e.walls.map(ref), at: atNode(h) });
    if (joins[k].sharp) issues.push({ code: 'sharp-angle', message: 'two boundary walls meet at a very sharp angle', walls: [...new Set([h, face.half[(k + 1) % face.half.length]].flatMap((x) => arr.edges[x >> 1].walls))].map(ref), at: arr.nodes[head(arr, h)] });
    if (joins[k].overlap && !e.mixed) issues.push({ code: 'overlap', message: 'two different walls run back along each other at a corner', walls: e.walls.map(ref), at: arr.nodes[head(arr, h)] });
  });
  let poly = simplify(joins.flatMap((j) => j.points));
  try { poly = roomOutline(poly).points; } catch (err) {
    if (!(err instanceof RoomGeometryError)) throw err;
    issues.push({ code: 'degenerate', message: `the inside outline is not a simple polygon: ${err.message}`, walls: [...new Set(face.half.flatMap((h) => arr.edges[h >> 1].walls))].map(ref) });
  }
  if (!issues.some((i) => i.code === 'degenerate') && !inside(poly, point)) {
    issues.push({ code: 'inconsistent', message: 'the point is not inside the outline the walls leave', walls: [] });
  }
  res.polygon = poly;
  res.area = Math.abs(signedArea(poly));

  // boundary edges, with the openings each one bridges
  const faceLine = (k: number): [P2, P2] => {
    const prev = joins[(k + joins.length - 1) % joins.length].points, next = joins[k].points;
    return [prev[prev.length - 1], next[0]];
  };
  const bridged: BridgedOpening[] = [], seenOp = new Set<string>();
  res.boundary = face.half.map((h, k) => {
    const e = arr.edges[h >> 1];
    const [from, to] = faceLine(k);
    const cf = atNode(h), ct = arr.nodes[head(arr, h)];
    const openings: BridgedOpening[] = [];
    for (const wi of e.walls) {
      const f = wallFrame(walls[wi], wi);
      const lo = (cf[0] - f.seg.a[0]) * f.seg.dir[0] + (cf[1] - f.seg.a[1]) * f.seg.dir[1];
      const hi = (ct[0] - f.seg.a[0]) * f.seg.dir[0] + (ct[1] - f.seg.a[1]) * f.seg.dir[1];
      walls[wi].ops.forEach((o, oi) => {
        const s = openingSpan(f, o);
        if (s.to > Math.min(lo, hi) + tol && s.from < Math.max(lo, hi) - tol) {
          const b = { wall: ref(wi), opening: oi, kind: o.kind };
          openings.push(b);
          if (!seenOp.has(`${wi}:${oi}`)) { seenOp.add(`${wi}:${oi}`); bridged.push(b); }
        }
      });
    }
    return { walls: e.walls.map(ref), from, to, centreFrom: cf, centreTo: ct, thickness: e.t, openings };
  });
  res.bridged = bridged;
  res.walls = [...new Set(face.half.flatMap((h) => arr.edges[h >> 1].walls))].sort((a, b) => a - b).map(ref);
  if (issues.length) res.status = 'unsupported';
  return res;
}

/** The point is outside every closed ring: a leak (a small gap would close it) or simply outside. */
function notEnclosed(walls: readonly Wall[], pieces: Piece[], arr: Arr, point: P2, tol: number, maxGap: number, ref: (i: number) => WallRef, base: (s: EnclosureStatus) => Enclosure): Enclosure {
  const degree = arr.nodes.map(() => 0);
  arr.edges.forEach((e) => { degree[e.u]++; degree[e.v]++; });
  const dangling = degree.flatMap((d, i) => (d === 1 ? [i] : []));
  interface Cand { from: number; to: P2; toNode: number | null; edge: number | null; d: number }
  const cands: Cand[] = [];
  for (const n of dangling) {
    const mine: Cand[] = [];
    const myEdge = arr.edges.findIndex((e) => e.u === n || e.v === n);
    for (const m of dangling) {
      if (m === n) continue;
      const d = dist(arr.nodes[n], arr.nodes[m]);
      const e = arr.edges[myEdge];
      if (d > tol && d <= maxGap && !(e.u === m || e.v === m)) mine.push({ from: n, to: arr.nodes[m], toNode: m, edge: null, d });
    }
    arr.edges.forEach((e, k) => {
      if (k === myEdge || e.virtual) return;
      const a = arr.nodes[e.u], dir = unit(sub(arr.nodes[e.v], a)), l = dist(a, arr.nodes[e.v]);
      const u = dot(sub(arr.nodes[n], a), dir);
      if (u <= tol || u >= l - tol) return;
      const q = add(a, dir, u), d = dist(q, arr.nodes[n]);
      if (d > tol && d <= maxGap) mine.push({ from: n, to: q, toNode: null, edge: k, d });
    });
    mine.sort((a, b) => a.d - b.d);
    cands.push(...mine.slice(0, 3));
  }
  const seenPair = new Set<string>();
  const unique = cands.filter((c) => {
    const k = c.toNode !== null ? [Math.min(c.from, c.toNode), Math.max(c.from, c.toNode)].join('-') : `${c.from}>${c.edge}`;
    if (seenPair.has(k)) return false;
    seenPair.add(k); return true;
  }).sort((a, b) => a.d - b.d).slice(0, 60);

  const wallsAt = (n: number | null, edge: number | null): number[] =>
    n !== null ? arr.edges.filter((e) => e.u === n || e.v === n).flatMap((e) => e.walls) : arr.edges[edge!].walls;
  const toLeak = (c: Cand, alone: boolean): Leak => ({
    from: arr.nodes[c.from], to: c.to, at: [(arr.nodes[c.from][0] + c.to[0]) / 2, (arr.nodes[c.from][1] + c.to[1]) / 2], width: c.d, alone,
    walls: [...new Set([...wallsAt(c.from, null), ...wallsAt(c.toNode, c.edge)])].sort((a, b) => a - b).map(ref),
  });
  const virtual = (c: Cand): Piece => ({ wall: -1, a: arr.nodes[c.from], b: c.to, t: 0, extA: 0, extB: 0, virtual: true });
  const closes = (cs: Cand[]) => faceAround(arrange([...pieces, ...cs.map(virtual)], tol), point) !== null;

  const single = unique.filter((c) => closes([c]));
  if (single.length) return { ...base('leak'), leaks: single.map((c) => toLeak(c, true)) };
  // several gaps at once: the nearest few from every free end
  const together: Cand[] = [];
  for (const n of dangling) { const first = unique.find((c) => c.from === n); if (first) together.push(first); }
  if (together.length > 1 && closes(together)) return { ...base('leak'), leaks: together.map((c) => toLeak(c, false)) };
  return base('exterior');
}
