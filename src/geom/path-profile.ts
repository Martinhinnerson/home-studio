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
  for (const s of ss) {
    const { p } = pointAt(line, s), z = interp(ctl, s);
    const onCtl = ctl.some((c) => Math.abs(c.s - s) < 1e-6);
    const row: ProfileRow = { s, x: p[0], y: p[1], z: z ?? (ground ? ground(p[0], p[1]) : 0), slope: null, violation: false,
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
 *  control) at most `d` apart, on the centre line and at both edges (half the width out), so the ground is level across the path. */
export function pathSprings(features: SiteFeature[] | undefined, d: number): number[] {
  const out: number[] = [];
  for (const f of features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || !f.profile) continue;
    const line = centreLine(f), ctl = controlsOf(f, line);
    if (!ctl.length) continue;
    const s0 = ctl[0].s, s1 = ctl[ctl.length - 1].s, half = (f.width ?? 0) / 2;
    const n = Math.max(1, Math.ceil((s1 - s0) / d));
    for (let k = 0; k <= n; k++) {
      const s = s0 + ((s1 - s0) * k) / n, z = interp(ctl, s);
      if (z === null) continue;
      const { p, dir } = pointAt(line, s);
      out.push(p[0], p[1], z);
      if (half > 0) for (const sg of [-1, 1]) out.push(p[0] - dir[1] * half * sg, p[1] + dir[0] * half * sg, z);
    }
  }
  return out;
}
