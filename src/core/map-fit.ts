// Laying the house on a building outline of a map (#742): outlines in, the best placements and how far off they are
// out. Pure maths, no network and no DOM; the editor's "Place on the map…" and `geo fit` both use it.
//
// - The house's outline is in model metres; a building's outline in metres east and north of a point on the ground.
// - A placement says where the model point `anchor` stands (metres east, north) and the compass bearing of +y, which
//   is site.geo's `north_deg`. The house keeps its size: a least-squares fit turns and moves it, never scales or
//   mirrors it.
// - Fitting: from the directions of both outlines' longest walls (and every 30 degrees, for outlines without any),
//   each point of one outline is drawn towards the nearest line of the other (both ways), until it stands still.
//   Far points count less (so a bay the map lacks does not drag the whole house off the walls that do match).
import type { P2 } from './spec.ts';
import { bearing, modelToEN, type SiteGeo } from './geo.ts';

export interface Pose { north: number; at: P2 }
export interface Placement extends Pose {
  /** how far the outlines are apart, metres: the root of the mean square, and the worst point */
  rms: number; max: number;
  /** how many of the plot's other buildings then stand on outlines of the map */
  others: number;
}
/** `good`: the outlines agree; `similar`: much alike, but not the same size or shape; `other`: another shape. */
export type Verdict = 'good' | 'similar' | 'other';
export interface FitResult {
  /** the directions to step through, the best first */
  directions: Placement[];
  /** how many of them, from the first, fit about equally well */
  tied: number;
  verdict: Verdict;
  /** length and width of the two outlines, along their own walls */
  house: [number, number];
  building: [number, number];
  /** the plot's other buildings chose between equal directions */
  byOthers: boolean;
  /** the direction with the entrance to the street was taken among equal ones */
  byStreet: boolean;
}
export interface FitOptions {
  anchor?: P2;
  /** the plot's other buildings (model metres) and the other outlines of the map (east, north), to break a tie */
  others?: readonly (readonly P2[])[];
  around?: readonly (readonly P2[])[];
  /** the direction the house had: the nearest of equal ones is taken first */
  prefer?: number;
  /** whether the entrance faces the street, placed so: before `prefer` among equal ones */
  faces?: (p: Pose) => boolean;
}

const RAD = Math.PI / 180;
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: P2) => Math.hypot(a[0], a[1]);

/** A ring without a repeated last point or points on top of each other. */
export function cleanRing(ring: readonly P2[]): P2[] {
  const out: P2[] = [];
  for (const p of ring) if (!out.length || len(sub(p, out[out.length - 1]!)) > 0.01) out.push([p[0], p[1]]);
  if (out.length > 1 && len(sub(out[0]!, out[out.length - 1]!)) <= 0.01) out.pop();
  return out;
}

/** The middle of the area a ring encloses (the mean of its corners when it has no area). */
export function middle(ring: readonly P2[]): P2 {
  let a = 0, x = 0, y = 0;
  const o = ring[0] ?? [0, 0];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!, c = (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]);
    a += c; x += (p[0] + q[0] - 2 * o[0]) * c; y += (p[1] + q[1] - 2 * o[1]) * c;
  });
  if (Math.abs(a) > 1e-9) return [o[0] + x / (3 * a), o[1] + y / (3 * a)];
  return [ring.reduce((s, p) => s + p[0], 0) / (ring.length || 1), ring.reduce((s, p) => s + p[1], 0) / (ring.length || 1)];
}

/** Whether a point lies inside a ring. */
export function inOutline(p: P2, ring: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}

/** The direction most of the walls run in, modulo a quarter turn (radians, counter-clockwise from x). */
export function mainDirection(ring: readonly P2[]): number {
  let x = 0, y = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, d = sub(b, a), l = len(d), dir = 4 * Math.atan2(d[1], d[0]);
    x += l * l * Math.cos(dir); y += l * l * Math.sin(dir);      // long walls count for more than a traced corner
  });
  return Math.atan2(y, x) / 4;
}

/** Whether an outline has a clear direction: nearly all of it runs along or square to its main one. */
export function rightAngled(ring: readonly P2[]): boolean {
  const main = mainDirection(ring);
  let along = 0, all = 0;
  ring.forEach((a, i) => {
    const d = sub(ring[(i + 1) % ring.length]!, a), l = len(d), off = Math.abs(((Math.atan2(d[1], d[0]) - main) / RAD % 90 + 135) % 90 - 45);
    all += l;
    if (off <= 10) along += l;
  });
  return along >= 0.85 * all;
}

/** The rectangle round an outline, along its own walls. */
export function boxRound(ring: readonly P2[]): P2[] {
  const t = mainDirection(ring), c = Math.cos(t), s = Math.sin(t);
  const own = ring.map((p) => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c] as P2), xs = own.map((p) => p[0]), ys = own.map((p) => p[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map((p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c]);
}

/** Length and width of an outline along its own walls, the longer first. */
export function sizeOf(ring: readonly P2[]): [number, number] {
  const t = -mainDirection(ring), c = Math.cos(t), s = Math.sin(t);
  const xs = ring.map((p) => p[0] * c - p[1] * s), ys = ring.map((p) => p[0] * s + p[1] * c);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  return w >= h ? [w, h] : [h, w];
}

/** Points along the outline, evenly spread, the corners among them. */
function samples(ring: readonly P2[]): P2[] {
  const round = ring.reduce((s, a, i) => s + len(sub(ring[(i + 1) % ring.length]!, a)), 0);
  const step = Math.max(0.25, round / 160), out: P2[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, n = Math.max(1, Math.ceil(len(sub(b, a)) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  });
  return out;
}

/** The nearest point of the outline, its distance and the direction to measure along (the wall's normal; at a corner,
 *  from the corner to the point). */
function nearest(p: P2, ring: readonly P2[]): { q: P2; d: number; n: P2 } {
  let q: P2 = ring[0]!, d = Infinity, n: P2 = [1, 0];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    const x = a[0] + dx * u, y = a[1] + dy * u, e = Math.hypot(p[0] - x, p[1] - y);
    if (e >= d) continue;
    d = e; q = [x, y];
    const l = Math.sqrt(l2) || 1;
    n = (u <= 0 || u >= 1) && e > 1e-6 ? [(p[0] - x) / e, (p[1] - y) / e] : [-dy / l, dx / l];
  }
  return { q, d, n };
}

/** x with a x = b, for a 3 by 3 system; null when it has no one answer. */
function solve3(a: number[][], b: number[]): number[] | null {
  for (let i = 0; i < 3; i++) {
    let best = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(a[r]![i]!) > Math.abs(a[best]![i]!)) best = r;
    if (Math.abs(a[best]![i]!) < 1e-12) return null;
    [a[i], a[best]] = [a[best]!, a[i]!]; [b[i], b[best]] = [b[best]!, b[i]!];
    for (let r = i + 1; r < 3; r++) {
      const f = a[r]![i]! / a[i]![i]!;
      for (let k = i; k < 3; k++) a[r]![k]! -= f * a[i]![k]!;
      b[r]! -= f * b[i]!;
    }
  }
  const x2 = b[2]! / a[2]![2]!, x1 = (b[1]! - a[1]![2]! * x2) / a[1]![1]!;
  return [(b[0]! - a[0]![1]! * x1 - a[0]![2]! * x2) / a[0]![0]!, x1, x2];
}

/** The house's points turned `theta` counter-clockwise about its middle, that middle put at `c`. */
const moved = (pts: readonly P2[], from: P2, theta: number, c: P2): P2[] => {
  const cos = Math.cos(theta), sin = Math.sin(theta);
  return pts.map((p) => [c[0] + (p[0] - from[0]) * cos - (p[1] - from[1]) * sin, c[1] + (p[0] - from[0]) * sin + (p[1] - from[1]) * cos]);
};

interface Fitted { theta: number; c: P2; rms: number; max: number }

/** `lock`: the direction stays, only the position is sought, from `start`. */
function fitFrom(house: P2[], points: P2[], building: P2[], theirs: P2[], theta: number, lock = false, start?: P2): Fitted {
  const from = middle(house);
  let c = start ?? middle(building);
  for (let pass = 0; pass < 40; pass++) {
    const mine = moved(points, from, theta, c), ring = moved(house, from, theta, c);
    const a = [[1e-6, 0, 0], [0, 1e-6, 0], [0, 0, 1e-6]], b = [0, 0, 0];
    // a point x of the house, held to the line through q with normal n
    const add = (x: P2, q: P2, n: P2) => {
      const r = n[0] * (x[0] - q[0]) + n[1] * (x[1] - q[1]), w = 1 / Math.max(1, Math.abs(r) / 0.5);
      const j = [n[0], n[1], lock ? 0 : n[0] * -(x[1] - c[1]) + n[1] * (x[0] - c[0])];
      for (let i = 0; i < 3; i++) { b[i]! -= w * j[i]! * r; for (let k = 0; k < 3; k++) a[i]![k]! += w * j[i]! * j[k]!; }
    };
    for (const x of mine) { const at = nearest(x, building); add(x, at.q, at.n); }
    for (const q of theirs) { const at = nearest(q, ring); add(at.q, q, at.n); }
    const d = solve3(a, b);
    if (!d) break;
    c = [c[0] + d[0]!, c[1] + d[1]!];
    theta += d[2]!;
    if (Math.hypot(d[0]!, d[1]!) < 1e-4 && Math.abs(d[2]!) < 1e-5) break;
  }
  const mine = moved(points, from, theta, c), ring = moved(house, from, theta, c);
  const all = [...mine.map((x) => nearest(x, building).d), ...theirs.map((q) => nearest(q, ring).d)];
  return { theta, c, rms: Math.sqrt(all.reduce((s, d) => s + d * d, 0) / all.length), max: Math.max(...all) };
}

/** The pose of a fit: site.geo's numbers. */
export function poseOf(f: Pick<Fitted, 'theta' | 'c'> & Partial<Fitted>, house: P2[], anchor: P2): Pose {
  const north = bearing(-f.theta / RAD), from = middle(house);
  const [at] = moved([anchor], from, f.theta, f.c);
  return { north, at: at! };
}

/** A model point where a placement puts it, metres east and north. */
export function placed(p: P2, pose: Pose, anchor: P2 = [0, 0]): P2 {
  const [e, n] = modelToEN({ lat: 0, lon: 0, north: pose.north, anchor } as SiteGeo, p);
  return [e + pose.at[0], n + pose.at[1]];
}

const apart = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

/** The middle of the rectangle round a ring, along the direction `t`. */
function boxMiddle(ring: readonly P2[], t: number): P2 {
  const c = Math.cos(t), s = Math.sin(t), own = ring.map((p) => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c] as P2);
  const xs = own.map((p) => p[0]), ys = own.map((p) => p[1]), x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
  return [x * c - y * s, x * s + y * c];
}

/** How many of the other buildings stand on outlines of the map, placed so. */
function standing(pose: Pose, anchor: P2, others: readonly (readonly P2[])[], around: readonly (readonly P2[])[]): number {
  return others.filter((o) => {
    const ring = cleanRing(o.map((p) => placed(p, pose, anchor)));
    if (ring.length < 3) return false;
    const m = middle(ring), pts = samples(ring);
    return around.some((b) => {
      const r = cleanRing(b);
      if (r.length < 3 || len(sub(middle(r), m)) > 4) return false;
      return Math.sqrt(pts.reduce((s, p) => s + nearest(p, r).d ** 2, 0) / pts.length) < 1.5;
    });
  }).length;
}

/** How alike two outlines are, from their best fit and sizes. */
export function verdictOf(rms: number, max: number, house: [number, number], building: [number, number]): Verdict {
  const off = [0, 1].map((i) => Math.abs(house[i]! - building[i]!));
  if (rms <= 0.45 && max <= 1 && off.every((d) => d <= 0.6)) return 'good';
  if (rms <= 0.6 && max <= 1.4 && off.every((d, i) => d <= Math.max(1.5, house[i]! * 0.15))) return 'similar';
  return 'other';
}

/** The house laid on a building: every direction that makes sense, the best first; null when either has no outline. */
export function fitOutline(house: readonly P2[], building: readonly P2[], o: FitOptions = {}): FitResult | null {
  const h = cleanRing(house), b = cleanRing(building), anchor = o.anchor ?? [0, 0];
  if (h.length < 3 || b.length < 3) return null;
  const points = samples(h), theirs = samples(b);
  const base = mainDirection(b) - mainDirection(h);
  const quarters = [0, 1, 2, 3].map((k) => base + k * 90 * RAD);
  const byRms = (x: Fitted, y: Fitted) => x.rms - y.rms;
  // square to the building: from the middles of the areas, and from the middles of the rectangles round them
  const square = () => quarters.flatMap((t) => {
    const turned = moved(h, middle(h), t, [0, 0]), m = boxMiddle(turned, t + mainDirection(h)), to = boxMiddle(b, mainDirection(b));
    return [fitFrom(h, points, b, theirs, t, true), fitFrom(h, points, b, theirs, t, true, [to[0] - m[0], to[1] - m[1]])];
  }).sort(byRms);
  const any = () => {
    const starts = [...quarters];
    for (let k = 0; k < 12; k++) {
      const t = k * 30 * RAD;
      if (starts.every((s) => apart(s / RAD, t / RAD) > 12)) starts.push(t);
    }
    return starts.map((t) => fitFrom(h, points, b, theirs, t)).sort(byRms);
  };
  // buildings stand parallel to their outlines: two right-angled ones are only laid square to each other
  let found: Fitted[];
  if (!rightAngled(h)) found = any();
  else {
    found = square();
    if (!rightAngled(b)) { const free = any(); if (free[0]!.rms < 0.5 * found[0]!.rms) found = free; }
  }
  const distinct: Fitted[] = [];
  for (const f of found) if (distinct.every((g) => apart(f.theta / RAD, g.theta / RAD) > 25)) distinct.push(f);
  const best = distinct[0]!;
  const near = (f: Fitted) => f.rms <= best.rms + Math.max(0.15, best.rms * 0.25) && f.max <= best.max + 0.5;
  const all = distinct.filter((f) => f.rms <= Math.max(4, best.rms * 8)).slice(0, 6).map((f) => {
    const pose = poseOf(f, h, anchor);
    return { pose, f, tied: near(f), others: o.others?.length && o.around?.length ? standing(pose, anchor, o.others, o.around) : 0 };
  });
  const turnFrom = (p: Pose) => (o.prefer === undefined ? 0 : apart(p.north, o.prefer));
  const street = (p: Pose) => (o.faces?.(p) ? 1 : 0);
  const ties = all.filter((x) => x.tied).sort((x, y) => y.others - x.others || street(y.pose) - street(x.pose) || turnFrom(x.pose) - turnFrom(y.pose) || x.f.rms - y.f.rms);
  const rest = all.filter((x) => !x.tied).sort((x, y) => y.others - x.others || x.f.rms - y.f.rms);
  // other buildings that match only one of the equal directions settle it: the rest are no longer equal
  const top = ties.filter((x) => x.others === ties[0]!.others);
  const byOthers = top.length < ties.length;
  const mine = sizeOf(h), theirs_ = sizeOf(b);
  const byStreet = !byOthers && !!ties[0] && street(ties[0].pose) > 0 && top.some((x) => !street(x.pose));
  return {
    directions: [...ties, ...rest].map((x) => ({
      north: Math.round(x.pose.north * 10) / 10 % 360, at: x.pose.at,
      rms: Math.round(x.f.rms * 100) / 100, max: Math.round(x.f.max * 100) / 100, others: x.others,
    })),
    tied: top.length,
    verdict: verdictOf(ties[0]!.f.rms, ties[0]!.f.max, mine, theirs_),
    house: mine, building: theirs_, byOthers, byStreet,
  };
}

/** How many other buildings of the map within 100 m have the same shape and size as the one that was fitted. */
export function sameShape(building: readonly P2[], around: readonly (readonly P2[])[]): number {
  const b = cleanRing(building), size = sizeOf(b);
  return around.filter((a) => {
    const r = cleanRing(a);
    const away = r.length < 3 ? 0 : len(sub(middle(r), middle(b)));
    if (away < 1 || away > 100) return false;      // the street round it: one as far off is not mistaken for it
    const other = sizeOf(r);
    if (Math.abs(other[0] - size[0]) > 0.6 || Math.abs(other[1] - size[1]) > 0.6) return false;
    return fitOutline(b, r)?.verdict === 'good';
  }).length;
}

export interface Inside {
  /** the directions, the one with most wall on the building's outline first; `flush` is that share, 0 to 1 */
  directions: (Placement & { flush: number })[];
  tied: number;
  byStreet: boolean;
}

/** Whether a building is clearly larger than the house, so that only a part of it can be the house's walls. */
export function clearlyLarger(house: readonly P2[], building: readonly P2[]): boolean {
  const area = (r: readonly P2[]) => Math.abs(r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]!; return s + (a[0] - r[0]![0]) * (b[1] - r[0]![1]) - (b[0] - r[0]![0]) * (a[1] - r[0]![1]); }, 0)) / 2;
  const h = sizeOf(cleanRing(house)), b = sizeOf(cleanRing(building));
  return area(building) > 1.2 * area(house) && b[0] >= h[0] - 0.8 && b[1] >= h[1] - 0.8;
}

/** The house laid inside a larger building: square to it, against whichever of its sides give the most wall along its
 *  outline (else in its middle). For a building that has something the house file does not: a terrace or porch roof,
 *  a garage built on. */
export function fitInside(house: readonly P2[], building: readonly P2[], o: FitOptions = {}): Inside | null {
  const h = cleanRing(house), b = cleanRing(building), anchor = o.anchor ?? [0, 0];
  if (h.length < 3 || b.length < 3) return null;
  const points = samples(h), from = middle(h), dir = mainDirection(b), origin: P2 = [0, 0];
  const own = moved(b, origin, -dir, origin);                        // the building square to the axes
  const span = (r: P2[], i: 0 | 1) => [Math.min(...r.map((p) => p[i])), Math.max(...r.map((p) => p[i]))] as const;
  const bx = span(own, 0), by = span(own, 1);
  const tried = [0, 1, 2, 3].map((k) => {
    const theta = dir - mainDirection(h) + k * 90 * RAD;
    const turned = moved(h, from, theta - dir, origin), pts = moved(points, from, theta - dir, origin), hx = span(turned, 0), hy = span(turned, 1);
    const xs = [(bx[0] + bx[1] - hx[0] - hx[1]) / 2, bx[0] - hx[0], bx[1] - hx[1]], ys = [(by[0] + by[1] - hy[0] - hy[1]) / 2, by[0] - hy[0], by[1] - hy[1]];
    let best = { c: [0, 0] as P2, flush: -1, rms: 0, max: 0, score: -Infinity };
    for (const [i, x] of xs.entries()) for (const [j, y] of ys.entries()) {
      const at = pts.map((p) => [p[0] + x, p[1] + y] as P2), d = at.map((p) => nearest(p, own).d);
      const out = at.filter((p, n) => d[n]! > 0.6 && !inOutline(p, own)).length / at.length;
      const flush = d.filter((v) => v <= 0.6).length / d.length;
      const score = flush - 2 * out - (i || j ? 0.01 : 0);
      if (score > best.score) best = { c: [x, y], flush, score, rms: Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length), max: Math.max(...d) };
    }
    if (best.flush < 0.45) best.c = [xs[0]!, ys[0]!];                // no side to speak of: in the middle
    const c = moved([best.c], origin, dir, origin)[0]!;
    const pose = poseOf({ theta, c, rms: 0, max: 0 }, h, anchor);
    return { pose, ...best, others: o.others?.length && o.around?.length ? standing(pose, anchor, o.others, o.around) : 0 };
  });
  const top = Math.max(...tried.map((x) => x.score));
  const tied = (x: typeof tried[number]) => (x.score >= top - 0.03 ? 1 : 0), street = (p: Pose) => (o.faces?.(p) ? 1 : 0);
  const turn = (p: Pose) => (o.prefer === undefined ? 0 : apart(p.north, o.prefer));
  tried.sort((x, y) => tied(y) - tied(x) || y.others - x.others || street(y.pose) - street(x.pose) || turn(x.pose) - turn(y.pose) || y.score - x.score);
  const equal = tried.filter((x) => tied(x) && x.others === tried[0]!.others);
  return {
    directions: tried.map((x) => ({ north: Math.round(x.pose.north * 10) / 10 % 360, at: x.pose.at, rms: Math.round(x.rms * 100) / 100, max: Math.round(x.max * 100) / 100, others: x.others, flush: Math.round(x.flush * 100) / 100 })),
    tied: equal.length,
    byStreet: street(tried[0]!.pose) > 0 && equal.some((x) => !street(x.pose)),
  };
}

/** How far the building reaches past each side of the placed house, metres, by the compass direction of that side. */
export function beyond(house: readonly P2[], building: readonly P2[], pose: Pose, anchor: P2 = [0, 0]): { bearing: number; by: number }[] {
  const zero = placed([0, 0], pose, anchor), x = sub(placed([1, 0], pose, anchor), zero), y = sub(placed([0, 1], pose, anchor), zero);
  const own = building.map((p) => { const d = sub(p, zero); return [d[0] * x[0] + d[1] * x[1], d[0] * y[0] + d[1] * y[1]] as P2; });
  const lo = (r: readonly P2[], i: 0 | 1) => Math.min(...r.map((p) => p[i])), hi = (r: readonly P2[], i: 0 | 1) => Math.max(...r.map((p) => p[i]));
  return [
    { bearing: bearing(pose.north), by: hi(own, 1) - hi(house, 1) }, { bearing: bearing(pose.north + 90), by: hi(own, 0) - hi(house, 0) },
    { bearing: bearing(pose.north + 180), by: lo(house, 1) - lo(own, 1) }, { bearing: bearing(pose.north + 270), by: lo(house, 0) - lo(own, 0) },
  ];
}
