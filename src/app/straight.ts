// Shift: straight lines (#849). One rule for every tool that draws point by point or drags a point: the edge beside it
// runs along the plan's x or y, at 45 degrees, or in line with or square to the edge before it, whichever the pointer
// is nearest. Pure (house metres): test/straight.test.ts. The tools use it through Tool.lock() and Tool.straight()
// (tool-base.ts). Moving a whole thing keeps to x or y (onAxis there), as before.
import { dist, r3, type P } from './snap.ts';

/** `square`: along x, y or an edge there is; else a 45 degree step. */
interface Way { u: P; how: 'axis' | 'diagonal' | 'edge' }

const R = Math.SQRT1_2;
const BASE: Way[] = [{ u: [1, 0], how: 'axis' }, { u: [0, 1], how: 'axis' }, { u: [R, R], how: 'diagonal' }, { u: [R, -R], how: 'diagonal' }];
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
/** Two ways closer than this (about 0.1 degree) are one: x and y win over an edge that is all but level. */
const SAME = 2e-3;

/** The ways a straight edge may leave `a`; `before`: the point at the other end of the edge that is there already. */
function ways(a: P, before?: P | null): Way[] {
  const out = [...BASE], L = before ? dist(before, a) : 0;
  if (!before || L < 1e-6) return out;
  const u: P = [(a[0] - before[0]) / L, (a[1] - before[1]) / L];
  for (const w of [u, [-u[1], u[0]] as P]) if (!out.some((o) => Math.abs(cross(o.u, w)) < SAME)) out.push({ u: w, how: 'edge' });
  return out;
}

/** `p` on the straight way out of `a` it is nearest to. Along x or y it keeps its own coordinate (so it stays level with
 *  what it was snapped to); on the others it goes in steps of the grid (`step`, 0: free). */
export function straightFrom(a: P, p: P, before?: P | null, step = 0): P {
  const v = sub(p, a);
  if (Math.hypot(v[0], v[1]) < 1e-9) return [a[0], a[1]];
  let best = BASE[0]!, off = Infinity;
  for (const w of ways(a, before)) { const d = Math.abs(cross(w.u, v)); if (d < off - 1e-9) { off = d; best = w; } }
  if (off < 1e-3 && best.how !== 'axis') return [r3(p[0]), r3(p[1])];       // it is there already
  if (best.how === 'axis') return best.u[0] ? [r3(p[0]), a[1]] : [a[0], r3(p[1])];
  const snap = (s: number) => (step > 0 ? Math.round(s / step) * step : s), s = dot(best.u, v);
  if (best.how === 'edge') { const t = snap(s); return [r3(a[0] + best.u[0] * t), r3(a[1] + best.u[1] * t)]; }
  const dx = snap(s * R);                                                   // on the grid in x and y both
  return [r3(a[0] + dx), r3(a[1] + Math.sign(best.u[1]) * dx)];
}

export interface Neighbours {
  /** the points on each side of the dragged one (null: it is an end) */
  a: P | null;
  b: P | null;
  /** the points beyond those */
  beyondA?: P | null;
  beyondB?: P | null;
}

/** A corner between two neighbours, straight to one of them or, when it is within `reach` (metres) of where both can be,
 *  to both: a square corner first, then on the line between the two, then 45 degree steps. `held`: the neighbours whose
 *  edge is straight now. `squareOnly`: of the places where both hold only the square corners (while drawing). */
export function straightCorner(p: P, n: Neighbours, reach: number, step = 0, squareOnly = false): { p: P; held: P[] } {
  const { a, b } = n;
  if (!a || !b) {
    const from = a ?? b;
    return from ? { p: straightFrom(from, p, a ? n.beyondA : n.beyondB, step), held: [from] } : { p, held: [] };
  }
  let square: P | null = null, sd = reach, other: P | null = null, od = reach / 2;
  const alongB = ways(b, n.beyondB);
  for (const wa of ways(a, n.beyondA)) for (const wb of alongB) {
    const c = cross(wa.u, wb.u);
    if (Math.abs(c) < 0.02) continue;
    const s = cross(sub(b, a), wb.u) / c, x: P = [a[0] + wa.u[0] * s, a[1] + wa.u[1] * s];
    if (dist(x, a) < 0.02 || dist(x, b) < 0.02) continue;
    const d = dist(p, x);
    if (Math.abs(dot(wa.u, wb.u)) < SAME) { if (d < sd) { sd = d; square = x; } }
    else if (!squareOnly && d < od) { od = d; other = x; }
  }
  const both = (x: P) => ({ p: [r3(x[0]), r3(x[1])] as P, held: [a, b] });
  if (square) return both(square);
  const L = dist(a, b);
  if (!squareOnly && L > 1e-6) {
    const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], s = dot(u, sub(p, a));
    const foot: P = [a[0] + u[0] * s, a[1] + u[1] * s];
    if (s > 0.02 && s < L - 0.02 && dist(foot, p) < od) { od = dist(foot, p); other = foot; }
  }
  if (other) return both(other);
  const pa = straightFrom(a, p, n.beyondA, step);
  if (squareOnly) return { p: pa, held: [a] };
  const pb = straightFrom(b, p, n.beyondB, step);
  return dist(pa, p) <= dist(pb, p) + 1e-9 ? { p: pa, held: [a] } : { p: pb, held: [b] };
}

/** The neighbours of point `i` of an outline (`closed`) or a line. */
export function neighboursOf(pts: readonly P[], i: number, closed: boolean): Neighbours {
  const n = pts.length;
  const at = (k: number): P | null => (closed ? pts[((k % n) + n) % n]! : pts[k] ?? null);
  return { a: at(i - 1), b: at(i + 1), beyondA: at(i - 2), beyondB: at(i + 2) };
}
