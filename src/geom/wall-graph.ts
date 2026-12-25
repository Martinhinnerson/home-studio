// A wall graph and diagnostics for one floor (W01). Pure: reads walls, never changes them.
// Metres, plan coordinates (x east, y north). Walls are compared by their centre lines; the
// thickness is carried along. Openings are ignored on purpose: a door or window gap never breaks
// connectivity, because the host wall is one segment.
import { lenText } from '../core/display-units.ts';
import type { P2, Wall, WallArc } from '../core/spec.ts';
import { arcLocal, arcMeets, arcPoint, arcPolyline } from './arc.ts';

export interface WallRef { index: number; id: string }

/** A wall as a centre-line segment from its `from` to its `to` point. */
export interface WallSeg {
  index: number;
  id: string;
  a: P2;                       // the `from` end
  b: P2;                       // the `to` end
  thickness: number;
  length: number;
  dir: P2;                     // unit vector a -> b ([1, 0] for a zero-length wall)
  outer: boolean;
  angled: boolean;
  /** how far the built wall runs past the centre line at [from, to] (half a thickness when `extend` is on) */
  ext: [number, number];
  /** a curved wall's arc (#476): a, b, length and dir are then the straight line between its ends */
  arc?: WallArc;
}
/** How long a wall runs along its centre line. */
export const runOf = (s: WallSeg): number => s.arc?.length ?? s.length;

/** A wall's id: its own `id` when the house file ever gives one, else its `src` ("ground.walls[3]"). */
export function wallId(w: Wall): string { return (w as { id?: string }).id ?? w.src; }

/** The centre line of a normalized wall. Straight walls use `line` (the real from/to points); a wall without it
 *  (hand-made) falls back to its rectangle's long axis. Angled walls use origin, angle and length. */
export function wallSegment(w: Wall, index: number): WallSeg {
  let a: P2, b: P2, t: number, ext: [number, number];
  if (w.angle != null && w.origin && w.length != null) {
    const r = (w.angle * Math.PI) / 180;
    a = [w.origin[0], w.origin[1]];
    b = [a[0] + Math.cos(r) * w.length, a[1] + Math.sin(r) * w.length];
    t = w.thickness ?? 0.12;
    ext = [t / 2, t / 2];
  } else if (w.line) {
    a = [w.line[0][0], w.line[0][1]]; b = [w.line[1][0], w.line[1][1]]; t = w.line[2];
    const rectLen = w.horiz ? w.rect[2] - w.rect[0] : w.rect[3] - w.rect[1];
    const e = Math.max(0, Math.round(((rectLen - Math.hypot(b[0] - a[0], b[1] - a[1])) / 2) * 1e6) / 1e6);
    ext = [e, e];
  } else {
    const [x0, y0, x1, y1] = w.rect;
    if (w.horiz) { a = [x0, (y0 + y1) / 2]; b = [x1, a[1]]; t = y1 - y0; } else { a = [(x0 + x1) / 2, y0]; b = [a[0], y1]; t = x1 - x0; }
    ext = [0, 0];
  }
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return {
    index, id: wallId(w), a, b, thickness: t, length, outer: w.outer, angled: w.angle != null, ext, ...(w.arc ? { arc: w.arc } : {}),
    dir: length > 0 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [1, 0],
  };
}

export const refOf = (s: WallSeg): WallRef => ({ index: s.index, id: s.id });

// ---- small geometry ------------------------------------------------------------------------

export const dist = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]);
export const cross2 = (u: P2, v: P2) => u[0] * v[1] - u[1] * v[0];

/** Distance from p to the segment, the parameter along it in metres (clamped) and the nearest point. */
export function nearestOnSeg(s: WallSeg, p: P2): { d: number; u: number; at: P2 } {
  if (s.arc) {
    const u = Math.max(0, Math.min(s.arc.length, arcLocal(s.arc, p).u)), at = arcPoint(s.arc, u);
    return { d: dist(p, at), u, at };
  }
  const u = Math.max(0, Math.min(s.length, (p[0] - s.a[0]) * s.dir[0] + (p[1] - s.a[1]) * s.dir[1]));
  const at: P2 = [s.a[0] + s.dir[0] * u, s.a[1] + s.dir[1] * u];
  return { d: dist(p, at), u, at };
}

/** Where two walls' centre lines meet when one of them, or both, are curved. */
function curvedMeets(s: WallSeg, o: WallSeg): P2[] {
  const arc = s.arc ?? o.arc!, other = s.arc ? o : s;
  const line = other.arc ? arcPolyline(other.arc, 0, other.arc.length, 0, 0.0005) : [other.a, other.b];
  const out: P2[] = [];
  for (let k = 0; k + 1 < line.length; k++) {
    const [p, q] = [line[k], line[k + 1]], L = dist(p, q);
    if (L < 1e-9) continue;
    for (const x of arcMeets(arc, p, q)) {
      const u = ((x[0] - p[0]) * (q[0] - p[0]) + (x[1] - p[1]) * (q[1] - p[1])) / L;
      if (u > -1e-6 && u < L + 1e-6 && !out.some((y) => dist(x, y) < 0.01)) out.push(x);
    }
  }
  return out;
}

// ---- the graph -----------------------------------------------------------------------------

export type EndKind =
  | 'free'        // nothing touches this end
  | 'corner'      // exactly one other wall's end meets it
  | 'junction'    // three or more ends meet, or ends meet at a point on a wall
  | 't';          // this end lies on the body of another wall (a T)

export interface EndInfo {
  wall: WallRef;
  end: 'from' | 'to';
  at: P2;
  kind: EndKind;
  node: number;
  /** other walls with an end at this node */
  joins: WallRef[];
  /** walls whose body this end touches */
  hosts: WallRef[];
}

export interface GraphNode { id: number; at: P2; ends: { wall: WallRef; end: 'from' | 'to' }[] }
export interface TJunction { stem: WallRef; end: 'from' | 'to'; host: WallRef; at: P2; /** metres from the host's `from` end */ hostOffset: number }
export interface Crossing { walls: [WallRef, WallRef]; at: P2 }
export interface Duplicate { walls: [WallRef, WallRef]; sameThickness: boolean }
export interface Overlap { walls: [WallRef, WallRef]; from: P2; to: P2; length: number }
export interface NearMiss {
  wall: WallRef; end: 'from' | 'to'; at: P2;
  target: WallRef; targetAt: P2;
  /** the target point is the target's own end ('end') or a point on its body ('body') */
  targetKind: 'end' | 'body';
  distance: number;
}

export type DiagnosticCode = 'zero-length' | 'duplicate' | 'overlap' | 'crossing' | 'near-miss' | 'free-end' | 't-junction';
export interface Diagnostic {
  code: DiagnosticCode;
  severity: 'error' | 'warning' | 'info';
  walls: WallRef[];
  at?: P2;
  message: string;
}

export interface WallGraph {
  tolerance: number;
  segments: WallSeg[];
  nodes: GraphNode[];
  /** per wall: its [from, to] end */
  ends: [EndInfo, EndInfo][];
  tJunctions: TJunction[];
  crossings: Crossing[];
  duplicates: Duplicate[];
  overlaps: Overlap[];
  nearMisses: NearMiss[];
  zeroLength: WallRef[];
  /** connected groups of wall indexes (joined at ends, T-junctions or crossings), sorted */
  components: number[][];
  diagnostics: Diagnostic[];
  /** walls joined to wall `i` at an end or by a T (either way round) or crossing */
  neighbours(i: number): number[];
}

export interface WallGraphOptions {
  /** Points closer than this are the same point; metres. Default 0.01. */
  tolerance?: number;
  /** A free end this near (beyond the tolerance) to another wall is a near miss. Default 0.15. */
  nearMiss?: number;
}

export function analyzeWalls(walls: readonly Wall[], opts: WallGraphOptions = {}): WallGraph {
  const tol = opts.tolerance ?? 0.01, near = opts.nearMiss ?? 0.15;
  const segs = walls.map((w, i) => wallSegment(w, i));
  const refs = segs.map(refOf);
  const n = segs.length;
  const live = (i: number) => segs[i].length > tol;

  // nodes: cluster end points within the tolerance (zero-length walls take part like any other)
  const pts: { wall: number; end: 0 | 1; at: P2 }[] = [];
  for (const s of segs) { pts.push({ wall: s.index, end: 0, at: s.a }, { wall: s.index, end: 1, at: s.b }); }
  const parent = pts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    if (pts[i].wall !== pts[j].wall && dist(pts[i].at, pts[j].at) <= tol) parent[find(i)] = find(j);
  }
  const roots = new Map<number, number>();
  const nodes: GraphNode[] = [];
  const nodeOf: number[] = pts.map((_, i) => {
    const r = find(i);
    if (!roots.has(r)) { roots.set(r, nodes.length); nodes.push({ id: nodes.length, at: [0, 0], ends: [] }); }
    return roots.get(r)!;
  });
  pts.forEach((p, i) => nodes[nodeOf[i]].ends.push({ wall: refs[p.wall], end: p.end ? 'to' : 'from' }));
  nodes.forEach((nd) => {
    const mine = pts.filter((_, i) => nodeOf[i] === nd.id);
    nd.at = [mine.reduce((s, p) => s + p.at[0], 0) / mine.length, mine.reduce((s, p) => s + p.at[1], 0) / mine.length];
  });

  // ends: what touches each one
  const tJunctions: TJunction[] = [];
  const ends = segs.map((s, i): [EndInfo, EndInfo] => ([0, 1] as const).map((e) => {
    const k = i * 2 + e, at = pts[k].at, node = nodeOf[k];
    const joins = nodes[node].ends.filter((x) => x.wall.index !== i).map((x) => x.wall);
    const joinSet = new Set(joins.map((j) => j.index));
    const hosts: WallRef[] = [];
    if (live(i)) for (const o of segs) {
      if (o.index === i || !live(o.index) || joinSet.has(o.index)) continue;
      const q = nearestOnSeg(o, at);
      if (q.d <= tol && q.u > tol && q.u < runOf(o) - tol) {
        hosts.push(refs[o.index]);
        tJunctions.push({ stem: refs[i], end: e ? 'to' : 'from', host: refs[o.index], at, hostOffset: q.u });
      }
    }
    const distinct = new Set(joins.map((j) => j.index)).size;
    const kind: EndKind = distinct === 0 && hosts.length === 0 ? 'free'
      : distinct === 0 ? 't'
      : distinct === 1 && hosts.length === 0 ? 'corner' : 'junction';
    return { wall: refs[i], end: e ? 'to' : 'from', at, kind, node, joins: [...new Map(joins.map((j) => [j.index, j])).values()], hosts } as EndInfo;
  }) as [EndInfo, EndInfo]);

  // pair checks
  const crossings: Crossing[] = [], duplicates: Duplicate[] = [], overlaps: Overlap[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!live(i) || !live(j)) continue;
    const s = segs[i], o = segs[j];
    const c = cross2(s.dir, o.dir);
    const sameEnds = (p: P2, q: P2) => dist(p, q) <= tol;
    if (s.arc || o.arc) {                              // a curved wall: the same when its middle is too, else where the lines cross
      const mid = (w: WallSeg): P2 => (w.arc ? arcPoint(w.arc, w.arc.length / 2) : [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]);
      if (((sameEnds(s.a, o.a) && sameEnds(s.b, o.b)) || (sameEnds(s.a, o.b) && sameEnds(s.b, o.a))) && sameEnds(mid(s), mid(o))) {
        duplicates.push({ walls: [refs[i], refs[j]], sameThickness: Math.abs(s.thickness - o.thickness) <= 1e-6 });
      } else for (const x of curvedMeets(s, o)) {
        if (![s, o].every((w) => { const u = nearestOnSeg(w, x).u; return u > tol && u < runOf(w) - tol; })) continue;
        crossings.push({ walls: [refs[i], refs[j]], at: x });
      }
      continue;
    }
    if ((sameEnds(s.a, o.a) && sameEnds(s.b, o.b)) || (sameEnds(s.a, o.b) && sameEnds(s.b, o.a))) {
      duplicates.push({ walls: [refs[i], refs[j]], sameThickness: Math.abs(s.thickness - o.thickness) <= 1e-6 });
      continue;
    }
    const lineDist = (p: P2, w: WallSeg) => Math.abs((p[0] - w.a[0]) * w.dir[1] - (p[1] - w.a[1]) * w.dir[0]);
    if (Math.abs(c) < 1e-6 && lineDist(o.a, s) <= tol && lineDist(o.b, s) <= tol) {
      const along = (p: P2) => (p[0] - s.a[0]) * s.dir[0] + (p[1] - s.a[1]) * s.dir[1];
      const [lo, hi] = [Math.max(0, Math.min(along(o.a), along(o.b))), Math.min(s.length, Math.max(along(o.a), along(o.b)))];
      if (hi - lo > tol) {
        overlaps.push({ walls: [refs[i], refs[j]], from: [s.a[0] + s.dir[0] * lo, s.a[1] + s.dir[1] * lo], to: [s.a[0] + s.dir[0] * hi, s.a[1] + s.dir[1] * hi], length: hi - lo });
      }
      continue;
    }
    if (Math.abs(c) < 1e-9) continue;
    const dx = o.a[0] - s.a[0], dy = o.a[1] - s.a[1];
    const t = (dx * o.dir[1] - dy * o.dir[0]) / c, u = (dx * s.dir[1] - dy * s.dir[0]) / c;
    if (t <= tol || t >= s.length - tol || u <= tol || u >= o.length - tol) continue;   // an end is at the other wall: a corner or a T
    const x: P2 = [s.a[0] + s.dir[0] * t, s.a[1] + s.dir[1] * t];
    crossings.push({ walls: [refs[i], refs[j]], at: x });
  }

  // near misses: a free end close to, but not on, another wall
  const nearMisses: NearMiss[] = [];
  for (const [e0, e1] of ends) for (const e of [e0, e1]) {
    if (e.kind !== 'free' || !live(e.wall.index)) continue;
    let best: NearMiss | null = null;
    for (const o of segs) {
      if (o.index === e.wall.index || !live(o.index)) continue;
      const q = nearestOnSeg(o, e.at);
      if (q.d > tol && q.d <= near && (!best || q.d < best.distance)) {
        best = { wall: e.wall, end: e.end, at: e.at, target: refs[o.index], targetAt: q.at, targetKind: q.u <= tol || q.u >= runOf(o) - tol ? 'end' : 'body', distance: q.d };
      }
    }
    if (best) nearMisses.push(best);
  }

  // components
  const comp = Array.from({ length: n }, (_, i) => i);
  const cf = (i: number): number => (comp[i] === i ? i : (comp[i] = cf(comp[i])));
  const link = (a: number, b: number) => { comp[cf(a)] = cf(b); };
  for (const [e0, e1] of ends) for (const e of [e0, e1]) { for (const j of e.joins) link(e.wall.index, j.index); for (const h of e.hosts) link(e.wall.index, h.index); }
  for (const c of crossings) link(c.walls[0].index, c.walls[1].index);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) { const r = cf(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(i); }
  const components = [...groups.values()].sort((p, q) => p[0] - q[0]);

  const adj: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (const [e0, e1] of ends) for (const e of [e0, e1]) {
    for (const j of e.joins) { adj[e.wall.index].add(j.index); adj[j.index].add(e.wall.index); }
    for (const h of e.hosts) { adj[e.wall.index].add(h.index); adj[h.index].add(e.wall.index); }
  }
  for (const c of crossings) { adj[c.walls[0].index].add(c.walls[1].index); adj[c.walls[1].index].add(c.walls[0].index); }

  // diagnostics
  const zeroLength = segs.filter((s) => s.length <= tol).map(refOf);
  const lab = (r: WallRef) => `${r.id} (#${r.index})`;
  const diagnostics: Diagnostic[] = [];
  for (const z of zeroLength) diagnostics.push({ code: 'zero-length', severity: 'error', walls: [z], at: segs[z.index].a, message: `${lab(z)} has no length` });
  for (const d of duplicates) diagnostics.push({ code: 'duplicate', severity: 'error', walls: [...d.walls], at: segs[d.walls[0].index].a,
    message: `${lab(d.walls[0])} and ${lab(d.walls[1])} are the same wall${d.sameThickness ? '' : ' with different thicknesses'}` });
  for (const o of overlaps) diagnostics.push({ code: 'overlap', severity: 'error', walls: [...o.walls], at: o.from,
    message: `${lab(o.walls[0])} and ${lab(o.walls[1])} overlap for ${lenText(o.length, 2)}` });
  for (const c of crossings) diagnostics.push({ code: 'crossing', severity: 'warning', walls: [...c.walls], at: c.at,
    message: `${lab(c.walls[0])} crosses ${lab(c.walls[1])} without a joint` });
  for (const m of nearMisses) diagnostics.push({ code: 'near-miss', severity: 'warning', walls: [m.wall, m.target], at: m.at,
    message: `${lab(m.wall)} ${m.end} end stops ${(m.distance * 100).toFixed(1)} cm short of ${lab(m.target)}` });
  for (const t of tJunctions) diagnostics.push({ code: 't-junction', severity: 'info', walls: [t.stem, t.host], at: t.at,
    message: `${lab(t.stem)} ends on ${lab(t.host)}` });
  const near_ = new Set(nearMisses.map((m) => `${m.wall.index}:${m.end}`));
  for (const [e0, e1] of ends) for (const e of [e0, e1]) {
    if (e.kind === 'free' && live(e.wall.index) && !near_.has(`${e.wall.index}:${e.end}`)) {
      diagnostics.push({ code: 'free-end', severity: 'info', walls: [e.wall], at: e.at, message: `${lab(e.wall)} ${e.end} end is free` });
    }
  }

  return { tolerance: tol, segments: segs, nodes, ends, tJunctions, crossings, duplicates, overlaps, nearMisses, zeroLength, components, diagnostics,
    neighbours: (i) => [...(adj[i] ?? [])].sort((p, q) => p - q) };
}
