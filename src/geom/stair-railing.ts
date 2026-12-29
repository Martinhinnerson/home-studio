// A stair's railing line (#764): where the posts and handrail of a stair's side stand, as the stair builder
// (geom/floor.ts) and a railing bound to a stair (site.features, type railing, `stair` and `side`) both use
// it. Left and right are as you walk up. The line runs along each flight's open side over its treads and
// round a landing the way that does not cross where a flight enters or leaves it; each point is a post's place,
// its z the tread's top under it (the rail stands a railing's height above that). `trimRail` takes the stretch
// from..to (fractions of its plan length) of it, so a bound railing's ends can be moved along the flight.
import { stairLayout } from './stair-layout.ts';

type V2 = [number, number];
type V3 = [number, number, number];
type Rect4 = [number, number, number, number];
/** A stair's parts in the order walked: flights (their direction) and landings, each with its treads (rect, top z). */
export interface RunPart { flight: boolean; dir: V2 | null; treads: { rect: Rect4; z: number }[]; wedges?: { rail: { left: V3[]; right: V3[] } } }

/** How high a stair's handrail stands over the treads (its usual height; a bound railing's default). */
export const STAIR_RAIL_HEIGHT = 0.9;
/** How far in from a flight's side edge the posts stand. */
const IN = 0.04;

/** The posts of side `side` of a stair laid out as `layout`: [x, y, tread top] in the floor's coordinates, in the
 *  order walked up. A post on the first and last tread of a flight and on every third between; round a landing at
 *  the corners of its route and at most 1.2 m apart. */
export function railStops(layout: RunPart[], side: 'left' | 'right'): V3[] {
  const pts: V3[] = [];
  const add = (p: V3) => {
    const q = pts[pts.length - 1];
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-4 || Math.abs(q[2] - p[2]) > 1e-4) pts.push(p);
  };
  const flightPts = (f: RunPart): V3[] => {
    const D = f.dir!, n: V2 = side === 'left' ? [-D[1], D[0]] : [D[1], -D[0]];
    return f.treads.map((t) => {
      const [x0, y0, x1, y1] = t.rect;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const half = Math.abs(n[0]) > 0.5 ? (x1 - x0) / 2 : (y1 - y0) / 2;
      return [cx + n[0] * (half - IN), cy + n[1] * (half - IN), t.z] as V3;
    });
  };
  const keep = (p: V3[]) => p.filter((_q, j) => j === 0 || j === p.length - 1 || j % 3 === 0);
  layout.forEach((part, k) => {
    if (part.wedges) { for (const q of part.wedges.rail[side]) add([...q]); return; }     // a turn of wedge steps, a spiral (stair-wedges.ts)
    if (part.flight) {
      for (const q of keep(flightPts(part))) add([q[0], q[1], q[2]]);
      return;
    }
    // a landing: from the end of the flight before to the start of the one after, round its edge
    const before = layout[k - 1], after = layout[k + 1];
    if (!before?.flight || !after?.flight) return;
    const P = pts[pts.length - 1]!;
    const Q = flightPts(after)[0]!;
    const [lx0, ly0, lx1, ly1] = part.treads[0]!.rect;
    const z = part.treads[0]!.z;
    const R = [lx0 + IN, ly0 + IN, lx1 - IN, ly1 - IN];
    const clamp = (p: V2): V2 => [Math.min(Math.max(p[0], R[0]!), R[2]!), Math.min(Math.max(p[1], R[1]!), R[3]!)];
    const route = landingRoute(clamp([P[0], P[1]]), clamp([Q[0], Q[1]]), R, [before, after].map((f) => f.treads.map((t) => t.rect)).flat());
    for (const q of route) add([q[0], q[1], z]);
  });
  return pts;
}

/** The posts of a stair's side (railStops of its layout), for a stair on a floor `floorHeight` high. */
export function stairRailStops(st: Parameters<typeof stairLayout>[0], floorHeight: number, side: 'left' | 'right'): V3[] {
  return railStops(stairLayout(st, floorHeight).parts.map((p) => ({ flight: p.flight, dir: p.dir, treads: p.treads, ...(p.wedges ? { wedges: p.wedges } : {}) })), side);
}

/** Each point's distance along the line in plan. */
export function planAcc(pts: readonly (readonly number[])[]): number[] {
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1]! + Math.hypot(pts[i]![0]! - pts[i - 1]![0]!, pts[i]![1]! - pts[i - 1]![1]!));
  return acc;
}

/** The point s metres along the line (in plan), z interpolated. */
function pointAlong(pts: V3[], acc: number[], s: number): V3 {
  for (let i = 1; i < pts.length; i++) {
    if (s <= acc[i]! + 1e-9 || i === pts.length - 1) {
      const L = acc[i]! - acc[i - 1]!, t = L < 1e-12 ? 0 : Math.max(0, Math.min(1, (s - acc[i - 1]!) / L));
      const a = pts[i - 1]!, b = pts[i]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
  }
  return pts[0]!;
}

/** The stretch of the line from `from` to `to` (fractions of its plan length, 0..1): its ends where they fall,
 *  the points between kept. */
export function trimRail(pts: V3[], from = 0, to = 1): V3[] {
  if (pts.length < 2) return pts;
  const acc = planAcc(pts), L = acc.at(-1)!;
  const a = Math.max(0, Math.min(1, Math.min(from, to))) * L, b = Math.max(0, Math.min(1, Math.max(from, to))) * L;
  const out: V3[] = [pointAlong(pts, acc, a)];
  for (let i = 0; i < pts.length; i++) if (acc[i]! > a + 1e-4 && acc[i]! < b - 1e-4) out.push(pts[i]!);
  out.push(pointAlong(pts, acc, b));
  return out;
}

/** Where on the line (a fraction of its plan length, 0..1) the point nearest p in plan is, and how far p is from it. */
export function fractionOn(pts: readonly (readonly number[])[], p: readonly number[]): { t: number; d: number } {
  const acc = planAcc(pts), L = acc.at(-1)! || 1;
  let best = { t: 0, d: Infinity };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, dx = b[0]! - a[0]!, dy = b[1]! - a[1]!, l2 = dx * dx + dy * dy;
    const u = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / l2));
    const d = Math.hypot(a[0]! + dx * u - p[0]!, a[1]! + dy * u - p[1]!);
    if (d < best.d - 1e-9) best = { t: (acc[i - 1]! + u * Math.sqrt(l2)) / L, d };
  }
  return best;
}

/** The way round a landing's edge (the rectangle R inset by the rail) from P to Q, both on it: the
 *  shorter way that does not cross where a flight leaves or enters the landing (rects: the flights'
 *  treads); posts at the corners and at most 1.2 m apart. */
export function landingRoute(P: V2, Q: V2, R: number[], rects: Rect4[]): V2[] {
  const [x0, y0, x1, y1] = R;
  const corners: V2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const W = x1 - x0, Hh = y1 - y0, per = 2 * (W + Hh);
  // distance along the perimeter, from the first corner
  const at = (p: V2): number => {
    const e = 1e-6;
    if (Math.abs(p[1] - y0) < e) return p[0] - x0;
    if (Math.abs(p[0] - x1) < e) return W + (p[1] - y0);
    if (Math.abs(p[1] - y1) < e) return W + Hh + (x1 - p[0]);
    return 2 * W + Hh + (y1 - p[1]);
  };
  const from = (d: number): V2 => {
    d = ((d % per) + per) % per;
    if (d <= W) return [x0 + d, y0];
    if (d <= W + Hh) return [x1, y0 + d - W];
    if (d <= 2 * W + Hh) return [x1 - (d - W - Hh), y1];
    return [x0, y1 - (d - 2 * W - Hh)];
  };
  const dp = at(P), dq = at(Q);
  const fwd = (((dq - dp) % per) + per) % per;
  const open = (p: V2) => rects.some(([a, b, c, d]) => p[0] > a - 0.045 && p[0] < c + 0.045 && p[1] > b - 0.045 && p[1] < d + 0.045);
  const walk = (len: number, dir: 1 | -1): { pts: V2[]; ok: boolean } => {
    const pts: V2[] = [P];
    let ok = true;
    const n = Math.max(1, Math.ceil(len / 0.05));
    for (let k = 1; k < n; k++) {
      const d = k * (len / n);
      if (d > 0.12 && len - d > 0.12 && open(from(dp + dir * d))) ok = false;
    }
    for (const c of corners) {
      const d = ((((at(c) - dp) * dir) % per) + per) % per;
      if (d > 1e-6 && d < len - 1e-6) pts.push(c);
    }
    pts.sort((a, b) => ((((at(a) - dp) * dir) % per) + per) % per - ((((at(b) - dp) * dir) % per) + per) % per || 0);
    pts[0] = P;
    pts.push(Q);
    return { pts, ok };
  };
  const a = walk(fwd, 1), c = walk(per - fwd, -1);
  const pick = a.ok === c.ok ? (fwd <= per - fwd ? a : c) : a.ok ? a : c;
  // at most 1.2 m between posts
  const out: V2[] = [];
  for (let j = 0; j < pick.pts.length; j++) {
    if (j) {
      const p = pick.pts[j - 1], q = pick.pts[j], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1.2);
      for (let k = 1; k < n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
    }
    out.push(pick.pts[j]);
  }
  return out;
}

