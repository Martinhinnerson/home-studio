// Compact spatial queries (D2), pure: free wall spans, room adjacency, valid placements and footprint bounds.
// Metres and degrees. No file or CLI code here; src/cli/spatial-query.ts calls these. Works on walls at any angle:
// everything is done along each wall's own direction, never on x/y axes.
import type { Floor, P2 } from '../core/spec.ts';
import { openingSpan, wallFrame } from './openings.ts';
import { wallId, wallSegment } from './wall-graph.ts';
import { TOL, penetration, rotatedRect, wallDistances, type FloorScene, type Poly } from './clearance.ts';

const r3 = (v: number) => Math.round(v * 1e3) / 1e3;
const EPS = 1e-6;

export interface Containing { contains(p: P2): boolean }

/** An opening, a thing or a door zone's footprint stops a wall face being free. */
export interface Blocker { kind: 'opening' | 'item' | 'wall' | 'door-swing' | 'door-passage'; id: string; from: number; to: number }

export interface FreeSpan { from: number; to: number; width: number; start: P2; end: P2; fits?: number }

export interface WallFaceSpans {
  wall: string;
  index: number;
  side: 'left' | 'right';
  facing?: 'interior' | 'exterior';
  /** the stretch of the face measured, metres from the wall's `from` end (may start slightly below 0: the wall's end cap) */
  range: [number, number];
  spans: FreeSpan[];
  blockers: Blocker[];
}

export interface SpanOptions {
  /** how far from the wall face a thing must stand clear, metres. Default 0.6 (a cabinet). */
  depth?: number;
  /** things and sills at or above this height do not block. Default 0.9. */
  height?: number;
  /** only spans at least this wide, and `fits` counts how many of this width fit. Default 0 (all). */
  width?: number;
  /** keep only the stretches whose face looks into this room (a wall shared by two rooms is split) */
  within?: Containing;
}

/** Clip a polygon to a convex counter-clockwise one (Sutherland-Hodgman); [] when they share nothing. */
export function clipPoly(subject: Poly, clip: Poly): Poly {
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const p = clip[i], q = clip[(i + 1) % clip.length];
    const side = (v: P2) => (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
    const next: P2[] = [];
    out.forEach((v, k) => {
      const w = out[(k + 1) % out.length], sv = side(v), sw = side(w);
      if (sv >= 0) next.push(v);
      if ((sv >= 0) !== (sw >= 0)) { const t = sv / (sv - sw); next.push([v[0] + (w[0] - v[0]) * t, v[1] + (w[1] - v[1]) * t]); }
    });
    out = next;
  }
  return out;
}

const polyArea = (p: Poly) => { let s = 0; p.forEach((v, k) => { const w = p[(k + 1) % p.length]; s += v[0] * w[1] - w[0] * v[1]; }); return Math.abs(s) / 2; };

/** Axis-aligned bounds of a footprint: its min and max corner and the extent on each axis. */
export function footprintBounds(poly: Poly): { min: P2; max: P2; size: P2 } {
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
  const min: P2 = [Math.min(...xs), Math.min(...ys)], max: P2 = [Math.max(...xs), Math.max(...ys)];
  return { min: [r3(min[0]), r3(min[1])], max: [r3(max[0]), r3(max[1])], size: [r3(max[0] - min[0]), r3(max[1] - min[1])] };
}

/** The walking strip in front of each open passage (an opening with no door leaf), 0.5 m deep on both sides of the wall. */
export function openPassages(floor: Floor, depth = 0.5): { id: string; poly: Poly }[] {
  const out: { id: string; poly: Poly }[] = [];
  floor.walls.forEach((w, i) => {
    const f = wallFrame(w, i), s = f.seg, n: P2 = [-s.dir[1], s.dir[0]], reach = s.thickness / 2 + depth;
    for (const o of w.ops) {
      if (o.kind !== 'open' || (o.sill ?? 0) > 0) continue;
      const sp = openingSpan(f, o), at = (u: number, k: number): P2 => [s.a[0] + s.dir[0] * u + n[0] * k * reach, s.a[1] + s.dir[1] * u + n[1] * k * reach];
      out.push({ id: `${wallId(w)}:open@${r3(sp.from)}`, poly: [at(sp.from, -1), at(sp.to, -1), at(sp.to, 1), at(sp.from, 1)] });
    }
  });
  return out;
}

// ---- free wall spans ------------------------------------------------------------------------------------------

/** Free stretches along both faces of one wall, `scene` supplying the items, the other walls and the door zones. */
export function freeWallSpans(floor: Floor, scene: FloorScene, wallIndex: number, opts: SpanOptions = {}): WallFaceSpans[] {
  const w = floor.walls[wallIndex];
  if (!w) return [];
  const depth = opts.depth ?? 0.6, height = opts.height ?? 0.9, want = opts.width ?? 0;
  const f = wallFrame(w, wallIndex), s = f.seg, t = s.thickness;
  const n: P2 = [-s.dir[1], s.dir[0]];
  const lo = -s.ext[0], hi = s.length + s.ext[1];
  const piece = scene.pieces.find(p => p.wall.index === wallIndex);
  const own = new Set(scene.pieces.filter(p => p.wall.index === wallIndex));
  const out: WallFaceSpans[] = [];
  for (const side of ['left', 'right'] as const) {
    const k = side === 'left' ? 1 : -1;
    const at = (u: number, off: number): P2 => [s.a[0] + s.dir[0] * u + n[0] * k * off, s.a[1] + s.dir[1] * u + n[1] * k * off];
    // the strip from this face out to `depth`
    const strip: Poly = [at(lo, t / 2), at(hi, t / 2), at(hi, t / 2 + depth), at(lo, t / 2 + depth)];
    if (k < 0) strip.reverse();
    const blockers: Blocker[] = [];
    const onStrip = (poly: Poly): [number, number] | null => {
      const c = clipPoly(poly, strip);
      if (c.length < 3 || polyArea(c) < EPS) return null;
      const us = c.map(v => (v[0] - s.a[0]) * s.dir[0] + (v[1] - s.a[1]) * s.dir[1]);
      return [Math.min(...us), Math.max(...us)];
    };
    for (const o of w.ops) {
      const blocks = o.kind === 'window' ? (o.sill ?? 0.9) < height : true;
      if (!blocks) continue;
      const sp = openingSpan(f, o);
      blockers.push({ kind: 'opening', id: `${o.kind}@${r3(sp.from)}`, from: sp.from, to: sp.to });
    }
    for (const b of scene.bodies) {
      if (b.covering || b.z0 >= height) continue;
      const r = onStrip(b.shape);
      if (r) blockers.push({ kind: 'item', id: b.id, from: r[0], to: r[1] });
    }
    for (const p of scene.pieces) {
      if (own.has(p)) continue;
      const r = onStrip(p.body);
      if (r) blockers.push({ kind: 'wall', id: p.wall.id, from: r[0], to: r[1] });
    }
    for (const z of scene.doors) {
      if (z.height <= 0) continue;
      for (const zone of ['swing', 'passage'] as const) {
        const r = onStrip(z[zone]);
        if (r) blockers.push({ kind: zone === 'swing' ? 'door-swing' : 'door-passage', id: z.id, from: r[0], to: r[1] });
      }
    }
    for (const z of openPassages(floor)) {
      const r = onStrip(z.poly);
      if (r) blockers.push({ kind: 'door-passage', id: z.id, from: r[0], to: r[1] });
    }
    // the door's own opening is in a wall piece gap; its passage zone sits on the strip too, which is intended.
    const merged = blockers.map(b => [Math.max(lo, b.from), Math.min(hi, b.to)] as [number, number]).filter(b => b[1] - b[0] > EPS).sort((p, q) => p[0] - q[0]);
    const spans: FreeSpan[] = [];
    let cur = lo;
    const push = (a: number, b: number) => {
      if (b - a < EPS || b - a < want - EPS) return;
      spans.push({ from: r3(a), to: r3(b), width: r3(b - a), start: at(a, t / 2).map(r3) as P2, end: at(b, t / 2).map(r3) as P2, ...(want > 0 ? { fits: Math.floor((b - a + EPS) / want) } : {}) });
    };
    // a free stretch, cut to the part that looks into `within`
    const emit = (a: number, b: number) => {
      const room = opts.within;
      if (!room || b - a < EPS) return push(a, b);
      const steps = Math.max(1, Math.ceil((b - a) / 0.02)), step = (b - a) / steps;
      let from: number | null = null;
      for (let q = 0; q < steps; q++) {
        const mid = a + (q + 0.5) * step, p = at(mid, t / 2 + 0.05);
        if (room.contains(p)) { if (from === null) from = a + q * step; } else if (from !== null) { push(from, a + q * step); from = null; }
      }
      if (from !== null) push(from, b);
    };
    for (const [a, b] of merged) { if (a > cur) emit(cur, a); cur = Math.max(cur, b); }
    if (cur < hi) emit(cur, hi);
    const face = piece?.faces.find(x => x.side === side);
    out.push({ wall: wallId(w), index: wallIndex, side, facing: face?.facing, range: [r3(lo), r3(hi)], spans,
      blockers: blockers.sort((p, q) => p.from - q.from).map(b => ({ ...b, from: r3(b.from), to: r3(b.to) })) });
  }
  return out;
}

/** Faces whose near side lies inside `room`, probed at a quarter, half and three quarters of the wall. */
export function facesInRoom(floor: Floor, room: Containing): { wall: number; side: 'left' | 'right' }[] {
  const out: { wall: number; side: 'left' | 'right' }[] = [];
  floor.walls.forEach((w, i) => {
    const s = wallSegment(w, i), n: P2 = [-s.dir[1], s.dir[0]];
    for (const side of ['left', 'right'] as const) {
      const k = side === 'left' ? 1 : -1;
      const inside = [0.25, 0.5, 0.75].some(q => room.contains([s.a[0] + s.dir[0] * s.length * q + n[0] * k * (s.thickness / 2 + 0.05), s.a[1] + s.dir[1] * s.length * q + n[1] * k * (s.thickness / 2 + 0.05)]));
      if (inside) out.push({ wall: i, side });
    }
  });
  return out;
}

// ---- room adjacency -------------------------------------------------------------------------------------------

export interface Adjacency {
  a: string;
  b: string;
  /** length of wall with `a` on one side and `b` on the other, metres (door openings included) */
  shared: number;
  walls: string[];
  /** doors and open passages in those walls */
  doors: { wall: string; kind: string; offset: number; width: number }[];
}

/** Which rooms touch across a wall, how much wall they share and which doors join them. Sampled every ~5 cm along each wall. */
export function roomAdjacency(floor: Floor, rooms: { key: string; geom: Containing | null }[]): Adjacency[] {
  const live = rooms.filter(r => r.geom);
  const pairs = new Map<string, Adjacency>();
  const get = (a: string, b: string) => {
    const [x, y] = a < b ? [a, b] : [b, a], key = x + '|' + y;
    if (!pairs.has(key)) pairs.set(key, { a: x, b: y, shared: 0, walls: [], doors: [] });
    return pairs.get(key)!;
  };
  const sidesAt = (dir: P2, u: number, a: P2, t: number): [string[], string[]] => {
    const n: P2 = [-dir[1], dir[0]], reach = t / 2 + 0.05;
    const at = (k: number): P2 => [a[0] + dir[0] * u + n[0] * k * reach, a[1] + dir[1] * u + n[1] * k * reach];
    return [live.filter(r => r.geom!.contains(at(1))).map(r => r.key), live.filter(r => r.geom!.contains(at(-1))).map(r => r.key)];
  };
  floor.walls.forEach((w, i) => {
    const s = wallSegment(w, i), f = wallFrame(w, i), id = wallId(w);
    if (s.length < EPS) return;
    const steps = Math.max(1, Math.ceil(s.length / 0.05)), step = s.length / steps;
    for (let q = 0; q < steps; q++) {
      const [l, r] = sidesAt(s.dir, (q + 0.5) * step, s.a, s.thickness);
      for (const x of l) for (const y of r) {
        if (x === y || l.includes(y) && r.includes(x)) continue;
        const p = get(x, y);
        p.shared += step;
        if (!p.walls.includes(id)) p.walls.push(id);
      }
    }
    for (const o of w.ops) {
      if (o.kind === 'window') continue;
      const sp = openingSpan(f, o), [l, r] = sidesAt(s.dir, (sp.from + sp.to) / 2, s.a, s.thickness);
      for (const x of l) for (const y of r) {
        if (x === y) continue;
        const p = get(x, y);
        if (!p.walls.includes(id)) p.walls.push(id);
        p.doors.push({ wall: id, kind: o.kind, offset: r3(sp.from), width: r3(sp.width) });
      }
    }
  });
  return [...pairs.values()].map(p => ({ ...p, shared: r3(p.shared) })).sort((p, q) => (p.a < q.a ? -1 : p.a > q.a ? 1 : p.b < q.b ? -1 : p.b > q.b ? 1 : 0));
}

// ---- valid placements -----------------------------------------------------------------------------------------

export interface PlacementOptions {
  /** footprint width (x at rot 0) and depth, metres */
  size: [number, number];
  /** turns to try, degrees. Default [0, 90]. */
  rots?: number[];
  /** candidate spacing, metres. Default 0.1. */
  grid?: number;
  /** keep this much clear of walls, items and door zones, metres. Default 0. */
  clear?: number;
  /** things that start at or above this height do not block. Default 0.9 (a floor-standing piece). */
  height?: number;
}

/** wallGap: metres from the footprint to the nearest wall face (absent when no wall is near). */
export interface Placement { at: P2; rot: number; wallGap?: number; nearest?: string }

export interface PlacementResult {
  /** every valid candidate */
  count: number;
  /** per turn: how many, and the bounds of the valid centres */
  byRot: { rot: number; count: number; min?: P2; max?: P2 }[];
  /** ranked: tightest against a wall first, then by x, then y */
  placements: Placement[];
  candidates: number;
}

export const MAX_CANDIDATES = 400_000;

/** Where a w x d footprint fits wholly inside `room` clear of walls, items and door zones. */
export function validPlacements(floor: Floor, scene: FloorScene, room: Containing & { bounds: number[] }, opts: PlacementOptions): PlacementResult {
  const [w, d] = opts.size, grid = opts.grid ?? 0.1, clear = opts.clear ?? 0, height = opts.height ?? 0.9;
  // a square looks the same every 90 degrees: try each distinct turn once
  const period = Math.abs(w - d) < 1e-9 ? 90 : 180, seen = new Set<number>();
  const rots = (opts.rots ?? [0, 90]).filter(r => { const k = ((r % period) + period) % period; if (seen.has(k)) return false; seen.add(k); return true; });
  const passages = openPassages(floor);
  const [x0, y0, x1, y1] = room.bounds;
  const nx = Math.floor((x1 - x0) / grid) + 1, ny = Math.floor((y1 - y0) / grid) + 1;
  const candidates = nx * ny * rots.length;
  if (candidates > MAX_CANDIDATES) throw new RangeError(`${candidates} candidates: use a coarser --grid`);
  const bodies = scene.bodies.filter(b => !b.covering && b.z0 < height);
  const edgeProbes = (poly: Poly): P2[] => {
    const pts: P2[] = [];
    poly.forEach((v, i) => {
      const u = poly[(i + 1) % poly.length], len = Math.hypot(u[0] - v[0], u[1] - v[1]), m = Math.max(1, Math.ceil(len / 0.1));
      for (let j = 0; j < m; j++) pts.push([v[0] + (u[0] - v[0]) * j / m, v[1] + (u[1] - v[1]) * j / m]);
    });
    return pts;
  };
  const found: Placement[] = [];
  const byRot = rots.map(rot => ({ rot, count: 0, min: undefined as P2 | undefined, max: undefined as P2 | undefined }));
  const reach = Math.hypot(w, d) / 2 + clear;
  rots.forEach((rot, ri) => {
    for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
      const at: P2 = [x0 + ix * grid, y0 + iy * grid];
      const fp = rotatedRect(at, w, d, rot);
      const test = clear > 0 ? rotatedRect(at, w + 2 * clear, d + 2 * clear, rot) : fp;
      if (!room.contains(at) || !edgeProbes(fp).every(p => room.contains(p))) continue;
      let ok = true;
      for (const p of scene.pieces) { const e = penetration(test, p.body); if (e != null && e > TOL) { ok = false; break; } }
      if (ok) for (const b of bodies) { const e = penetration(test, b.shape); if (e != null && e > TOL) { ok = false; break; } }
      if (ok) for (const z of scene.doors) {
        if ((penetration(test, z.swing) ?? 0) > TOL || (penetration(test, z.passage) ?? 0) > TOL) { ok = false; break; }
      }
      if (ok) for (const z of passages) if ((penetration(test, z.poly) ?? 0) > TOL) { ok = false; break; }
      if (!ok) continue;
      const wd = wallDistances(fp, scene.pieces, reach + 1);
      found.push({ at: [r3(at[0]), r3(at[1])], rot, wallGap: wd.length ? r3(wd[0].distance) : undefined, nearest: wd[0]?.wall.id });
      const r = byRot[ri];
      r.count++;
      r.min = r.min ? [Math.min(r.min[0], at[0]), Math.min(r.min[1], at[1])] : [at[0], at[1]];
      r.max = r.max ? [Math.max(r.max[0], at[0]), Math.max(r.max[1], at[1])] : [at[0], at[1]];
    }
  });
  found.sort((p, q) => (p.wallGap ?? 1e9) - (q.wallGap ?? 1e9) || p.at[0] - q.at[0] || p.at[1] - q.at[1] || p.rot - q.rot);
  return {
    count: found.length, candidates,
    byRot: byRot.map(r => ({ rot: r.rot, count: r.count, min: r.min?.map(r3) as P2 | undefined, max: r.max?.map(r3) as P2 | undefined })),
    placements: found,
  };
}
