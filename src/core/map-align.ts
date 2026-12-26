// "Line up with the map" (#763), its maths only: the plot moved and turned over a map, what it catches on, and a drawn
// road laid on the map's street. No DOM, no network, no file: test/map-align.test.ts.
//
// - The plot is in model metres; the map in metres east and north of where the plot's middle (the pivot) was when the
//   lining up began (`frameAt`, map-buildings.ts). A pose says where the pivot is on the map and the compass bearing of
//   +y (site.geo's `north_deg`). The start is { north, at: [0, 0] }, so `at` is also how far the plot has moved.
// - Everything is a rigid move: nothing on the plot changes size or place.
import type { P2 } from './spec.ts';
import { bearing, latLonToModel, modelToLatLon, type SiteGeo } from './geo.ts';
import { frameAt, fromFrame, toFrame } from './map-buildings.ts';
import { inOutline, middle, placed, type Pose } from './map-fit.ts';

export type { Pose } from './map-fit.ts';
const RAD = Math.PI / 180;
/** An angle between two lines (which have no direction), -90 to 90 degrees. */
const between = (d: number): number => { const r = ((d % 180) + 180) % 180; return r > 90 ? r - 180 : r; };
/** How far a bearing has turned, clockwise, -180 to 180. */
export const turnedBy = (from: number, to: number): number => { const d = bearing(to - from); return d > 180 ? d - 360 : d; };

export interface Start { frame: SiteGeo; pose: Pose; pivot: P2 }
/** The frame of the map and the pose the plot has now. */
export function startAt(geo: SiteGeo, pivot: P2): Start {
  const [lat, lon] = modelToLatLon(geo, pivot);
  return { frame: frameAt(lat, lon), pose: { north: bearing(geo.north), at: [0, 0] }, pivot };
}
/** The site.geo of a pose, with the same anchor as before: 7 decimals of a degree (a centimetre), 0.01 degrees. */
export function geoAt(s: Start, pose: Pose, anchor: P2): SiteGeo {
  const [lat, lon] = fromFrame(s.frame, placed(anchor, pose, s.pivot)), r7 = (v: number) => Math.round(v * 1e7) / 1e7;
  return { lat: r7(lat), lon: r7(lon), north: Math.round(bearing(pose.north) * 100) / 100 % 360, anchor };
}
/** The pose a position gives, such as the survey's. */
export function poseOfGeo(s: Start, geo: SiteGeo): Pose {
  const [lat, lon] = modelToLatLon(geo, s.pivot);
  return { north: bearing(geo.north), at: toFrame(s.frame, lat, lon) };
}
/** What a site.set `geo` says for a pose, or null when nothing moved. The bearing is left out when it is the same, so
 *  a file that gives none keeps none. */
export function geoChange(s: Start, pose: Pose, was: SiteGeo): { lat: number; lon: number; north_deg?: number } | null {
  const turned = Math.abs(turnedBy(s.pose.north, pose.north)) >= 0.005, moved = Math.hypot(pose.at[0] - s.pose.at[0], pose.at[1] - s.pose.at[1]) >= 0.005;
  if (!turned && !moved) return null;
  const g = geoAt(s, pose, was.anchor);
  return { lat: g.lat, lon: g.lon, ...(turned && { north_deg: g.north }) };
}

/** What was drawn for position `from`, in model metres, as it lies on the plan for position `to`: turned by `turn`
 *  degrees counter-clockwise about the origin and then moved by `by`. The map slides so while the plot stands still. */
export function slide(from: SiteGeo, to: SiteGeo): { turn: number; by: P2 } {
  const at = (p: P2) => latLonToModel(to, ...modelToLatLon(from, p));
  const by = at([0, 0]), x = at([100, 0]);
  return { turn: Math.atan2(x[1] - by[1], x[0] - by[0]) / RAD, by };
}

/** A map point in model metres, and the direction of true north on the plan (a unit vector). */
export function onPlan(p: P2, pose: Pose, pivot: P2): P2 {
  const c = Math.cos(pose.north * RAD), s = Math.sin(pose.north * RAD), e = p[0] - pose.at[0], n = p[1] - pose.at[1];
  return [e * c - n * s + pivot[0], e * s + n * c + pivot[1]];
}
export const northOnPlan = (north: number): P2 => [-Math.sin(north * RAD), Math.cos(north * RAD)];

// ---- catching on a street or a neighbour ---------------------------------------------------------------------------

/** A straight piece of the plot (model metres), or of the map (metres east and north). */
export interface Line { kind: 'road' | 'plot'; a: P2; b: P2 }
export interface Target { kind: 'street' | 'building'; a: P2; b: P2 }
export interface Snap { pose: Pose; line: Line; target: Target; /** in line with it, not only parallel */ inLine: boolean }

const pieces = (line: readonly P2[], closed: boolean, least: number): [P2, P2][] =>
  line.flatMap((a, i): [P2, P2][] => { const b = line[(i + 1) % line.length]!; return (closed || i + 1 < line.length) && Math.hypot(b[0] - a[0], b[1] - a[1]) >= least ? [[a, b]] : []; });
/** What of the plot can catch: its drawn roads and its edges. */
export const plotLines = (roads: readonly (readonly P2[])[], ring: readonly P2[]): Line[] => [
  ...roads.flatMap((r) => pieces(r, false, 2).map(([a, b]) => ({ kind: 'road' as const, a, b }))),
  ...pieces(ring, true, 3).map(([a, b]) => ({ kind: 'plot' as const, a, b }))];
/** What of the map it can catch on. A building that stands on the plot is most likely the house itself, and an outline
 *  on a map is often its roof: such ones are left out. */
export const mapTargets = (streets: readonly (readonly P2[])[], buildings: readonly (readonly P2[])[], plot: readonly P2[]): Target[] => [
  ...streets.flatMap((r) => pieces(r, false, 2).map(([a, b]) => ({ kind: 'street' as const, a, b }))),
  ...buildings.filter((r) => !inOutline(middle(r), plot)).flatMap((r) => pieces(r, true, 3).map(([a, b]) => ({ kind: 'building' as const, a, b })))];

const angle = (a: P2, b: P2): number => Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD;
/** Where p is along the line a-b (metres from a) and how far to its left. */
const along = (p: P2, a: P2, b: P2): P2 => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]), x = (b[0] - a[0]) / l, y = (b[1] - a[1]) / l, dx = p[0] - a[0], dy = p[1] - a[1];
  return [dx * x + dy * y, -dx * y + dy * x];
};

/** How near counts: degrees from parallel, and metres to the side. */
export interface Reach { deg: number; m: number }
/** The plot at `raw` caught on the nearest fitting line of the map, or null.
 *  - Moving: a drawn road goes onto a street (turned parallel too); a plot edge goes in line with a neighbour's wall
 *    it is parallel to already.
 *  - Turning: a road or an edge turns parallel to a street or a neighbour's wall near it. */
export function snapPose(raw: Pose, pivot: P2, lines: readonly Line[], targets: readonly Target[], reach: Reach, how: 'move' | 'turn'): Snap | null {
  let best: Snap | null = null, least = Infinity;
  for (const line of lines) {
    const a = placed(line.a, raw, pivot), b = placed(line.b, raw, pivot), dir = angle(a, b);
    for (const target of targets) {
      const road = line.kind === 'road';
      if (road !== (target.kind === 'street') && (road || how === 'move')) continue;      // a road only on a street; an edge is beside a street, not on it
      const off = between(angle(target.a, target.b) - dir);
      if (Math.abs(off) > (how === 'move' && !road ? 0.5 : reach.deg)) continue;
      const pose: Pose = { north: bearing(raw.north - off), at: raw.at };
      const p = along(placed(line.a, pose, pivot), target.a, target.b), q = along(placed(line.b, pose, pivot), target.a, target.b);
      const length = Math.hypot(target.b[0] - target.a[0], target.b[1] - target.a[1]);
      const shared = Math.min(length, Math.max(p[0], q[0])) - Math.max(0, Math.min(p[0], q[0]));      // metres side by side; less than 0: that far past its end
      const side = (p[1] + q[1]) / 2;
      const near = how === 'move' ? reach.m : road ? 15 : 25, gap = target.kind === 'building' ? 15 : 5;
      if (Math.abs(side) > near || shared < -gap) continue;
      const cost = Math.abs(off) / reach.deg + Math.abs(side) / near + (road ? 0 : target.kind === 'street' ? 0.5 : 1) - Math.min(1, Math.max(0, shared) / 10) / 2;
      if (cost >= least) continue;
      least = cost;
      if (how === 'move') {
        const x = (target.b[0] - target.a[0]) / length, y = (target.b[1] - target.a[1]) / length;
        pose.at = [raw.at[0] + y * side, raw.at[1] - x * side];
      }
      best = { pose, line, target, inLine: how === 'move' };
    }
  }
  return best;
}

// ---- Fit to the road -----------------------------------------------------------------------------------------------

export interface RoadFit {
  pose: Pose;
  /** how far the drawn road is from the street now (metres to the side, at its middle), and how much it turns (degrees, clockwise) */
  off: number; turn: number;
  /** what is left between them after the fit: the root of the mean square, metres */
  rms: number;
  road: P2[]; street: P2[];
}
/** Farther or more askew than this is another street. */
const FAR = 40, ASKEW = 35;

/** Streets that go on in one another, joined: the map cuts a street at every crossing. */
export function joinStreets(streets: readonly (readonly P2[])[]): P2[][] {
  const left = streets.filter((s) => s.length > 1).map((s) => [...s] as P2[]), out: P2[][] = [];
  const same = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05;
  while (left.length) {
    let line = left.shift()!;
    for (let found = true; found;) {
      found = false;
      for (const flip of [false, true]) {                      // at its end, then at its start
        if (flip) line = line.reverse();
        const end = line.at(-1)!, dir = angle(line.at(-2)!, end);
        let pick = -1, bend = ASKEW, turned = false;
        left.forEach((s, i) => {
          for (const back of [false, true]) {
            const [p, q] = back ? [s.at(-1)!, s.at(-2)!] : [s[0]!, s[1]!];
            const d = Math.abs(turnedBy(dir, angle(p, q)));
            if (same(p, end) && d < bend) { pick = i; bend = d; turned = back; }
          }
        });
        if (pick < 0) continue;
        const [next] = left.splice(pick, 1);
        line = line.concat((turned ? next!.reverse() : next!).slice(1));
        found = true;
      }
    }
    out.push(line);
  }
  return out;
}

interface Hit { q: P2; n: P2; d: number }
/** The nearest place on a line of about the same direction, with its normal; not past the line's ends. */
function nearestOn(p: P2, dir: number, line: readonly P2[], askew: number): Hit | null {
  let best: Hit | null = null;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!, b = line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6 || Math.abs(between(angle(a, b) - dir)) > askew) continue;
    const [u] = along(p, a, b);
    if ((u < 0 && i === 0) || (u > l && i + 2 === line.length)) continue;
    const v = Math.max(0, Math.min(l, u)), x = (b[0] - a[0]) / l, y = (b[1] - a[1]) / l, q: P2 = [a[0] + x * v, a[1] + y * v], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (!best || d < best.d) best = { q, n: [-y, x], d };
  }
  return best;
}

/** Solve a symmetric 3 x 3 system. */
function solve3(m: number[][], v: number[]): number[] | null {
  const a = m.map((r, i) => [...r, v[i]!]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let j = i + 1; j < 3; j++) if (Math.abs(a[j]![i]!) > Math.abs(a[p]![i]!)) p = j;
    if (Math.abs(a[p]![i]!) < 1e-12) return null;
    [a[i], a[p]] = [a[p]!, a[i]!];
    for (let j = 0; j < 3; j++) if (j !== i) { const f = a[j]![i]! / a[i]![i]!; for (let k = i; k < 4; k++) a[j]![k]! -= f * a[i]![k]!; }
  }
  return [0, 1, 2].map((i) => a[i]![3]! / a[i]![i]!);
}

function fitOne(start: Pose, pivot: P2, road: readonly P2[], street: readonly P2[]): RoadFit | null {
  const samples: { p: P2; dir: number }[] = [];
  for (const [a, b] of pieces(road, false, 0.01)) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(l));
    for (let i = 0; i < n; i++) samples.push({ p: [a[0] + (b[0] - a[0]) * (i + 0.5) / n, a[1] + (b[1] - a[1]) * (i + 0.5) / n], dir: angle(a, b) });
  }
  if (samples.length < 4) return null;
  const hits = (pose: Pose, askew: number) => samples.flatMap(({ p, dir }) => {
    const at = placed(p, pose, pivot), hit = nearestOn(at, dir - pose.north, street, askew);
    return hit && hit.d <= FAR ? [{ at, hit }] : [];
  });
  const enough = Math.max(4, samples.length * 0.6);
  const first = hits(start, ASKEW);
  if (first.length < enough) return null;
  const side = first.map(({ at, hit }) => (at[0] - hit.q[0]) * hit.n[0] + (at[1] - hit.q[1]) * hit.n[1]);
  const off = Math.abs(side[side.length >> 1]!);
  let pose = start, last = first;
  for (let round = 0; round < 40; round++) {
    // each sample to its street, across it only: the road may slide along. A little weight keeps it from doing so.
    const c = middleOf(last.map((x) => x.at)), m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
    const add = (row: number[], r: number, w: number) => { for (let i = 0; i < 3; i++) { v[i]! += w * row[i]! * r; for (let j = 0; j < 3; j++) m[i]![j]! += w * row[i]! * row[j]!; } };
    for (const { at, hit } of last) {
      const { q, n } = hit;
      add([n[0], n[1], n[1] * (at[0] - c[0]) - n[0] * (at[1] - c[1])], (q[0] - at[0]) * n[0] + (q[1] - at[1]) * n[1], 1);
    }
    add([1, 0, 0], 0, 1e-6 * last.length); add([0, 1, 0], 0, 1e-6 * last.length);
    const s = solve3(m, v);
    if (!s) return null;
    const turn = Math.max(-0.2, Math.min(0.2, s[2]!)), cos = Math.cos(turn), sin = Math.sin(turn);
    const x = pose.at[0] - c[0], y = pose.at[1] - c[1];
    pose = { north: bearing(pose.north - turn / RAD), at: [c[0] + x * cos - y * sin + s[0]!, c[1] + x * sin + y * cos + s[1]!] };
    last = hits(pose, ASKEW);
    if (last.length < enough || Math.hypot(...pose.at.map((k, i) => k - start.at[i]!) as P2) > FAR * 1.5) return null;
    if (Math.abs(turn) < 1e-7 && Math.hypot(s[0]!, s[1]!) < 1e-5) break;
  }
  const turn = turnedBy(start.north, pose.north);
  if (Math.abs(turn) > ASKEW) return null;
  const rms = Math.sqrt(last.reduce((s, { hit }) => s + hit.d * hit.d, 0) / last.length);
  return { pose, off, turn, rms, road: [...road], street: [...street] };
}
const middleOf = (ps: readonly P2[]): P2 => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];

/** The drawn road (model metres) laid on the street of the map (metres east and north) nearest it, or null when none
 *  is near and about parallel. Of several roads or streets, the closest that fits; the longer road when as good. */
export function fitRoad(start: Pose, pivot: P2, roads: readonly (readonly P2[])[], streets: readonly (readonly P2[])[]): RoadFit | null {
  const joined = joinStreets(streets);
  let best: RoadFit | null = null, least = Infinity;
  for (const road of roads) {
    const length = pieces(road, false, 0).reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
    for (const street of joined) {
      const f = fitOne(start, pivot, road, street);
      if (!f || f.rms > 1.5) continue;
      const score = f.off + Math.abs(f.turn) / 5 + f.rms * 4 - Math.min(length, 60) / 10;
      if (score < least) { least = score; best = f; }
    }
  }
  return best;
}
/** Whether it is worth offering: the road is visibly off the street now. */
export const worthFitting = (f: RoadFit | null): f is RoadFit => !!f && (f.off > 0.25 || Math.abs(f.turn) > 0.3);
