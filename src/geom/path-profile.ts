// The vertical profile of a path or driveway (#249, roadmap F4): chainage along its centre line (bends included),
// the height at each point from `profile.stations` (and landings), the slope between points and the stretches steeper
// than `profile.max_slope`. Pure: the ground a station-less stretch falls back to is passed in as a function.
//
// Heights are above site.grade, like the terrain's. Between stations the height is linear in chainage. Outside the
// first and last control the path follows the ground (`source: terrain`), or grade (`flat`) without a ground.
// The terrain solver takes the graded stretch as spot controls (pathSprings): the ground follows the path, with side
// slopes, and across the path's width it is level.
import type { P2, SiteFeature } from '../core/spec.ts';
import { fillet } from './site-shape.ts';

export interface Line { pts: P2[]; cum: number[]; length: number }
export interface Control { s: number; z: number }
export interface ProfileRow { s: number; x: number; y: number; z: number; slope: number | null; source: 'station' | 'landing' | 'terrain' | 'flat' | 'between'; violation: boolean }
export interface Violation { from: number; to: number; slope: number; limit: number }
export interface PathProfileReport { id: string; type: string; length: number; maxSlope: number | null; controls: number; rows: ProfileRow[]; violations: Violation[]; steepest: number | null }

/** The centre line with its corners rounded as built, closed paths round back to the start. */
export function centreLine(f: SiteFeature): Line {
  let pts = fillet(f.points, f.radius, f.closed);
  if (f.closed) pts = [...pts, pts[0]];
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  return { pts, cum, length: cum[cum.length - 1] };
}

/** The point at chainage s (clamped to the line) and the unit direction there. */
export function pointAt(line: Line, s: number): { p: P2; dir: P2 } {
  const { pts, cum } = line;
  const t = Math.min(Math.max(s, 0), line.length);
  let k = 1;
  while (k < pts.length - 1 && cum[k] < t) k++;
  const l = cum[k] - cum[k - 1] || 1, u = (t - cum[k - 1]) / l;
  const dx = pts[k][0] - pts[k - 1][0], dy = pts[k][1] - pts[k - 1][1], n = Math.hypot(dx, dy) || 1;
  return { p: [pts[k - 1][0] + dx * u, pts[k - 1][1] + dy * u], dir: [dx / n, dy / n] };
}

/** Chainage of the line's point nearest to q (a given point of the path maps to where it, or its rounded corner, lies). */
export function chainageOf(line: Line, q: P2): number {
  let best = Infinity, at = 0;
  for (let k = 1; k < line.pts.length; k++) {
    const [ax, ay] = line.pts[k - 1], [bx, by] = line.pts[k], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const u = Math.min(1, Math.max(0, ((q[0] - ax) * dx + (q[1] - ay) * dy) / l2));
    const d = Math.hypot(q[0] - ax - u * dx, q[1] - ay - u * dy);
    if (d < best - 1e-9) { best = d; at = line.cum[k - 1] + u * Math.sqrt(l2); }
  }
  return at;
}

/** The profile's controls (chainage, height) in order: stations, and each landing as a flat pair. Landings with no z take the stations' height there. */
export function controlsOf(f: SiteFeature, line: Line): Control[] {
  const pr = f.profile;
  if (!pr) return [];
  const st: Control[] = pr.stations.map((s) => ({ s: s.point !== undefined ? chainageOf(line, f.points[s.point]) : Math.min(s.at!, line.length), z: s.z })).sort((a, b) => a.s - b.s);
  const all = [...st];
  for (const l of pr.landings) {
    const z = l.z ?? interp(st, l.at);
    if (z === null) continue;
    all.push({ s: Math.min(l.at, line.length), z }, { s: Math.min(l.at + l.length, line.length), z });
  }
  return all.sort((a, b) => a.s - b.s);
}
/** Linear height between controls; null before the first or after the last. */
function interp(c: Control[], s: number): number | null {
  if (!c.length || s < c[0].s - 1e-9 || s > c[c.length - 1].s + 1e-9) return null;
  for (let k = 1; k < c.length; k++) {
    if (s <= c[k].s + 1e-9) { const l = c[k].s - c[k - 1].s; return l < 1e-9 ? c[k].z : c[k - 1].z + (c[k].z - c[k - 1].z) * Math.min(1, Math.max(0, (s - c[k - 1].s) / l)); }
  }
  return c[c.length - 1].z;
}
const isLanding = (f: SiteFeature, s: number) => !!f.profile?.landings.some((l) => s >= l.at - 1e-9 && s <= l.at + l.length + 1e-9);

/** The width at chainage s: linear between `widths` stations, held past the first and last; the feature's width without any. */
export function widthAt(f: SiteFeature, line: Line, s: number): number {
  const ws = f.widths;
  if (!ws?.length) return f.width ?? 0;
  const c = ws.map((w) => ({ s: w.point !== undefined ? chainageOf(line, f.points[w.point]) : Math.min(w.at!, line.length), w: w.width })).sort((a, b) => a.s - b.s);
  if (s <= c[0].s) return c[0].w;
  for (let k = 1; k < c.length; k++) if (s <= c[k].s) return c[k].s - c[k - 1].s < 1e-9 ? c[k].w : c[k - 1].w + ((c[k].w - c[k - 1].w) * (s - c[k - 1].s)) / (c[k].s - c[k - 1].s);
  return c[c.length - 1].w;
}

/** How far a path eases from a graded stretch's end height onto the ground, in the profile report (metres, #380). */
export const RUNOUT = 3;

export type GroundFn = (x: number, y: number) => number;

/** Chainage, height, slope (percent, from the row before) and max-slope violations along the path. `step` is the row spacing (1 m);
 *  stations, landings and the given points always get a row. */
export function pathProfile(f: SiteFeature, ground?: GroundFn, step = 1): PathProfileReport {
  const line = centreLine(f), ctl = controlsOf(f, line), limit = f.profile?.maxSlope ?? null;
  const at = new Set<number>([0, line.length]);
  for (let s = step; s < line.length - 1e-9; s += step) at.add(Math.round(s * 1e6) / 1e6);
  for (const c of ctl) at.add(Math.round(c.s * 1e6) / 1e6);
  for (const q of f.points) at.add(Math.round(chainageOf(line, q) * 1e6) / 1e6);
  const ss = [...at].sort((a, b) => a - b).filter((s, k, a) => k === 0 || s - a[k - 1] > 1e-6);
  const rows: ProfileRow[] = [];
  // past the first or last control the path follows the ground, but eases onto it over the run-out (smoothstep from the
  // end height) so the end is not a step that reads as a violation (#380). The solved terrain already meets the end: no offset then.
  const ro = f.profile?.runout ?? RUNOUT, gnd = (s: number) => { const q = pointAt(line, s).p; return ground ? ground(q[0], q[1]) : 0; };
  const runOut = (s: number): number => {
    if (!ctl.length) return gnd(s);
    const end = s < ctl[0].s ? ctl[0] : ctl[ctl.length - 1], d = Math.abs(s - end.s), off = end.z - gnd(end.s), t = ro > 0 ? Math.min(1, d / ro) : 1;
    return gnd(s) + off * (1 - t * t * (3 - 2 * t));
  };
  for (const s of ss) {
    const { p } = pointAt(line, s), z = interp(ctl, s);
    const onCtl = ctl.some((c) => Math.abs(c.s - s) < 1e-6);
    const row: ProfileRow = { s, x: p[0], y: p[1], z: z ?? runOut(s), slope: null, violation: false,
      source: z === null ? (ground ? 'terrain' : 'flat') : onCtl ? (isLanding(f, s) && !f.profile!.stations.some((t) => t.at !== undefined && Math.abs(Math.min(t.at, line.length) - s) < 1e-6) ? 'landing' : 'station') : 'between' };
    const prev = rows[rows.length - 1];
    if (prev) { row.slope = ((row.z - prev.z) / (s - prev.s)) * 100; row.violation = limit !== null && Math.abs(row.slope) > limit + 1e-9; }
    rows.push(row);
  }
  const violations: Violation[] = [];
  for (let k = 1; k < rows.length; k++) {
    if (!rows[k].violation) continue;
    const last = violations[violations.length - 1];
    if (last && Math.abs(last.to - rows[k - 1].s) < 1e-9 && Math.sign(last.slope) === Math.sign(rows[k].slope!)) { last.to = rows[k].s; last.slope = Math.abs(rows[k].slope!) > Math.abs(last.slope) ? rows[k].slope! : last.slope; }
    else violations.push({ from: rows[k - 1].s, to: rows[k].s, slope: rows[k].slope!, limit: limit! });
  }
  const slopes = rows.map((r) => r.slope).filter((v): v is number => v !== null);
  return { id: f.uid, type: f.type, length: line.length, maxSlope: limit, controls: ctl.length, rows, violations, steepest: slopes.length ? slopes.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)) : null };
}

/** Spot controls for the terrain solver: x, y, h (above grade), flat. Samples along each graded stretch (between its first and last
 *  control) at most `d` apart, on the centre line and at both edges (half the width there out), so the ground is level across the path.
 *  With `natural` (the ground without the paths, above grade) and an explicit `profile.runout`, past each end the controls ease, by smoothstep over
 *  that many metres, from the end height to the natural ground. */
export function pathSprings(features: SiteFeature[] | undefined, d: number, natural?: GroundFn): number[] {
  const out: number[] = [];
  for (const f of features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || !f.profile) continue;
    const line = centreLine(f), ctl = controlsOf(f, line);
    if (!ctl.length) continue;
    const s0 = ctl[0].s, s1 = ctl[ctl.length - 1].s;
    const put = (s: number, z: number | null, blend?: (x: number, y: number) => number) => {
      const { p, dir } = pointAt(line, s), half = widthAt(f, line, s) / 2;
      const pts: P2[] = [p];
      if (half > 0) for (const sg of [-1, 1]) pts.push([p[0] - dir[1] * half * sg, p[1] + dir[0] * half * sg]);
      for (const q of pts) { const h = blend ? blend(q[0], q[1]) : z; if (h !== null) out.push(q[0], q[1], h); }
    };
    const n = Math.max(1, Math.ceil((s1 - s0) / d));
    for (let k = 0; k <= n; k++) { const s = s0 + ((s1 - s0) * k) / n; put(s, interp(ctl, s)); }
    const ro = natural ? f.profile.runout ?? 0 : 0;   // opt-in: the ground's own smoothing already blends (a thin-plate surface); a run-out only helps where hard controls crowd the end
    if (ro > 0 && natural) {
      for (const [end, sg] of [[s0, -1], [s1, 1]] as const) {
        // the natural ground, raised or lowered by the end's offset from it, the offset fading out by smoothstep: no step, and the ground's own fall is kept
        const z = interp(ctl, end)!, e = pointAt(line, end).p, off = z - natural(e[0], e[1]), m = Math.ceil(ro / d);
        for (let k = 1; k <= m; k++) {
          const t = k / m, w = 1 - t * t * (3 - 2 * t), s = end + sg * ro * t;
          if (s < 0 || s > line.length) continue;
          put(s, null, (x, y) => natural(x, y) + off * w);
        }
      }
    }
  }
  return out;
}

/** Whether (x, y) lies on a graded stretch of a path or driveway (between its first and last control), within half its
 *  width plus `margin` of its centre line. The terrain drops the contour samples and spot heights there (#517): the
 *  path's springs grade the ground, and a contour sample a few centimetres from a path edge at another height made the
 *  spline's bilinear springs pull their cell's nodes far past both (a 1 m spike where a rounded drive crossed a verge line). */
export function onGradedPath(features: SiteFeature[] | undefined, margin: number): (x: number, y: number) => boolean {
  const ls: { line: Line; f: SiteFeature; s0: number; s1: number; reach: number; box: [number, number, number, number] }[] = [];
  for (const f of features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || !f.profile) continue;
    const line = centreLine(f), ctl = controlsOf(f, line);
    if (!ctl.length) continue;
    const reach = Math.max(f.width ?? 0, ...(f.widths ?? []).map((w) => w.width)) / 2 + margin;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const [x, y] of line.pts) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
    ls.push({ line, f, s0: ctl[0].s, s1: ctl[ctl.length - 1].s, reach, box: [bx0 - reach, by0 - reach, bx1 + reach, by1 + reach] });
  }
  return (x, y) => ls.some(({ line, f, s0, s1, reach, box }) => {
    if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) return false;
    const s = chainageOf(line, [x, y]);
    if (s < s0 - 1e-9 || s > s1 + 1e-9) return false;
    const p = pointAt(line, s).p, d = Math.hypot(x - p[0], y - p[1]);
    return d <= Math.min(reach, widthAt(f, line, s) / 2 + margin);
  });
}

/** The max-slope violations of every path and driveway, for the health report (#380): the stretch's chainage range and the steepest slope found. */
export function slopeProblems(features: SiteFeature[] | undefined, ground?: GroundFn): { id: string; name: string; type: string; from: number; to: number; slope: number; limit: number }[] {
  const out: ReturnType<typeof slopeProblems> = [];
  for (const f of features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || f.profile?.maxSlope === undefined) continue;
    for (const v of pathProfile(f, ground).violations) out.push({ id: f.uid, name: f.name, type: f.type, from: v.from, to: v.to, slope: v.slope, limit: v.limit });
  }
  return out;
}
