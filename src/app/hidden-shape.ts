// The geometry of runs as the editor changes them (#268): which wall holds a run drawn on the plan, the points of a run
// on a wall's face, and snapping there. Pure.
import type { HiddenRun, WallHit } from '../core/hidden.ts';
import type { P2 } from './hidden-draw.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

export interface PlanWall { src: string; origin: P2; u: P2; length: number; thickness: number }
/** The wall every point lies in: where along it, and the face the points are nearer (none on the centre line). */
export function wallWithAll(points: readonly P2[], walls: readonly PlanWall[]): { wall: string; along: number | P2; side?: 'left' | 'right' } | null {
  let best: { wall: string; along: number | P2; side?: 'left' | 'right'; off: number } | null = null;
  for (const w of walls) {
    const at = points.map((p) => { const dx = p[0] - w.origin[0], dy = p[1] - w.origin[1]; return { s: dx * w.u[0] + dy * w.u[1], t: dy * w.u[0] - dx * w.u[1] }; });
    if (!at.every(({ s, t }) => s >= -0.02 && s <= w.length + 0.02 && Math.abs(t) <= w.thickness / 2 + 0.02)) continue;
    const off = at.reduce((n, a) => n + Math.abs(a.t), 0) / at.length;
    if (best && off >= best.off) continue;
    const a0 = r3(Math.max(0, Math.min(...at.map((a) => a.s)))), a1 = r3(Math.min(w.length, Math.max(...at.map((a) => a.s))));
    const side = at.every((a) => a.t > 0.005) ? 'left' : at.every((a) => a.t < -0.005) ? 'right' : undefined;
    best = { wall: w.src, along: a0 === a1 ? a0 : [a0, a1], ...(side ? { side } : {}), off };
  }
  if (!best) return null;
  const { off: _, ...found } = best;
  return found;
}

/** How a face of a wall maps along the wall to x as seen: x = start + dir * along. */
export interface FaceMap { start: number; dir: 1 | -1 }
export const toX = (m: FaceMap, along: number) => m.start + m.dir * along;
export const toAlong = (m: FaceMap, x: number) => (x - m.start) * m.dir;

/** A run as drawn on a face: its points [x, height] when they can be edited here, else its outline. */
export interface FaceRun { run: HiddenRun; lines: P2[][]; points: P2[] | null }

export function faceRun(hit: WallHit, m: FaceMap): FaceRun {
  const run = hit.run;
  if (hit.line) {
    const pts = hit.line.map(([a, h]): P2 => [toX(m, a), h]);
    return { run, lines: [pts], points: pts };
  }
  // a run that only crosses the wall is a few samples wide: draw it as where it passes
  const a0 = hit.a1 - hit.a0 < 0.03 && !run.in_wall ? (hit.a0 + hit.a1) / 2 : hit.a0;
  const a1 = hit.a1 - hit.a0 < 0.03 && !run.in_wall ? a0 : hit.a1;
  const x0 = toX(m, a0), x1 = toX(m, a1), { z0, z1 } = hit;
  if (x0 === x1 && z0 === z1) return { run, lines: [[[x0, z0]]], points: null };
  if (x0 === x1 || z0 === z1) {
    const line: P2[] = [[x0, z0], [x1, z1]];
    return { run, lines: [line], points: run.in_wall ? line : null };
  }
  return { run, lines: [[[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0], [x1, z1]]], points: null };
}

/** The points of a face back as the file has them: [along, height]. */
export const fromFace = (points: readonly P2[], m: FaceMap): P2[] => points.map(([x, z]) => [r3(toAlong(m, x)), r3(z)]);

/** Snap a point on a face: onto a mark when one is near, else each of x and height onto a mark's or the previous
 *  point's (a wire runs straight up or along), within `reach` metres. */
export function faceSnap(p: P2, marks: readonly P2[], previous: P2 | null, reach: number): P2 {
  let best: P2 | null = null, near = reach;
  for (const m of marks) {
    const d = Math.hypot(m[0] - p[0], m[1] - p[1]);
    if (d <= near) { best = m; near = d; }
  }
  if (best) return [r3(best[0]), r3(best[1])];
  return ([0, 1] as const).map((i) => {
    if (previous && Math.abs(previous[i] - p[i]) <= reach) return r3(previous[i]);
    const hit = marks.map((m) => m[i]).filter((v) => Math.abs(v - p[i]) <= reach).sort((a, b) => Math.abs(a - p[i]) - Math.abs(b - p[i]))[0];
    return r3(hit ?? p[i]);
  }) as P2;
}
