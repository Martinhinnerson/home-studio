// Face segments (#47). Pure: a wall face is cut where other walls meet it, so a face seen from one
// room is the part of it between the neighbouring junctions on that side: T-joins (a stem whose end
// lies on the wall, or on its face, on that side), crossings (both sides), clipped to the wall's
// ends. Opening edges cut both faces, leaving the wall above or below the opening its own segment.
import type { P2, Wall } from '../core/spec.ts';
import { openingSpan, wallFrame } from './openings.ts';
import { analyzeWalls, cross2, nearestOnSeg, refOf, type WallGraph, type WallRef } from './wall-graph.ts';

export type FaceSide = 'n' | 's' | 'e' | 'w' | 'left' | 'right';

export interface FaceSegment {
  wall: number;
  side: FaceSide;
  /** from .. to, metres along the wall from its `from` point (0 .. length) */
  a: number;
  b: number;
  length: number;
  /** no cut on this face: the segment is the whole face */
  whole: boolean;
  atStart: boolean;
  atEnd: boolean;
  /** the intersecting walls that bound it at a and b, if any */
  by: [WallRef | null, WallRef | null];
}

const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

/** The outward unit normal of a face: n/s/e/w by compass, left/right seen from `from` towards `to`. */
export function sideNormal(dir: P2, side: FaceSide): P2 {
  const d = dir;
  switch (side) {
    case 'n': return [0, 1];
    case 's': return [0, -1];
    case 'e': return [1, 0];
    case 'w': return [-1, 0];
    case 'left': return [-d[1], d[0]];
    case 'right': return [d[1], -d[0]];
  }
}

interface Cut { u: number; by: WallRef | null }

function cutsOf(wall: Wall, g: WallGraph, index: number, side: FaceSide): Cut[] {
  const tol = g.tolerance;
  const s = g.segments[index];
  if (!s || s.length <= tol) return [];
  const N = sideNormal(s.dir, side);
  const out: Cut[] = [];
  const inside = (u: number) => u > tol && u < s.length - tol;
  const dot = (p: P2, q: P2) => p[0] * q[0] + p[1] * q[1];
  for (const o of g.segments) {
    if (o.index === index || o.length <= tol) continue;
    if (Math.abs(cross2(s.dir, o.dir)) < 1e-6) continue;           // parallel: never meets the face across it
    for (const [p, q] of [[o.a, o.b], [o.b, o.a]] as [P2, P2][]) {
      const near = nearestOnSeg(s, p);
      if (near.d > s.thickness / 2 + tol || !inside(near.u)) continue;
      // the stem runs away from this wall on this side
      if (dot([q[0] - near.at[0], q[1] - near.at[1]], N) <= s.thickness / 2) continue;
      if (dot([p[0] - near.at[0], p[1] - near.at[1]], N) < -tol) continue;
      // where the stem's centre line meets this wall's centre line
      const c = cross2(s.dir, o.dir), dx = o.a[0] - s.a[0], dy = o.a[1] - s.a[1];
      const u = (dx * o.dir[1] - dy * o.dir[0]) / c;
      if (inside(u)) out.push({ u, by: refOf(o) });
    }
  }
  for (const t of g.tJunctions) {
    if (t.host.index !== index) continue;
    const o = g.segments[t.stem.index], far = t.end === 'from' ? o.b : o.a;
    if (dot([far[0] - t.at[0], far[1] - t.at[1]], N) > tol && inside(t.hostOffset)) out.push({ u: t.hostOffset, by: t.stem });
  }
  for (const c of g.crossings) {
    const k = c.walls.findIndex((r) => r.index === index);
    if (k < 0) continue;
    const u = (c.at[0] - s.a[0]) * s.dir[0] + (c.at[1] - s.a[1]) * s.dir[1];
    if (inside(u)) out.push({ u, by: c.walls[1 - k] });
  }
  if (wall.ops.length) {
    const frame = wallFrame(wall, index);
    for (const opening of wall.ops) {
      const { from, to } = openingSpan(frame, opening);
      for (const u of [from, to]) if (inside(u)) out.push({ u, by: null });
    }
  }
  out.sort((p, q) => p.u - q.u);
  const uniq: Cut[] = [];
  for (const c of out) if (!uniq.length || c.u - uniq[uniq.length - 1].u > tol) uniq.push({ u: round(c.u), by: c.by });
  return uniq;
}

/** Where a face is cut by wall junctions and opening edges, metres from the wall's `from`, sorted. */
export function faceCuts(walls: readonly Wall[], index: number, side: FaceSide, graph: WallGraph = analyzeWalls(walls)): number[] {
  return cutsOf(walls[index], graph, index, side).map((c) => c.u);
}

/** A face's segments, from the wall's `from` to its `to`. */
export function faceSegments(walls: readonly Wall[], index: number, side: FaceSide, graph: WallGraph = analyzeWalls(walls)): FaceSegment[] {
  const s = graph.segments[index];
  const length = round(s.length);
  const cuts = cutsOf(walls[index], graph, index, side);
  const edges: { u: number; by: WallRef | null }[] = [{ u: 0, by: null }, ...cuts, { u: length, by: null }];
  const out: FaceSegment[] = [];
  for (let k = 1; k < edges.length; k++) {
    out.push({ wall: index, side, a: edges[k - 1].u, b: edges[k].u, length, whole: cuts.length === 0,
      atStart: k === 1, atEnd: k === edges.length - 1, by: [edges[k - 1].by, edges[k].by] });
  }
  return out;
}

/** The segment of a face that holds the point `u` metres along the wall from its `from`. */
export function faceSegmentAt(walls: readonly Wall[], index: number, side: FaceSide, u: number, graph: WallGraph = analyzeWalls(walls)): FaceSegment {
  const all = faceSegments(walls, index, side, graph);
  return all.find((s) => u < s.b) ?? all[all.length - 1];
}

/** `u` for a plan point: metres along the wall from its `from`, clamped to the wall. */
export function alongWall(walls: readonly Wall[], index: number, p: P2, graph: WallGraph = analyzeWalls(walls)): number {
  return nearestOnSeg(graph.segments[index], p).u;
}
