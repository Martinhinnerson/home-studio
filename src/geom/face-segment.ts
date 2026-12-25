// Face segments (#47). Pure: a wall face is cut where other walls meet it, so a face seen from one
// room is the part of it between the neighbouring junctions on that side: T-joins (a stem whose end
// lies on the wall, or on its face, on that side), crossings (both sides), clipped to the wall's
// ends. A full-height opening leaves a gap between adjacent segments.
import type { P2, Wall } from '../core/spec.ts';
import { openingSpan, resolveOpening, wallFrame, type FloorHeights } from './openings.ts';
import { arcFrame } from './arc.ts';
import { analyzeWalls, cross2, nearestOnSeg, refOf, runOf, type WallGraph, type WallRef } from './wall-graph.ts';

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

function cutsOf(g: WallGraph, index: number, side: FaceSide): Cut[] {
  const tol = g.tolerance;
  const s = g.segments[index];
  if (!s || s.length <= tol) return [];
  const N = sideNormal(s.dir, side);
  const out: Cut[] = [];
  const inside = (u: number) => u > tol && u < runOf(s) - tol;
  const dot = (p: P2, q: P2) => p[0] * q[0] + p[1] * q[1];
  if (!s.arc) for (const o of g.segments) {         // (a curved wall is cut at its joints below)
    if (o.arc) continue;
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
    const n = s.arc ? sideNormal(arcFrame(s.arc, t.hostOffset).t, side) : N;
    if (dot([far[0] - t.at[0], far[1] - t.at[1]], n) > tol && inside(t.hostOffset)) out.push({ u: t.hostOffset, by: t.stem });
  }
  for (const c of g.crossings) {
    const k = c.walls.findIndex((r) => r.index === index);
    if (k < 0) continue;
    const u = nearestOnSeg(s, c.at).u;
    if (inside(u)) out.push({ u, by: c.walls[1 - k] });
  }
  out.sort((p, q) => p.u - q.u);
  const uniq: Cut[] = [];
  for (const c of out) if (!uniq.length || c.u - uniq[uniq.length - 1].u > tol) uniq.push({ u: round(c.u), by: c.by });
  return uniq;
}

function gapsOf(wall: Wall, floor: FloorHeights, index: number) {
  const frame = wallFrame(wall, index);
  return wall.ops.flatMap((op) => {
    if (op.shape) return [];
    const { sill, head } = resolveOpening(op, floor);
    if (sill > 1e-6 || head < floor.height - 1e-6) return [];
    const span = openingSpan(frame, op);
    const from = round(Math.max(0, span.from)), to = round(Math.min(frame.length, span.to));
    return to > from ? [{ from, to }] : [];
  });
}

/** Where a face is cut by junctions and full-height openings, in metres from the wall's `from`. */
export function faceCuts(walls: readonly Wall[], index: number, side: FaceSide, floor: FloorHeights, graph: WallGraph = analyzeWalls(walls)): number[] {
  return faceSegments(walls, index, side, floor, graph).flatMap(({ a, b, atStart, atEnd }) => [
    ...(atStart ? [] : [a]), ...(atEnd ? [] : [b]),
  ]).filter((u, i, edges) => i === 0 || u !== edges[i - 1]);
}

/** A face's solid segments, from the wall's `from` to its `to`. */
export function faceSegments(walls: readonly Wall[], index: number, side: FaceSide, floor: FloorHeights, graph: WallGraph = analyzeWalls(walls)): FaceSegment[] {
  const length = round(runOf(graph.segments[index]));
  const cuts = cutsOf(graph, index, side);
  const gaps = gapsOf(walls[index], floor, index);
  const edges: Cut[] = [{ u: 0, by: null }, ...cuts, { u: length, by: null }];
  for (const gap of gaps) edges.push({ u: gap.from, by: null }, { u: gap.to, by: null });
  edges.sort((a, b) => a.u - b.u);
  const out: FaceSegment[] = [];
  for (let k = 1; k < edges.length; k++) {
    const { u: a, by: from } = edges[k - 1], { u: b, by: to } = edges[k];
    if (b <= a || gaps.some((gap) => gap.from <= a && b <= gap.to)) continue;
    const atStart = a === 0, atEnd = b === length;
    out.push({ wall: index, side, a, b, length, whole: atStart && atEnd, atStart, atEnd, by: [from, to] });
  }
  return out;
}

/** The solid segment containing an offset, including a jamb when the point is exactly on its edge. */
export function faceSegmentAt(walls: readonly Wall[], index: number, side: FaceSide, u: number, floor: FloorHeights, graph: WallGraph = analyzeWalls(walls)): FaceSegment | undefined {
  const at = round(Math.max(0, Math.min(runOf(graph.segments[index]), u)));
  const all = faceSegments(walls, index, side, floor, graph);
  return all.find((s) => at >= s.a && at < s.b) ?? all.find((s) => at === s.b);
}

/** `u` for a plan point: metres along the wall from its `from`, clamped to the wall. */
export function alongWall(walls: readonly Wall[], index: number, p: P2, graph: WallGraph = analyzeWalls(walls)): number {
  return nearestOnSeg(graph.segments[index], p).u;
}
