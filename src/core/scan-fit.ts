// Where a room scan lies in the house (#389). A scan has its own origin and direction (where the phone was when it began),
// so its walls are laid on the house's: every quarter turn and every sideways place that puts a scanned wall on a house wall
// is tried, and the one where most of the scan lies on walls wins; doors and windows settle what is still equal. A scan sees
// the walls' faces, the house keeps their middles: settleOnHouse() moves what lies on a wall's face to its middle.
// Pure: a Capture and the raw house in, a place out.
import { inPoly, wallLoops } from './capture-rooms.ts';
import { angleBetween, tidyWalls } from './capture-suggest.ts';
import { floorDefaults } from './normalize.ts';
import { isRoofLevel } from './roof-level.ts';
import { placeCapture, type Capture, type CapWall, type P2 } from '../io/capture-import.ts';

export interface ScanPlace { rotate: number; dx: number; dy: number }
/** `floor`: the house floor the scan's lowest storey lies on. `share`: how much of the scanned walls lies on the house's, 0 to 1. */
export interface ScanFit extends ScanPlace { floor: string; share: number }

/** Below this share of its walls on the house's, a scan is not taken for a part of the house. */
export const FITS = 0.45;
const NEAR = 0.3, CORNER = 0.05;
const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

interface Line { a: P2; b: P2; len: number; dir: number; half: number; openings: { type: string; at: P2 }[] }
const dirOf = (a: P2, b: P2) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const at = (a: P2, b: P2, p: P2) => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  return { t: (p[0] - a[0]) * ux + (p[1] - a[1]) * uy, side: -(p[0] - a[0]) * uy + (p[1] - a[1]) * ux };
};

/** The straight walls of a raw floor, with what each is thick. */
function linesOf(raw: any, floor: any): Line[] {
  const d = floorDefaults(raw, floor);
  return (floor?.walls ?? []).flatMap((w: any): Line[] => {
    const [a, b] = Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] as P2[] : isObj(w) && Array.isArray(w.from) && Array.isArray(w.to) ? [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]] as P2[] : [];
    if (!a || !b || ![...a, ...b].every(Number.isFinite)) return [];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), thick = isObj(w) && typeof w.thickness === 'number' ? w.thickness : isObj(w) && w.outer ? d.outer_wall : d.wall;
    if (len < 0.05) return [];
    const openings = (isObj(w) && Array.isArray(w.openings) ? w.openings : []).filter(isObj).map((o: any) => {
      const c = ((+o.offset || 0) + (typeof o.width === 'number' ? o.width : 0.9) / 2) / len;
      return { type: String(o.type), at: [a[0] + (b[0] - a[0]) * c, a[1] + (b[1] - a[1]) * c] as P2 };
    });
    return [{ a, b, len, dir: dirOf(a, b), half: thick / 2, openings }];
  });
}

/** The floors a scan's storeys can lie on, bottom up: those of one building, without the roof. */
export function floorStack(raw: any, floor?: string): any[] {
  const all: any[] = (Array.isArray(raw?.floors) ? raw.floors : []).filter((f: any) => isObj(f) && !isRoofLevel(f));
  const of = (f: any) => (typeof f?.building === 'string' ? f.building.trim() : '');
  const base = all.find((f) => String(f.id) === floor), building = base ? of(base) : all.some((f) => !of(f)) ? '' : of(all[0]);
  return all.filter((f) => of(f) === building).sort((p, q) => (+p.z || 0) - (+q.z || 0));
}
export const storeysOf = (cap: Capture): number[] => [...new Set([...cap.walls, ...cap.openings, ...cap.objects].map((x) => x.story ?? 0))].sort((a, b) => a - b);

/** The direction most of the walls run in, modulo a quarter turn (radians). */
function mainDirection(lines: { len: number; dir: number }[]): number {
  let x = 0, y = 0;
  for (const l of lines) { x += l.len * Math.cos(4 * l.dir); y += l.len * Math.sin(4 * l.dir); }
  return Math.atan2(y, x) / 4;
}
const lineOf = (w: CapWall) => ({ a: w.from, b: w.to, len: Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), dir: dirOf(w.from, w.to) });
export const scanDirection = (cap: Capture): number => mainDirection(cap.walls.map(lineOf)) * 180 / Math.PI;

/** Scanned lines, each with the side its room is on: 1 to the left of from → to, -1 to the right, 0 when that cannot be told. */
type Seen = ReturnType<typeof lineOf> & { room: number };
function seenOf(walls: CapWall[]): Seen[] {
  const rooms = wallLoops(tidyWalls(walls));
  return walls.map((w) => {
    const l = lineOf(w), n: P2 = [-(l.b[1] - l.a[1]) / l.len * 0.1, (l.b[0] - l.a[0]) / l.len * 0.1], m: P2 = [(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2];
    const left = rooms.some((r) => inPoly([m[0] + n[0], m[1] + n[1]], r)), right = rooms.some((r) => inPoly([m[0] - n[0], m[1] - n[1]], r));
    return { ...l, room: left === right ? 0 : left ? 1 : -1 };
  });
}
/** Where on a house wall's thickness the scanned line belongs, to the left of a → b: the wall's middle, or the face towards the room. */
const spots = (s: Seen, w: Line, faces: boolean): number[] => {
  if (!faces) return [0];
  const side = s.room * (Math.cos(s.dir - w.dir) >= 0 ? 1 : -1);
  return side ? [side * w.half] : [w.half, -w.half];
};
const parallel = (p: number, q: number) => { const d = Math.abs(p - q) % Math.PI; return Math.min(d, Math.PI - d) < 0.09; };

function scoreAt(scan: Seen[], doors: { type: string; at: P2 }[], house: Line[], move: P2, faces: boolean): number {
  let sum = 0;
  for (const s of scan) {
    const a: P2 = [s.a[0] + move[0], s.a[1] + move[1]], b: P2 = [s.b[0] + move[0], s.b[1] + move[1]];
    let best = 0;
    for (const w of house) {
      if (!parallel(s.dir, w.dir)) continue;
      const p = at(w.a, w.b, a), q = at(w.a, w.b, b), off = Math.min(...spots(s, w, faces).map((x) => Math.abs((p.side + q.side) / 2 - x)));
      if (off > NEAR) continue;
      const shared = Math.min(w.len, Math.max(p.t, q.t)) - Math.max(0, Math.min(p.t, q.t));
      if (shared <= 0) continue;
      // both ends where the wall ends: the same wall, not a stretch of one
      const ends = Math.min(Math.abs(p.t), Math.abs(q.t)) + Math.abs(Math.max(p.t, q.t) - w.len) < 2 * (NEAR + CORNER) ? 1 : 0.92;
      best = Math.max(best, shared * (1 - off / NEAR) * ends);
    }
    sum += best;
  }
  for (const d of doors) if (house.some((w) => w.openings.some((o) => o.type === d.type && Math.hypot(o.at[0] - d.at[0] - move[0], o.at[1] - d.at[1] - move[1]) < NEAR))) sum += 0.5;
  return sum;
}

/** The sideways moves, along direction `u`, that lay a scanned wall on a house wall; the most wall first. */
function moves(scan: Seen[], house: Line[], u: P2, faces: boolean): number[] {
  const found: { v: number; w: number }[] = [];
  const add = (v: number, w: number) => { const same = found.find((x) => Math.abs(x.v - v) < 0.03); if (same) { same.v = (same.v * same.w + v * w) / (same.w + w); same.w += w; } else found.push({ v, w }); };
  for (const s of scan) for (const w of house) {
    if (!parallel(s.dir, w.dir) || Math.abs(Math.cos(w.dir) * u[0] + Math.sin(w.dir) * u[1]) > 0.1) continue;
    const mid = (l: { a: P2; b: P2 }) => ((l.a[0] + l.b[0]) * u[0] + (l.a[1] + l.b[1]) * u[1]) / 2, d = mid(w) - mid(s), weight = Math.min(s.len, w.len);
    const left = -Math.sin(w.dir) * u[0] + Math.cos(w.dir) * u[1];       // is u to the left of the wall, or to its right?
    for (const x of spots(s, w, faces)) add(d + x * left, weight);
  }
  return found.sort((a, b) => b.w - a.w).slice(0, 10).map((x) => x.v);
}

/** The best place for the scan in the house, on `floor` when given; null when the house has no walls to lay it on. */
export const fitScan = (raw: any, cap: Capture, floor?: string): ScanFit | null => fit(raw, cap, floor);
/** The scan put down at `place` by hand: laid on the walls it is almost on, else as it was put. */
export function nudgeScan(raw: any, cap: Capture, place: ScanPlace, floor: string): ScanFit {
  const here = placeCapture(cap, place.rotate, place.dx, place.dy), hit = fit(raw, here, floor, 0.25);
  return hit ? { ...place, floor, dx: r3(place.dx + hit.dx), dy: r3(place.dy + hit.dy), share: hit.share } : { ...place, floor, share: 0 };
}

/** `within`: no turning, and no further than this many metres to either side. */
function fit(raw: any, cap: Capture, floor?: string, within?: number): ScanFit | null {
  // without thicknesses the lines are the walls' faces, or, in a scan that a program tidied, their middles: all one or all the other
  const storeys = storeysOf(cap), ways = cap.walls.some((w) => w.thickness) ? [false] : [true, false];
  const total = cap.walls.reduce((n, w) => n + lineOf(w).len, 0) || 1;
  const all = (raw?.floors ?? []).filter((f: any) => isObj(f) && !isRoofLevel(f)), bases = floor === undefined ? all : all.filter((f: any) => String(f.id) === floor);
  let best: (ScanFit & { score: number; faces: boolean }) | null = null;
  for (const base of bases) {
    const stack = floorStack(raw, String(base.id)), k = stack.indexOf(base), houses = storeys.map((_, i) => (stack[k + i] ? linesOf(raw, stack[k + i]) : []));
    const every = houses.flat();
    if (!every.length) continue;
    const turn = (mainDirection(every) - mainDirection(cap.walls.map(lineOf))) * 180 / Math.PI;
    for (let q = 0; q < (within ? 1 : 4); q++) {
      const spin = within ? 0 : turn + 90 * q, rotate = Math.abs(((spin + 540) % 360) - 180) < 1e-3 ? 0 : spin, turned = placeCapture(cap, rotate, 0, 0);
      const parts = storeys.map((s) => ({ walls: seenOf(turned.walls.filter((w) => (w.story ?? 0) === s)), doors: turned.openings.filter((o) => (o.story ?? 0) === s) }));
      const main = mainDirection(every), u: P2 = [Math.cos(main), Math.sin(main)], v: P2 = [-u[1], u[0]];
      for (const faces of ways) {
        const score = (move: P2) => parts.reduce((n, p, i) => n + scoreAt(p.walls, p.doors, houses[i], move, faces), 0);
        const list = (dir: P2) => [...new Set(parts.flatMap((p, i) => moves(p.walls, houses[i], dir, faces)).filter((m) => !within || Math.abs(m) <= within))];
        const places: P2[] = [[0, 0], ...[0, ...list(u)].flatMap((a) => [0, ...list(v)].map((b): P2 => [u[0] * a + v[0] * b, u[1] * a + v[1] * b]))];
        for (const m of places) {
          const s = score(m) + (rotate === 0 && !m[0] && !m[1] ? 0.02 * total : 0);      // where it lies already, when that is as good
          if (!best || s > best.score + 1e-6) best = { floor: String(base.id), rotate: ((rotate + 180) % 360 + 360) % 360 - 180, dx: r3(m[0]), dy: r3(m[1]), share: 0, score: s, faces };
        }
      }
    }
  }
  if (!best) return null;
  // the share counts walls alone
  const placed = placeCapture(cap, best.rotate, best.dx, best.dy), stack = floorStack(raw, best.floor), k = stack.findIndex((f) => String(f.id) === best!.floor);
  const on = storeys.reduce((n, s, i) => n + (stack[k + i] ? scoreAt(seenOf(placed.walls.filter((w) => (w.story ?? 0) === s)), [], linesOf(raw, stack[k + i]), [0, 0], best!.faces) : 0), 0);
  return { floor: best.floor, rotate: best.rotate, dx: best.dx, dy: best.dy, share: Math.min(1, on / total) };
}

/** A placed scan without wall thicknesses, its walls moved from the faces that were seen to the walls' middles, corners with
 *  them: onto the middle of the house wall it lies on; halfway to the other face where both were scanned (which also says
 *  how thick the wall is); else out from the room by half a usual wall. A new capture. */
export function settleOnHouse(raw: any, cap: Capture, floor: string): Capture {
  if (cap.walls.some((w) => w.thickness)) return cap;
  const out = structuredClone(cap), stack = floorStack(raw, floor), k = stack.findIndex((f) => String(f.id) === floor);
  storeysOf(cap).forEach((story, i) => {
    const house = stack[k + i] ? linesOf(raw, stack[k + i]) : [], usual = floorDefaults(raw, stack[k + i]).wall / 2, walls = out.walls.filter((w) => (w.story ?? 0) === story), was = walls.map((w) => ({ from: w.from, to: w.to }));
    const seen = seenOf(walls), along = (n: number, a: P2, b: P2) => { const p = at(a, b, was[n].from), q = at(a, b, was[n].to), L = Math.hypot(b[0] - a[0], b[1] - a[1]); return { side: (p.side + q.side) / 2, shared: Math.min(L, Math.max(p.t, q.t)) - Math.max(0, Math.min(p.t, q.t)), short: Math.min(L, seen[n].len) }; };
    walls.forEach((w, n) => {
      let near: { line: Line; side: number } | null = null, half = usual;
      for (const l of house) {
        if (angleBetween(was[n].from, was[n].to, l.a, l.b) > 3) continue;
        const { side, shared, short } = along(n, l.a, l.b);
        if (Math.abs(side) > NEAR + l.half || shared < 0.5 * short) continue;
        // on the wall or at one of its faces, give or take what a scan is off by; else that wall stands somewhere else
        if (Math.abs(side) > l.half + 0.05) half = l.half;
        else if (!near || Math.abs(side) < Math.abs(near.side) - 1e-6) near = { line: l, side };
      }
      if (!near) {
        const room = seen[n].room;
        if (!room) return;
        let out = half;
        // the wall's other face: seen from the room beyond, so each has its room away from the other
        const other = seen.findIndex((o, m) => {
          if (m === n || !o.room || angleBetween(was[n].from, was[n].to, was[m].from, was[m].to) > 3) return false;
          const { side, shared, short } = along(n, was[m].from, was[m].to), same = Math.cos(o.dir - seen[n].dir) >= 0 ? 1 : -1, gap = -side * o.room;
          return gap > 0.04 && gap < 0.6 && side * same * room > 0 && shared > 0.5 * short;
        });
        if (other >= 0) { const gap = Math.abs(along(n, was[other].from, was[other].to).side); out = gap / 2; w.thickness = r3(gap); }
        const L = seen[n].len, d: P2 = [(was[n].to[1] - was[n].from[1]) / L * room * out, -(was[n].to[0] - was[n].from[0]) / L * room * out];
        w.from = [was[n].from[0] + d[0], was[n].from[1] + d[1]]; w.to = [was[n].to[0] + d[0], was[n].to[1] + d[1]];
        return;
      }
      const l = near.line, put = (p: P2): P2 => { const { t } = at(l.a, l.b, p); return [l.a[0] + (l.b[0] - l.a[0]) * t / l.len, l.a[1] + (l.b[1] - l.a[1]) * t / l.len]; };
      w.from = put(was[n].from); w.to = put(was[n].to);
    });
    // walls that met still meet: at the crossing of the lines they lie on now
    const now = walls.map((w) => ({ a: w.from, b: w.to }));
    walls.forEach((w, n) => (['from', 'to'] as const).forEach((end) => {
      const other = walls.findIndex((_, m) => m !== n && angleBetween(was[n].from, was[n].to, was[m].from, was[m].to) > 20 && touches(was[m], was[n][end]));
      const x = other >= 0 && cross(now[n], now[other]);
      if (x && Math.hypot(x[0] - was[n][end][0], x[1] - was[n][end][1]) < 0.6) w[end] = x;
    }));
    for (const w of walls) { w.from = [r3(w.from[0]), r3(w.from[1])]; w.to = [r3(w.to[0]), r3(w.to[1])]; }
    for (const o of out.openings) {
      const w = (o.story ?? 0) === story ? out.walls[o.wall] : null;
      if (!w) continue;
      const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1, { t } = at(w.from, w.to, o.at);
      o.at = [r3(w.from[0] + (w.to[0] - w.from[0]) * t / L), r3(w.from[1] + (w.to[1] - w.from[1]) * t / L)];
    }
  });
  return out;
}
/** Does the wall end at `p` or run through it? */
function touches(w: { from: P2; to: P2 }, p: P2): boolean {
  const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), q = at(w.from, w.to, p);
  return Math.abs(q.side) < CORNER && q.t > -CORNER && q.t < L + CORNER;
}
function cross(p: { a: P2; b: P2 }, q: { a: P2; b: P2 }): P2 | null {
  const r: P2 = [p.b[0] - p.a[0], p.b[1] - p.a[1]], s: P2 = [q.b[0] - q.a[0], q.b[1] - q.a[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q.a[0] - p.a[0]) * s[1] - (q.a[1] - p.a[1]) * s[0]) / den;
  return [p.a[0] + r[0] * t, p.a[1] + r[1] * t];
}
