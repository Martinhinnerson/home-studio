// Solar panels on a roof's slope (#878): where a group of them lies, whether it fits there, and its mesh. The slopes
// come from the roof builder (roof.ts) as faces with the planes of their coverings, so nothing here asks for the roof's
// type, its pitch or where its ridge is. Coordinates as roofwin.ts: u along the ridge, s up the slope from the wall line
// (slope length), z above the roof's floor.
import { chimneyRect, chimneysOf } from '../core/chimneys.ts';
import { lenText } from '../core/display-units.ts';
import { frameKey } from '../core/frame.ts';
import { SOLAR_DEFAULTS, SOLAR_GAP, SOLAR_THICK, solarSize } from '../core/solar-panels.ts';
import type { Floor, House, P2, Rect, Roof, Side, SolarPanels } from '../core/spec.ts';
import { dormerFrame, dormerHole, type DormerFrame } from './dormer.ts';
import type { Materials } from './materials.ts';
import { Mesh, signedArea, type V2, type V3 } from './mesh.ts';
import { clipConvex, clipHalf, lift, zAt, type Face, type Plane } from './roof-faces.ts';
import { roofWindowFrames } from './roofwin.ts';

/** They keep this far from the slope's edges: the eaves, the gables, the ridge, a hip, a gambrel's break. */
export const SOLAR_EDGE = 0.2;
/** And this far from a roof window, a dormer and a chimney. */
export const SOLAR_CLEAR = 0.15;
/** The free height between the covering and the panels' underside; the rails lie in it. */
export const SOLAR_ABOVE = 0.08;

export type SolarWhy = 'slope' | 'fit' | 'window' | 'dormer' | 'chimney' | 'roof' | 'panels';

/** A roof as the panels see it. */
export interface SolarSite {
  roof: Roof; rect: Rect;
  faces: { poly: V2[]; top: Plane; side: Side; k: number }[];       // k: slope length per metre in plan
  things: { rect: Rect; what: 'window' | 'dormer' | 'chimney'; /** a dormer's own shape, for its shade (core/solar-yield.ts) */ dormer?: DormerFrame & { gable: boolean } }[];
  others: { poly: V2[]; under: Plane; top: Plane }[];               // the other roofs there
}

/** What the roof builder knows of one roof. */
export interface SolarRoof { roof: Roof; floor: Floor; rect: Rect; axis: 'x' | 'y'; eave: number; full: number | null; reach: number; T: number; faces: Face[]; top: number }

const sideOf = (p: Plane): Side => (Math.abs(p.b) > Math.abs(p.a) ? (p.b > 0 ? 's' : 'n') : p.a > 0 ? 'w' : 'e');
const ring = (r: Rect): V2[] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
const grown = (r: Rect, x: number, y = x): Rect => [r[0] - x, r[1] - y, r[2] + x, r[3] + y];
const meet = (a: Rect, b: Rect) => a[0] < b[2] - 1e-6 && a[2] > b[0] + 1e-6 && a[1] < b[3] - 1e-6 && a[3] > b[1] + 1e-6;
const areaOf = (p: V2[]) => (p.length < 3 ? 0 : Math.abs(signedArea(p)));
const levelU = (side: Side) => side === 'n' || side === 's';

/** The site of `r` among the roofs that stand in the same coordinates (`all`, r with them). */
export function solarSite(house: House, r: SolarRoof, all: SolarRoof[]): SolarSite {
  const { roof, rect, axis } = r;
  const things: SolarSite['things'] = [];
  for (const w of roofWindowFrames(roof, rect, axis)) things.push({ rect: grown(w.hole, 0.07), what: 'window' });      // with its flashing
  for (const d of roof.dormers ?? []) {
    const f = dormerFrame(d, roof, rect, r.eave, axis, r.full, r.T, r.floor), o = d.overhang;
    const v0 = f.edge + f.inn * (f.vf - f.fo - o), v1 = f.edge + f.inn * Math.max(f.ve, f.holeEnd, f.end(d.at));
    const [a, b] = [Math.min(v0, v1), Math.max(v0, v1)], hole = dormerHole(f, r.reach);
    const over: Rect = axis === 'x' ? [f.uL - o, a, f.uR + o, b] : [a, f.uL - o, b, f.uR + o];
    things.push({ rect: [Math.min(over[0], hole[0]), Math.min(over[1], hole[1]), Math.max(over[2], hole[2]), Math.max(over[3], hole[3])], what: 'dormer', dormer: { ...f, gable: d.type === 'gable' } });
  }
  const stack = (at: P2, [w, d]: P2) => things.push({ rect: [at[0] - w / 2 - 0.05, at[1] - d / 2 - 0.05, at[0] + w / 2 + 0.05, at[1] + d / 2 + 0.05], what: 'chimney' });
  for (const o of all) if (o.roof.chimney) stack(o.roof.chimney.at, o.roof.chimney.size ?? [0.6, 0.6]);
  for (const c of chimneysOf(house)) {                              // one through the floors (#859)
    const on = house.floors.find((f) => f.id === c.floors[0]);
    if (c.through && on && frameKey(on) === frameKey(r.floor)) things.push({ rect: grown(chimneyRect(c), 0.05), what: 'chimney' });
  }
  const others = all.filter((o) => o !== r).flatMap((o) => {
    const dz = o.floor.z - r.floor.z;
    return o.faces.map((f) => ({ poly: f.poly, under: lift(f.plane, dz), top: f.top ? lift(f.top, dz) : lift(f.plane, o.top + dz) }));
  });
  const faces = r.faces.map((f) => { const top = f.top ?? lift(f.plane, r.top); return { poly: f.poly, top, side: sideOf(top), k: Math.hypot(1, top.a, top.b) }; }).filter((f) => f.k > 1 + 1e-6);
  return { roof, rect, faces, things, others };
}

export interface SolarFrame {
  /** what they cover in plan */
  foot: Rect;
  k: number;
  uL: number; uR: number; d0: number; d1: number;
  edge: number; inn: 1 | -1;
  slope: Slope;
}

/** The wall line under a side's slope, and which way is in. */
const wallLine = ([x0, y0, x1, y1]: Rect, side: Side): { edge: number; inn: 1 | -1 } =>
  side === 's' ? { edge: y0, inn: 1 } : side === 'n' ? { edge: y1, inn: -1 } : side === 'w' ? { edge: x0, inn: 1 } : { edge: x1, inn: -1 };

/** One pitch of a side: it runs from d0 to d1 in from the wall line in plan and u0 to u1 along the ridge; `from`: where it
 *  begins, `up` metres up from the wall line. */
interface Slope { k: number; faces: SolarSite['faces']; d0: number; d1: number; u0: number; u1: number; from: number; up: number }

/** A side's pitches from the wall line up, read off its faces: one, or a gambrel's steep and flatter one. */
function slopesOf(site: SolarSite, side: Side): Slope[] {
  const { edge, inn } = wallLine(site.rect, side), a = levelU(side) ? 0 : 1, out: Slope[] = [];
  for (const f of site.faces) {
    if (f.side !== side) continue;
    let s = out.find((x) => Math.abs(x.k - f.k) < 1e-6);
    if (!s) out.push(s = { k: f.k, faces: [], d0: Infinity, d1: -Infinity, u0: Infinity, u1: -Infinity, from: 0, up: 0 });
    s.faces.push(f);
    for (const q of f.poly) { const d = inn * (q[1 - a]! - edge), u = q[a]!; s.d0 = Math.min(s.d0, d); s.d1 = Math.max(s.d1, d); s.u0 = Math.min(s.u0, u); s.u1 = Math.max(s.u1, u); }
  }
  out.sort((x, y) => x.d0 - y.d0);
  for (let i = 1; i < out.length; i++) { const b = out[i - 1]!, s = out[i]!; s.from = s.d0; s.up = b.up + (s.from - b.from) * b.k; }
  return out;
}
/** d in plan as metres up the slope. */
const upOf = (s: Slope, d: number): number => s.up + (d - s.from) * s.k;

/** Where a group lies in plan; null: the roof has no slope on that side. `up` runs up the slope from the wall line, on a
 *  gambrel up the steep slope to the break and on up the flatter one, as a roof window's. */
export function solarFrame(site: SolarSite, p: SolarPanels): SolarFrame | null {
  const slope = slopesOf(site, p.side).filter((s, i) => !i || p.up >= s.up - 1e-6).at(-1);
  if (!slope) return null;
  const { edge, inn } = wallLine(site.rect, p.side), { width, height } = solarSize(p), k = slope.k;
  const d0 = slope.from + (p.up - slope.up) / k, d1 = d0 + height / k;
  const uL = p.at - width / 2, uR = p.at + width / 2, [a, b] = [edge + inn * d0, edge + inn * d1].sort((x, y) => x - y) as [number, number];
  return { foot: levelU(p.side) ? [uL, a, uR, b] : [a, uL, b, uR], k, uL, uR, d0, d1, edge, inn, slope };
}

/** Why a group cannot lie there (without its place in the file), or null. `among`: the other groups on the roof. */
export function solarProblem(site: SolarSite, p: SolarPanels, among: readonly SolarPanels[] = []): { why: SolarWhy; text: string } | null {
  const f = solarFrame(site, p), flat = levelU(p.side), say = (why: SolarWhy, text: string) => ({ why, text });
  if (!f) {
    const has = [...new Set(site.faces.map((x) => x.side))].sort();
    return say('slope', `the roof has no slope facing ${p.side} for solar panels${has.length ? ` (its slopes face ${has.join(' and ')})` : ''}`);
  }
  const q = f.slope, faces = q.faces, edge = flat ? grown(f.foot, SOLAR_EDGE, SOLAR_EDGE / f.k) : grown(f.foot, SOLAR_EDGE / f.k, SOLAR_EDGE);
  const covered = faces.reduce((n, x) => n + areaOf(clipConvex(ring(edge), x.poly)), 0);
  if (covered < areaOf(ring(edge)) - 1e-6) {
    const m = SOLAR_EDGE / f.k, up = (d: number) => lenText(upOf(q, d), 2);
    if (f.d1 + m > q.d1 + 1e-6) {
      const all = slopesOf(site, p.side), what = all.at(-1)!.k !== q.k ? 'the break' : new Set(site.faces.map((x) => x.side)).size === 1 ? 'the high side' : 'the ridge';
      return say('fit', `the solar panels do not fit on the slope: they reach ${up(f.d1)} up it, and there is room to ${up(q.d1 - m)} below ${what}. Fewer rows, or lower down`);
    }
    if (f.d0 - m < q.d0 - 1e-6) return say('fit', `the solar panels do not fit on the slope: their lower edge must be at least ${up(q.d0 + m)} up it`);
    if (f.uL - SOLAR_EDGE < q.u0 - 1e-6 || f.uR + SOLAR_EDGE > q.u1 + 1e-6) {
      return say('fit', `the solar panels do not fit on the slope: they run from ${f.uL.toFixed(2)} to ${f.uR.toFixed(2)} along ${flat ? 'x' : 'y'}, and there is room from ${(q.u0 + SOLAR_EDGE).toFixed(2)} to ${(q.u1 - SOLAR_EDGE).toFixed(2)}. Fewer columns, or further in`);
    }
    return say('fit', 'the solar panels do not fit on the slope: they come too near a hip. Fewer columns, or further from it');
  }
  const near = flat ? grown(f.foot, SOLAR_CLEAR, SOLAR_CLEAR / f.k) : grown(f.foot, SOLAR_CLEAR / f.k, SOLAR_CLEAR);
  const hit = site.things.find((x) => meet(near, x.rect));
  if (hit) return say(hit.what, `the solar panels lie over or too near a ${hit.what === 'window' ? 'roof window' : hit.what}: move them ${lenText(SOLAR_CLEAR, 2)} clear of it`);
  const top = faces[0]!.top;
  for (const o of site.others) {                                     // a roof running into this one, or standing over it
    let r = clipConvex(ring(f.foot), o.poly);
    r = r.length ? clipHalf(r, (v) => zAt(top, v[0], v[1]) + 0.02 - zAt(o.top, v[0], v[1])) : r;
    r = r.length ? clipHalf(r, (v) => zAt(o.under, v[0], v[1]) - zAt(top, v[0], v[1]) - 0.5) : r;
    if (areaOf(r) > 1e-3) return say('roof', 'another roof is in the way of the solar panels there: move them clear of it');
  }
  if (among.some((x) => { const o = solarFrame(site, x); return !!o && meet(f.foot, o.foot); })) return say('panels', 'the solar panels lie over other solar panels: move them apart');
  return null;
}

const cm = (v: number) => Math.round(v * 100) / 100 + 0;
/** The place nearest `p` where the same panels fit, whole centimetres; null when they fit nowhere on that slope.
 *  `held`: what is not to be changed. */
export function solarNear(site: SolarSite, p: SolarPanels, among: readonly SolarPanels[] = [], held: { at?: boolean; up?: boolean } = {}): SolarPanels | null {
  if (!solarProblem(site, p, among)) return p;
  const { width, height } = solarSize(p), STEP = 0.25, spots: { at: number; up: number; far: number }[] = [];
  const steps = (lo: number, hi: number, want: number, keep?: boolean): number[] => {
    if (keep) return [want];
    lo = Math.ceil(lo * 100 - 1e-6) / 100; hi = Math.floor(hi * 100 + 1e-6) / 100;
    if (hi < lo) return [];
    const from = Math.max(lo, Math.min(hi, want)), out = [from, lo, hi];
    for (let v = from - STEP; v > lo; v -= STEP) out.push(v);
    for (let v = from + STEP; v < hi; v += STEP) out.push(v);
    return out.map(cm);
  };
  for (const s of slopesOf(site, p.side)) {
    const least = Math.max(0, s.up, upOf(s, s.d0) + SOLAR_EDGE);
    for (const up of steps(least, upOf(s, s.d1) - SOLAR_EDGE - height, p.up, held.up)) {
      for (const at of steps(s.u0 + SOLAR_EDGE + width / 2, s.u1 - SOLAR_EDGE - width / 2, p.at, held.at)) spots.push({ at, up, far: Math.hypot(at - p.at, up - p.up) });
    }
  }
  spots.sort((a, b) => a.far - b.far);
  for (const { at, up } of spots) { const q = { ...p, at, up }; if (!solarProblem(site, q, among)) return q; }
  return null;
}

/** New panels as `want` says, the rest worked out: on `want.side`, or on the first of `sides` that takes any; as many of
 *  the usual 2 × 4 as fit there; in the middle of the slope, or round the point `near`. What is given is never changed.
 *  Null: they fit nowhere. */
export function solarAuto(site: SolarSite, want: Partial<SolarPanels>, sides: readonly Side[], near?: { at: number; up: number }): SolarPanels | null {
  const sizes = (want.rows === undefined ? [2, 1] : [want.rows]).flatMap((r) => (want.columns === undefined ? [4, 3, 2, 1] : [want.columns]).map((c) => [r, c] as const)).sort((a, b) => b[0] * b[1] - a[0] * a[1]);
  for (const side of want.side ? [want.side] : sides) {
    const slopes = slopesOf(site, side).reverse();                    // a gambrel: the upper slope first
    for (const [rows, columns] of sizes) for (const q of near ? slopes.slice(0, 1) : slopes) {
      const p: SolarPanels = { lay: SOLAR_DEFAULTS.lay, src: '', at: 0, up: 0, ...want, side, rows, columns }, { height } = solarSize(p);
      const at = near ? near.at : (q.u0 + q.u1) / 2, up = near ? near.up - height / 2 : (Math.max(0, upOf(q, q.d0)) + upOf(q, q.d1) - height) / 2;
      const got = solarNear(site, { ...p, at: want.at ?? cm(at), up: want.up ?? cm(Math.max(0, up)) }, site.roof.solar ?? [], { at: want.at !== undefined, up: want.up !== undefined });
      if (got) return got;
    }
  }
  return null;
}

/** The way out of the slope under a group, and `at`: the point u along the ridge, s up from the panels' lower edge and t
 *  square to the slope. */
function onSlope(f: SolarFrame, p: SolarPanels): { n: V3; at: (u: number, s: number, t: number) => V3 } {
  const top = f.slope.faces[0]!.top, flat = levelU(p.side), l = Math.hypot(1, top.a, top.b), n: V3 = [-top.a / l, -top.b / l, 1 / l];
  return { n, at: (u, s, t) => {
    const v = f.edge + f.inn * (f.d0 + s / f.k), [x, y] = flat ? [u, v] : [v, u];
    return [x + n[0] * t, y + n[1] * t, zAt(top, x, y) + n[2] * t];
  } };
}

/** Each panel of a group: its corners and k × k points spread evenly over it, on its upper side above the roof's floor.
 *  `row` counts from the eaves up, `column` from the left as one stands outside facing the slope, both from 1. */
export function solarFaces(site: SolarSite, p: SolarPanels, k = 3): { n: V3; panels: { row: number; column: number; corners: V3[]; points: V3[] }[] } | null {
  const f = solarFrame(site, p);
  if (!f) return null;
  const { n, at } = onSlope(f, p), { w, h } = solarSize(p), t = SOLAR_ABOVE + SOLAR_THICK, panels = [];
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.columns; c++) {
    const u = f.uL + c * (w + SOLAR_GAP), s = r * (h + SOLAR_GAP), points: V3[] = [];
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) points.push(at(u + (w * (j + 0.5)) / k, s + (h * (i + 0.5)) / k, t));
    panels.push({ row: r + 1, column: p.side === 's' || p.side === 'e' ? c + 1 : p.columns - c, corners: [at(u, s, t), at(u + w, s, t), at(u + w, s + h, t), at(u, s + h, t)], points });
  }
  return { n, panels };
}

/** The panels and the rails under them. */
export function solarMesh(site: SolarSite, p: SolarPanels, mats: Materials): Mesh {
  const m = new Mesh(), f = solarFrame(site, p)!, flat = levelU(p.side), { w, h, height } = solarSize(p), { at } = onSlope(f, p);
  const quad = [[0, 0], [1, 0], [1, 1], [0, 1]] as const, turned = flat === (f.inn < 0);      // the winding seen from above
  const box = (u0: number, u1: number, s0: number, s1: number, t0: number, t1: number, sides: string, face = sides) => {
    const ends = turned ? [...quad].reverse() : quad, low = ends.map(([a, b]) => at(a ? u1 : u0, b ? s1 : s0, t0)), high = ends.map(([a, b]) => at(a ? u1 : u0, b ? s1 : s0, t1));
    m.face([...low].reverse(), mats.get(sides));
    m.face(high, mats.get(face));
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; m.face([low[i]!, low[j]!, high[j]!, high[i]!], mats.get(sides)); }
  };
  for (let r = 0; r < p.rows; r++) {
    const s = r * (h + SOLAR_GAP);
    for (const e of [0.22, 0.78]) box(f.uL + 0.03, f.uR - 0.03, s + h * e - 0.02, s + h * e + 0.02, -0.01, SOLAR_ABOVE, 'steel');
    for (let c = 0; c < p.columns; c++) { const u = f.uL + c * (w + SOLAR_GAP); box(u, u + w, s, Math.min(height, s + h), SOLAR_ABOVE, SOLAR_ABOVE + SOLAR_THICK, 'black', 'solar_panel'); }
  }
  return m;
}

/** A group's corners on the panels' upper side, above the roof's floor: for handles and drawings. */
export function solarCorners(site: SolarSite, p: SolarPanels): V3[] {
  const f = solarFrame(site, p), flat = levelU(p.side);
  if (!f) return [];
  const top = f.slope.faces[0]!.top;
  const l = Math.hypot(1, top.a, top.b), t = (SOLAR_ABOVE + SOLAR_THICK) / l;
  return ([[f.uL, f.d0], [f.uR, f.d0], [f.uR, f.d1], [f.uL, f.d1]] as const).map(([u, d]) => {
    const v = f.edge + f.inn * d, [x, y] = flat ? [u, v] : [v, u];
    return [x - top.a * t, y - top.b * t, zAt(top, x, y) + t];
  });
}

/** The slope over a plan point: which way it faces, and the point as `at` and `up`. */
export function solarSlope(site: SolarSite, [x, y]: V2): { side: Side; at: number; up: number } | null {
  const f = site.faces.find((q) => areaOf(clipConvex([[x - 0.001, y - 0.001], [x + 0.001, y - 0.001], [x + 0.001, y + 0.001], [x - 0.001, y + 0.001]], q.poly)) > 0);
  if (!f) return null;
  const flat = levelU(f.side), { edge, inn } = wallLine(site.rect, f.side), s = slopesOf(site, f.side).find((q) => q.faces.includes(f))!;
  return { side: f.side, at: flat ? x : y, up: Math.max(0, upOf(s, inn * ((flat ? y : x) - edge))) };
}
