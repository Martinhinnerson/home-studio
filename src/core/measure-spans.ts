// What a reading of the measuring session is a distance between (#614). The house file keeps centre lines; a laser or a
// tape gives the distance between faces. Each target has one or more spans: a named distance with the model's own value
// for it. A log entry names the span it measured; an entry without one is older and means the centre line (a wall) or
// the drawn outline (a room), as before.
//
//   wall.length   left | right   along that side of the wall (left seen from its `from`), from what the side ends at to
//                                what it ends at: the face of a wall it meets, the outer corner, or the wall's free end
//                 centre         between the ends of its centre line
//   room.width    x | y          west-east or south-north between the faces of the walls on the two sides
//                 outline-x | outline-y   the drawn outline
//   openings      hole, leaf (a door's height), floor (a sill); ceiling: floor
//
// The faces agree with the plan's "clear" figure (app/plan-dims.ts) wherever both ends meet a wall on that side. A side
// has no span where the distance is not one a person could measure: a wall in the way, a wall that runs on in line, a
// corner that is not square, a curved wall, an outer corner of two thicknesses. Pure.
import { arcBand, arcLocal } from '../geom/arc.ts';
import { defaultOpeningWidth, floorDefaults, thicknessKey } from './normalize.ts';
import { arcOfWall, line } from './edit-ops.ts';
import { leafHeight } from '../geom/openings.ts';
import type { P2, WallArc } from './spec.ts';

export const SPAN_KEYS = ['left', 'right', 'centre', 'x', 'y', 'outline-x', 'outline-y', 'hole', 'leaf', 'floor'] as const;
export type SpanKey = (typeof SPAN_KEYS)[number];

/** Why a distance between faces is not well defined. */
export type SpanWhy = 'curved' | 'angle' | 'runs-on' | 'blocked' | 'corner' | 'gap' | 'short' | 'shape' | 'open-side' | 'uneven';
export interface SpanEnd { kind: 'face' | 'corner' | 'free'; wall?: string }
export interface Span {
  key: SpanKey;
  value: number;                 // the model's value, metres
  /** what is at the two ends; walls by id or place */
  ends?: [SpanEnd, SpanEnd];
  /** the room beside this side of a wall */
  room?: string;
  /** the side of the wall, or the wall of a room, by compass: "n", "ne" ... */
  side?: Compass;
  outer?: boolean;
  /** a span that is not between faces: why there is none, and the wall that is the reason */
  why?: SpanWhy;
  wall?: string;
  /** walls whose thickness lies between this distance and the centre lines */
  needs: string[];
}
export type Compass = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
/** Not a distance between faces: only a fallback. */
export const isFallback = (s: Span) => s.why !== undefined;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const truthy = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '');
/** Ends this near are one joint, as the edits have it. */
export const JOINT = 0.005;
/** Sine of about one degree: straighter than this is square, or in line. */
const SQUARE = 0.0175;
const MIN_SPAN = 0.05;

export interface WallL { wi: number; name: string; a: P2; b: P2; u: P2; len: number; t: number; ext: number; outer: boolean; arc: WallArc | null }

export function wallLines(raw: any, fi: number): WallL[] {
  const f = raw.floors[fi], d: Record<string, any> = floorDefaults(raw, f);
  return (f.walls ?? []).map((w: any, wi: number): WallL => {
    const [a, b] = line(w), len = Math.hypot(b[0] - a[0], b[1] - a[1]), o = isObj(w) ? w : {};
    const outer = truthy(o.outer), t = Number(o.thickness ?? d[thicknessKey(outer)]);
    return { wi, name: typeof o.id === 'string' && o.id ? o.id : `${f.id}.walls[${wi}]`, a, b, len, u: [(b[0] - a[0]) / (len || 1), (b[1] - a[1]) / (len || 1)], t, ext: o.extend === undefined || truthy(o.extend) ? t / 2 : 0, outer, arc: arcOfWall(w) };
  });
}

/** How far p is from the wall's centre line, its ends included. */
export function offWall(p: P2, w: WallL): number {
  if (w.arc) { const { u, v } = arcLocal(w.arc, p); return Math.hypot(v, Math.max(0, -u, u - w.arc.length)); }
  const s = Math.max(0, Math.min(w.len, (p[0] - w.a[0]) * w.u[0] + (p[1] - w.a[1]) * w.u[1]));
  return Math.hypot(p[0] - w.a[0] - w.u[0] * s, p[1] - w.a[1] - w.u[1] * s);
}

/** The part of a polygon inside [x0, x1] × [y0, y1], as an area. */
function areaIn(poly: P2[], x0: number, y0: number, x1: number, y1: number): number {
  let p = poly;
  for (const [axis, at, sign] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]] as const) {
    const out: P2[] = [];
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length]!, da = (a[axis] - at) * sign, db = (b[axis] - at) * sign;
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) { const k = da / (da - db); out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]); }
    });
    p = out;
  }
  return Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a[0] * b[1] - a[1] * b[0]; }, 0)) / 2;
}
const bodyOf = (w: WallL): P2[] => {
  if (w.arc) return arcBand(w.arc, 0, w.arc.length, -w.t / 2, w.t / 2) as P2[];
  const at = (s: number, v: number): P2 => [w.a[0] + w.u[0] * s - w.u[1] * v, w.a[1] + w.u[1] * s + w.u[0] * v];
  return [at(-w.ext, -w.t / 2), at(w.len + w.ext, -w.t / 2), at(w.len + w.ext, w.t / 2), at(-w.ext, w.t / 2)];
};

const COMPASS: Compass[] = ['e', 'ne', 'n', 'nw', 'w', 'sw', 's', 'se'];
const compassOf = (v: P2): Compass => COMPASS[((Math.round(Math.atan2(v[1], v[0]) / (Math.PI / 4)) % 8) + 8) % 8]!;

function insideRoom(r: any, p: P2): boolean {
  if (Array.isArray(r?.points) && r.points.length) {
    let c = false;
    const q: number[][] = r.points;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) if ((q[i]![1]! > p[1]) !== (q[j]![1]! > p[1]) && p[0] < (q[j]![0]! - q[i]![0]!) * (p[1] - q[i]![1]!) / (q[j]![1]! - q[i]![1]!) + q[i]![0]!) c = !c;
    return c;
  }
  return (Array.isArray(r?.rects) ? r.rects : []).some((q: number[]) => p[0] > q[0]! && p[0] < q[2]! && p[1] > q[1]! && p[1] < q[3]!);
}

/** The distance along one side of a wall (s: 1 left, -1 right), or why there is none. */
function sideSpan(walls: WallL[], w: WallL, s: 1 | -1, rooms: any[]): Span | { why: SpanWhy; wall?: string; room?: string } {
  const n: P2 = [-w.u[1] * s, w.u[0] * s];
  const local = (p: P2): P2 => [(p[0] - w.a[0]) * w.u[0] + (p[1] - w.a[1]) * w.u[1], (p[0] - w.a[0]) * n[0] + (p[1] - w.a[1]) * n[1]];
  const beside = (x0: number, x1: number): string | undefined => {
    const hits = new Map<any, number>();
    for (const k of [0.5, 0.3, 0.7, 0.1, 0.9]) {
      const x = x0 + (x1 - x0) * k, y = w.t / 2 + 0.08, p: P2 = [w.a[0] + w.u[0] * x + n[0] * y, w.a[1] + w.u[1] * x + n[1] * y];
      const r = rooms.find((q) => insideRoom(q, p));
      if (r) hits.set(r, (hits.get(r) ?? 0) + 1);
    }
    const best = [...hits].sort((p, q) => q[1] - p[1])[0]?.[0];
    return best && String(best.name ?? best.key);
  };
  const room = beside(0, w.len);
  const no = (why: SpanWhy, wall?: string) => ({ why, ...(wall ? { wall } : {}), ...(room ? { room } : {}) });
  if (w.arc) return no('curved');
  const needs = new Set<string>(), mates = new Set<WallL>([w]), ends: SpanEnd[] = [], at: number[] = [];
  for (const end of [0, 1] as const) {
    const p = end ? w.b : w.a, out = end ? 1 : -1, x = end ? w.len : 0;
    const near = walls.filter((o) => o !== w && offWall(p, o) <= JOINT);
    near.forEach((o) => mates.add(o));
    const inLine: WallL[] = [], here: WallL[] = [], there: WallL[] = [];
    for (const o of near) {
      if (o.arc) return no('angle', o.name);
      const sin = Math.abs(w.u[0] * o.u[1] - w.u[1] * o.u[0]);
      if (sin < SQUARE) { inLine.push(o); continue; }
      if (Math.abs(w.u[0] * o.u[0] + w.u[1] * o.u[1]) > SQUARE) return no('angle', o.name);
      const ys = [local(o.a)[1], local(o.b)[1]];
      if (Math.max(...ys) > w.t / 2 + JOINT) here.push(o);
      else if (Math.min(...ys) < -w.t / 2 - JOINT) there.push(o);
    }
    if (here.length) {
      const o = here.sort((p, q) => q.t - p.t)[0]!;
      needs.add(o.name); ends.push({ kind: 'face', wall: o.name }); at.push(x - out * o.t / 2);
    } else if (inLine.length) return no('runs-on', inLine[0]!.name);
    else if (there.length) {                                  // round an outer corner, to the other wall's outer face
      const o = there.sort((p, q) => q.t - p.t)[0]!;
      if (Math.abs(o.t - w.t) > 0.002 || !w.ext) return no('corner', o.name);
      needs.add(o.name); ends.push({ kind: 'corner', wall: o.name }); at.push(x + out * o.t / 2);
    } else {
      const loose = walls.find((o) => o !== w && !near.includes(o) && offWall(p, o) <= o.t / 2 + 0.02);
      if (loose) return no('gap', loose.name);                // it stops in or at a wall it is not joined to
      if (w.ext) needs.add(w.name);
      ends.push({ kind: 'free' }); at.push(x + out * w.ext);
    }
  }
  const [x0, x1] = at as [number, number];
  if (x1 - x0 < MIN_SPAN) return no('short');
  const inWay = walls.find((o) => !mates.has(o) && areaIn(bodyOf(o).map(local), x0 + 0.01, w.t / 2 + 0.001, x1 - 0.01, w.t / 2 + 0.05) > 1e-5);
  if (inWay) return no('blocked', inWay.name);
  const beside1 = beside(x0, x1);
  return { key: s === 1 ? 'left' : 'right', value: r3(x1 - x0), ends: ends as [SpanEnd, SpanEnd], ...(beside1 ? { room: beside1 } : {}), side: compassOf(n), outer: w.outer, needs: [...needs] };
}

/** Every span of a wall's length, the one to ask for first: a side in a room, then another side, then the centre line. */
export function wallSpans(raw: any, fi: number, wi: number, walls = wallLines(raw, fi)): Span[] {
  const w = walls[wi]!, rooms: any[] = raw.floors[fi].rooms ?? [];
  const sides = [sideSpan(walls, w, 1, rooms), sideSpan(walls, w, -1, rooms)];
  const good = sides.filter((x): x is Span => 'key' in x).sort((p, q) => Number(!!q.room) - Number(!!p.room));
  const centre: Span = { key: 'centre', value: r3(w.len), needs: [] };
  if (!good.length) {
    const bad = (sides.find((x) => x.room) ?? sides[0]) as { why: SpanWhy; wall?: string };
    centre.why = bad.why; if (bad.wall) centre.wall = bad.wall;
  }
  return [...good, centre];
}

/** The walls along one side of a rectangular room: their centre line within reach of the edge at `at`. */
export function sideWalls(walls: WallL[], axis: 0 | 1, at: number, lo: number, hi: number): WallL[] {
  const reach = Math.min(0.2, (hi - lo) / 4), o = (1 - axis) as 0 | 1;
  return walls.filter((w) => Math.abs(w.a[axis] - w.b[axis]) < JOINT && Math.abs((w.a[axis] + w.b[axis]) / 2 - at) < w.t / 2 + 0.02
    && Math.min(w.a[o], w.b[o]) < hi - reach && Math.max(w.a[o], w.b[o]) > lo + reach);
}
export function roomBox(r: any): [number, number, number, number] | null {
  const pts: P2[] = Array.isArray(r?.rects) ? r.rects.flatMap((q: number[]) => [[q[0], q[1]], [q[2], q[3]]]) : Array.isArray(r?.points) ? r.points : [];
  if (!pts.length) return null;
  const xs = pts.map((p) => +p[0]), ys = pts.map((p) => +p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
export const oneRect = (r: any): boolean => (Array.isArray(r?.rects) && r.rects.length === 1 && !r.points)
  || (Array.isArray(r?.points) && r.points.length === 4 && (() => { const b = roomBox(r)!; return r.points.every((p: P2) => [b[0], b[2]].some((x) => Math.abs(p[0] - x) < 0.001) && [b[1], b[3]].some((y) => Math.abs(p[1] - y) < 0.001)); })());

/** One direction across a room: between the walls' faces, or its drawn outline with why there is no such distance. */
export function roomSpan(raw: any, fi: number, r: any, axis: 0 | 1, walls = wallLines(raw, fi)): Span {
  const b = roomBox(r)!, o = 1 - axis, lo = b[axis]!, hi = b[axis + 2]!;
  const outline = (why: SpanWhy, wall?: string): Span => ({ key: axis ? 'outline-y' : 'outline-x', value: r3(hi - lo), why, ...(wall ? { wall } : {}), needs: [] });
  if (!oneRect(r)) return outline('shape');
  const sides = [lo, hi].map((at) => sideWalls(walls, axis, at, b[o]!, b[o + 2]!));
  if (sides.some((x) => !x.length)) return outline('open-side');
  const curved = sides.flat().find((w) => w.arc);
  if (curved) return outline('curved', curved.name);
  const faces = sides.map((l, i) => l.map((w) => (w.a[axis] + w.b[axis]) / 2 + (i ? -1 : 1) * w.t / 2));
  const jog = faces.findIndex((l) => Math.max(...l) - Math.min(...l) > 0.003);
  if (jog >= 0) return outline('uneven', sides[jog]![0]!.name);
  const value = r3(faces[1]![0]! - faces[0]![0]!);
  if (value < MIN_SPAN) return outline('short');
  return { key: axis ? 'y' : 'x', value, ends: [{ kind: 'face', wall: sides[0]![0]!.name }, { kind: 'face', wall: sides[1]![0]!.name }], needs: [...new Set(sides.flat().map((w) => w.name))] };
}
/** A room's shorter way across. */
export function roomSpans(raw: any, fi: number, r: any, walls = wallLines(raw, fi)): Span[] {
  const two = ([0, 1] as const).map((axis) => roomSpan(raw, fi, r, axis, walls)), b = roomBox(r)!;
  // by the outline, unless both ways are between faces
  const first = two.every((s) => !isFallback(s)) ? two[0]!.value <= two[1]!.value : b[2] - b[0] <= b[3] - b[1];
  const s = two[first ? 0 : 1]!, axis = first ? 0 : 1;
  return isFallback(s) ? [s] : [s, { key: axis ? 'outline-y' : 'outline-x', value: r3(b[axis + 2]! - b[axis]!), needs: [] }];
}

/** An opening's hole and leaf as the house is built (geom/openings.ts, resolveOpening); null where it has none. */
export function openingSizes(raw: any, f: any, o: any): { width: number | null; sill: number | null; height: number | null } {
  if (Array.isArray(o.points)) return { width: null, sill: null, height: null };
  const d: Record<string, any> = floorDefaults(raw, f), num = (v: unknown, dflt: number) => (typeof v === 'number' ? v : dflt);
  const kind = o.type ?? 'window', width = typeof o.width === 'number' ? o.width : defaultOpeningWidth(raw, f, kind);
  if (kind === 'door') return { width, sill: null, height: num(o.door?.height, leafHeight(typeof o.head === 'number' ? o.head : undefined, d as any)) };
  if (kind === 'open') return { width, sill: null, height: typeof o.head === 'number' && o.head > 0 ? Math.min(o.head, d.height) : d.height };
  const sill = num(o.sill, d.sill);
  return { width, sill, height: num(o.head, d.head) - sill };
}
