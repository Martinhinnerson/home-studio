// Measured floor import (P2, #311): a floor from measured rooms. The caller gives each room's inner size or outline
// and where it lies against the others; this works out one wall between neighbours and outer walls round the rest,
// the rooms inside them and the doors and windows. Measurements that do not agree are refused with the numbers,
// never averaged. Every value is marked guessed, or confirmed when the caller says it was measured.
import type { P2 } from '../spec.ts';
import { fail, namesRoom, r3, readHouse, type Recipe, type RecipePlan, type Values } from './common.ts';

const TOL = 0.005;          // two measurements of the same thing may differ by rounding only
const SHARED = 0.6;         // inner faces up to this far apart have one wall between them
const NEAR = 0.15;          // a wall end closer to a wall than this, but not on it, is a fault (geom/wall-graph)
const INNER = 0.12, OUTER = 0.3, HEIGHT = 2.5;

type Compass = 'n' | 's' | 'e' | 'w';
const OPPOSITE: Record<Compass, Compass> = { n: 's', s: 'n', e: 'w', w: 'e' };
const RELATIONS = ['east_of', 'west_of', 'north_of', 'south_of'] as const;
const ROOM_KEYS = ['name', 'key', 'width', 'depth', 'outline', 'at', 'align', 'shift', 'wall', 'material', 'openings', ...RELATIONS];
const OPENING_KEYS = ['kind', 'wall', 'edge', 'at', 'width', 'sill', 'head', 'hinge', 'swing', 'name'];

interface RoomIn { key: string; name: string; poly: P2[]; w: number; d: number; x?: number; y?: number; src: any }
/** An inner face of a room: along `axis` (0: east-west), at `c` across it, the room on the side away from `n`. */
interface Edge { room: RoomIn; i: number; axis: 0 | 1; c: number; lo: number; hi: number; n: 1 | -1; facing: Compass }
interface Seg { axis: 0 | 1; c: number; lo: number; hi: number; t: number; outer: boolean }

const mm = (v: number) => `${r3(v)} m`;
const num = (v: unknown, what: string, min: number, max: number): number => {
  const x = typeof v === 'string' && /^-?[\d.]+$/.test(v) ? Number(v) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(x)) fail('invalid_input', `${what} is a number of metres, not ${JSON.stringify(v)}`);
  if (x < min || x > max) fail('invalid_input', `${what} ${mm(x)} is outside ${min} to ${max} m`);
  return x;
};
const obj = (v: unknown, what: string, keys: string[]): Record<string, any> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('invalid_input', `${what} is an object {${keys.join(', ')}}`);
  for (const k of Object.keys(v as object)) if (!keys.includes(k)) fail('invalid_input', `${what} has no field '${k}'. Fields: ${keys.join(', ')}`);
  return v as Record<string, any>;
};

function outlineOf(r: Record<string, any>, what: string): P2[] {
  if (r.outline === undefined) {
    if (r.width === undefined || r.depth === undefined) fail('invalid_input', `${what} needs width and depth (inner, m), or an outline`);
    const w = num(r.width, `${what} width`, 0.5, 50), d = num(r.depth, `${what} depth`, 0.5, 50);
    return [[0, 0], [w, 0], [w, d], [0, d]];
  }
  if (!Array.isArray(r.outline) || r.outline.length < 4 || r.outline.some((p: unknown) => !Array.isArray(p) || p.length !== 2)) fail('invalid_input', `${what} outline is the inner corners [[x, y], ...], at least four`);
  let pts: P2[] = r.outline.map((p: unknown[]) => [num(p[0], `${what} outline x`, -500, 500), num(p[1], `${what} outline y`, -500, 500)] as P2);
  const minX = Math.min(...pts.map(p => p[0])), minY = Math.min(...pts.map(p => p[1]));
  pts = pts.map(p => [r3(p[0] - minX), r3(p[1] - minY)]);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], p = pts[(i + pts.length - 1) % pts.length];
    const dx = Math.abs(a[0] - b[0]), dy = Math.abs(a[1] - b[1]);
    if (dx > 1e-6 && dy > 1e-6) fail('invalid_input', `${what} outline: the side from corner ${i} to ${(i + 1) % pts.length} is slanted; only square corners can be imported`);
    if (dx + dy < 0.05) fail('invalid_input', `${what} outline: corners ${i} and ${(i + 1) % pts.length} are the same point`);
    if ((dx < 1e-6) === (Math.abs(p[0] - a[0]) < 1e-6)) fail('invalid_input', `${what} outline: corner ${i} is not a corner (two sides in one line)`);
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (area < 0) pts.reverse();
  for (const [k, v] of [['width', Math.max(...pts.map(p => p[0]))], ['depth', Math.max(...pts.map(p => p[1]))]] as const)
    if (r[k] !== undefined && Math.abs(num(r[k], `${what} ${k}`, 0.5, 50) - v) > TOL) fail('invalid_input', `${what}: ${k} ${mm(Number(r[k]))} but its outline is ${mm(v)}`);
  return pts;
}

function roomsIn(list: unknown): RoomIn[] {
  if (!Array.isArray(list) || !list.length) fail('invalid_input', '--rooms is a list of rooms, at least one');
  if ((list as unknown[]).length > 40) fail('invalid_input', '--rooms has more than 40 rooms');
  const out: RoomIn[] = [];
  for (const [i, raw] of (list as unknown[]).entries()) {
    const r = obj(raw, `room ${i + 1}`, ROOM_KEYS);
    if (typeof r.name !== 'string' || !r.name.trim()) fail('invalid_input', `room ${i + 1} needs a name`);
    const key = String(r.key ?? (r.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'room'));
    if (!/^[A-Za-z][\w-]{0,40}$/.test(key)) fail('invalid_input', `room ${i + 1}: key '${key}' is a letter, then letters, digits, _ or -`);
    if (out.some(o => o.key === key)) fail('invalid_input', `two rooms have the key '${key}': give one a key`);
    const poly = outlineOf(r, key);
    out.push({ key, name: r.name.trim(), poly, w: Math.max(...poly.map(p => p[0])), d: Math.max(...poly.map(p => p[1])), src: r });
  }
  return out;
}

/** Where every room lies (its inner south-west corner), from `at` and the relations. */
function place(rooms: RoomIn[], inner: number, origin: P2, outer: number) {
  const given = rooms.some(r => r.src.at !== undefined);
  interface Rule { ref: RoomIn; rel: typeof RELATIONS[number] }
  const rules = new Map<RoomIn, Rule[]>();
  for (const r of rooms) {
    if (r.src.align !== undefined && !['n', 's', 'e', 'w'].includes(r.src.align)) fail('invalid_input', `${r.key}: align is n, s, e or w (the side whose inner faces are in one line)`);
    const list: Rule[] = [];
    for (const rel of RELATIONS) if (r.src[rel] !== undefined) {
      const hits = rooms.filter(o => namesRoom(String(r.src[rel]), o));
      if (hits.length > 1) fail('ambiguous', `${r.key}: ${rel} '${r.src[rel]}' matches ${hits.length} rooms (${hits.map(o => o.key).join(', ')}): give one of them another name or key`);
      const ref = hits[0];
      if (!ref || ref === r) fail('invalid_input', `${r.key}: ${rel} '${r.src[rel]}' is not another room. Rooms: ${rooms.map(o => o.key).join(', ')}`);
      list.push({ ref: ref!, rel });
    }
    rules.set(r, list);
  }
  const free = rooms.filter(r => !rules.get(r)!.length && r.src.at === undefined);
  if (given ? free.length : free.length !== 1) fail('invalid_input', given ? `${free.map(r => r.key).join(', ')}: give at, or east_of, west_of, north_of or south_of`
    : free.length ? `${free.map(r => r.key).join(', ')} have no place: all rooms but one need east_of, west_of, north_of, south_of or at` : 'the rooms are placed in a circle: one room starts without a relation, or has at');
  if (!given) { free[0].x = 0; free[0].y = 0; }
  for (let pass = 0; pass <= rooms.length * 2; pass++) {
    for (const r of rooms) {
      for (const axis of ['x', 'y'] as const) {
        const i = axis === 'x' ? 0 : 1, size = axis === 'x' ? r.w : r.d;
        const mine = rules.get(r)!;
        const hard = mine.filter(q => (axis === 'x') === (q.rel === 'east_of' || q.rel === 'west_of'));
        const values: { v: number; why: string }[] = [];
        if (r.src.at !== undefined) {
          if (!Array.isArray(r.src.at) || r.src.at.length !== 2) fail('invalid_input', `${r.key}: at is [x, y] of its inner south-west corner`);
          values.push({ v: num(r.src.at[i], `${r.key} at`, -500, 500), why: 'at' });
        }
        if (hard.some(q => q.ref[axis] === undefined)) continue;
        for (const q of hard) {
          const t = r.src.wall === undefined ? inner : num(r.src.wall, `${r.key} wall`, 0.04, SHARED);
          const after = q.rel === 'east_of' || q.rel === 'north_of';
          values.push({ v: after ? q.ref[axis]! + (axis === 'x' ? q.ref.w : q.ref.d) + t : q.ref[axis]! - t - size, why: `${q.rel} ${q.ref.key}` });
        }
        for (const other of values.slice(1)) if (Math.abs(other.v - values[0].v) > TOL)
          fail('invalid_input', `${r.key}: the measurements contradict each other: ${values[0].why} puts its ${axis === 'x' ? 'west' : 'south'} face at ${mm(values[0].v)}, ${other.why} at ${mm(other.v)} (${mm(Math.abs(other.v - values[0].v))} apart)`);
        if (values.length) {
          if (r[axis] !== undefined && Math.abs(r[axis]! - values[0].v) > TOL) fail('invalid_input', `${r.key}: ${values[0].why} puts it at ${mm(values[0].v)} but it is already at ${mm(r[axis]!)}`);
          r[axis] = r3(values[0].v);
          continue;
        }
        if (r[axis] !== undefined) continue;
        const q = mine[0];
        if (!q || q.ref[axis] === undefined) continue;
        const high = r.src.align === (axis === 'x' ? 'e' : 'n');
        r[axis] = r3(q.ref[axis]! + (high ? (axis === 'x' ? q.ref.w : q.ref.d) - size : 0) + (r.src.shift === undefined ? 0 : num(r.src.shift, `${r.key} shift`, -50, 50)));
      }
    }
  }
  const lost = rooms.filter(r => r.x === undefined || r.y === undefined);
  if (lost.length) fail('invalid_input', `${lost.map(r => r.key).join(', ')}: the relations go in a circle, so their place is not known`);
  if (!given) {
    const dx = origin[0] + outer - Math.min(...rooms.map(r => r.x!)), dy = origin[1] + outer - Math.min(...rooms.map(r => r.y!));
    for (const r of rooms) { r.x = r3(r.x! + dx); r.y = r3(r.y! + dy); }
  }
  for (const r of rooms) r.poly = r.poly.map(p => [r3(p[0] + r.x!), r3(p[1] + r.y!)]);
}

const inPoly = (p: P2, poly: P2[]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
};
/** The middles of the cells that all the corners cut the plane into. */
function cells(polys: P2[][]): { p: P2; area: number; w: number; h: number }[] {
  const cut = (k: 0 | 1) => [...new Set(polys.flat().map(p => p[k]))].sort((a, b) => a - b);
  const xs = cut(0), ys = cut(1), out = [];
  for (let i = 1; i < xs.length; i++) for (let j = 1; j < ys.length; j++)
    out.push({ p: [(xs[i - 1] + xs[i]) / 2, (ys[j - 1] + ys[j]) / 2] as P2, area: (xs[i] - xs[i - 1]) * (ys[j] - ys[j - 1]), w: xs[i] - xs[i - 1], h: ys[j] - ys[j - 1] });
  return out;
}

function edgesOf(rooms: RoomIn[]): Edge[] {
  return rooms.flatMap(room => room.poly.map((a, i) => {
    const b = room.poly[(i + 1) % room.poly.length];
    const axis: 0 | 1 = Math.abs(a[1] - b[1]) < 1e-6 ? 0 : 1;
    // counter-clockwise: outwards is to the right of the way round
    const n: 1 | -1 = axis === 0 ? (b[0] > a[0] ? -1 : 1) : (b[1] > a[1] ? 1 : -1);
    return { room, i, axis, c: a[1 - axis], lo: Math.min(a[axis], b[axis]), hi: Math.max(a[axis], b[axis]), n, facing: (axis === 0 ? (n > 0 ? 'n' : 's') : (n > 0 ? 'e' : 'w')) as Compass };
  }));
}

/** Refuses a small step in what should be one straight face: a wall cannot be drawn straight through both. */
function checkSteps(edges: Edge[], outer: number) {
  for (const a of edges) for (const b of edges) {
    if (a.room === b.room || a.axis !== b.axis || a.n !== b.n) continue;
    const step = b.c - a.c, gap = Math.max(a.lo, b.lo) - Math.min(a.hi, b.hi);
    if (step > 0.001 && step < outer && gap >= -0.001 && gap <= SHARED)
      fail('invalid_input', `the ${a.facing} faces of ${a.room.key} (${mm(a.c)}) and ${b.room.key} (${mm(b.c)}) differ by ${mm(step)}, less than a wall: measure again, or give sizes that agree`);
  }
}

interface Piece { edge: Edge; seg: Seg; lo: number; hi: number; other?: RoomIn }

/** Each inner face cut where its neighbour changes, with the wall behind each piece. */
function piecesOf(rooms: RoomIn[], edges: Edge[], inner: number | undefined, outer: number): Piece[] {
  const out: Piece[] = [];
  for (const e of edges) {
    const facing = edges.filter(o => o.room !== e.room && o.axis === e.axis && o.n === -e.n && (o.c - e.c) * e.n > -0.001 && Math.min(e.hi, o.hi) - Math.max(e.lo, o.lo) > 0.001);
    const mine: Piece[] = [];
    const cuts = [...new Set([e.lo, e.hi, ...facing.flatMap(o => [o.lo, o.hi]).filter(v => v > e.lo && v < e.hi)])].sort((a, b) => a - b);
    for (let k = 1; k < cuts.length; k++) {
      const lo = cuts[k - 1], hi = cuts[k], mid = (lo + hi) / 2;
      const near = facing.filter(o => o.lo < mid && o.hi > mid).sort((a, b) => (a.c - b.c) * e.n)[0];
      const gap = near ? r3((near.c - e.c) * e.n) : Infinity;
      let t = outer, shared = false;
      if (near && gap <= SHARED + 1e-6) {
        const pair = `${e.room.key} and ${near.room.key}`;
        if (gap < 0.04) fail('invalid_input', `${pair} touch (${mm(gap)} between their inner faces): leave the wall's thickness between them`);
        const want = e.room.src.wall ?? near.room.src.wall ?? inner;
        if (want !== undefined && Math.abs(Number(want) - gap) > TOL) fail('invalid_input', `${pair}: their inner faces are ${mm(gap)} apart but the wall between them is ${mm(Number(want))}`);
        t = gap; shared = true;
      } else if (near && gap < 2 * outer - 1e-6) fail('invalid_input', `${e.room.key} and ${near.room.key}: ${mm(gap)} between them is too much for one wall and too little for two outer walls of ${mm(outer)}`);
      mine.push({ edge: e, lo, hi, other: shared ? near.room : undefined, seg: { axis: e.axis, c: r3(e.c + (e.n * t) / 2), lo, hi, t, outer: !shared } });
    }
    // where the wall between two neighbours meets this face there is no room opposite, but it is not outside
    for (const [k, p] of mine.entries()) {
      const a = mine[k - 1], b = mine[k + 1];
      if (!p.other && a?.other && b?.other && p.hi - p.lo <= SHARED + 0.001 && Math.abs(a.seg.t - b.seg.t) < 0.001) p.seg = { ...a.seg, lo: p.lo, hi: p.hi };
    }
    out.push(...mine);
  }
  return out;
}

/** Two thicknesses side by side put centre lines a few cm apart, so that an end can stop just short of the wall it
 *  should meet: the end goes on to it, and that wall out to the end, unless that would take one through a room. */
function join(walls: Seg[], clear: (s: Seg, end: number, to: number) => boolean) {
  const on = (v: Seg, along: number, across: number) => Math.abs(v.c - along) <= 0.001 && across >= v.lo - 0.001 && across <= v.hi + 0.001;
  const reach = (s: Seg, to: number) => {
    if (to < s.lo && clear(s, s.lo, to)) { s.lo = to; return true; }
    if (to > s.hi && clear(s, s.hi, to)) { s.hi = to; return true; }
    return false;
  };
  for (let pass = 0, moved = true; moved && pass < 4; pass++) {
    moved = false;
    for (const s of walls) for (const end of ['lo', 'hi'] as const) {
      const across = walls.filter(v => v.axis !== s.axis);
      if (across.some(v => on(v, s[end], s.c))) continue;
      const off = (v: Seg) => Math.hypot(v.c - s[end], Math.max(0, v.lo - s.c, s.c - v.hi));
      for (const v of across.filter(v => off(v) <= NEAR).sort((a, b) => off(a) - off(b))) {
        const before = s[end];
        if (Math.abs(v.c - s[end]) > 0.001) {
          if (!clear(s, s[end], v.c)) continue;
          s[end] = v.c;
        }
        const reached = reach(v, s.c);
        if (s[end] !== before || reached) { moved = true; break; }
      }
    }
  }
}

/** The pieces as walls: collinear ones joined, and each end taken to the centre line of the wall it meets. */
function wallsOf(pieces: Piece[], rooms: RoomIn[]): Seg[] {
  const sorted = pieces.map(p => ({ ...p.seg })).sort((a, b) => a.axis - b.axis || Number(b.outer) - Number(a.outer) || a.c - b.c || a.t - b.t || a.lo - b.lo);
  const raw: Seg[] = [];
  for (const s of sorted) {
    const last = raw[raw.length - 1];
    if (last && last.axis === s.axis && last.outer === s.outer && Math.abs(last.c - s.c) < 0.001 && Math.abs(last.t - s.t) < 0.001 && s.lo - last.hi <= SHARED + 0.001) last.hi = Math.max(last.hi, s.hi);
    else raw.push(s);
  }
  // an end at a face goes on to the centre line of the wall behind the next face, however thick the two are
  const thickest = Math.max(...raw.map(s => s.t));
  /** May `s` be drawn on from `end` to `to`? Not through a room. */
  const clear = (s: Seg, end: number, to: number) => !inRoom(boxOf(s, Math.min(end, to), Math.max(end, to)), rooms);
  const walls = raw.map(s => {
    const meets = (end: number) => raw.filter(v => v.axis !== s.axis && Math.abs(v.c - end) <= v.t / 2 + 0.001 && s.c >= v.lo - s.t / 2 - thickest && s.c <= v.hi + s.t / 2 + thickest && clear(s, end, v.c)).map(v => v.c);
    const lo = meets(s.lo), hi = meets(s.hi);   // an outside corner reaches out to the crossing wall, an inside one stops short at it
    return { ...s, lo: r3(lo.length ? Math.min(...lo) : s.lo), hi: r3(hi.length ? Math.max(...hi) : s.hi) };
  });
  join(walls, clear);
  // two walls must not lie on each other: of one thickness they are one wall, else the second starts where the first ends
  const whole: Seg[] = [];
  for (const s of [...walls].sort((a, b) => a.axis - b.axis || a.c - b.c || a.lo - b.lo)) {
    const last = whole[whole.length - 1];
    if (!last || last.axis !== s.axis || Math.abs(last.c - s.c) > 0.001 || s.lo >= last.hi - 0.001) whole.push(s);
    else if (Math.abs(last.t - s.t) < 0.001) { last.hi = Math.max(last.hi, s.hi); last.outer ||= s.outer; }
    else if (s.hi > last.hi + 0.001) whole.push({ ...s, lo: last.hi });
  }
  return whole;
}

/** Where two walls cross (four rooms at one corner) one of them is cut, so that they join: the east-west one, unless a
 *  door or window of it is in the way. The openings are moved to the pieces. */
function cutCrossings(walls: Seg[], holes: Hole[]): Seg[] {
  const cuts = walls.map(() => [] as number[]);
  const open = (i: number, at: number) => !holes.some(h => h.wall === i && at > h.from + 0.001 && at < h.to - 0.001);
  walls.forEach((s, i) => walls.forEach((v, k) => {
    if (s.axis !== 0 || v.axis !== 1 || !(v.c > s.lo + 0.001 && v.c < s.hi - 0.001 && s.c > v.lo + 0.001 && s.c < v.hi - 0.001)) return;
    if (open(i, v.c)) cuts[i].push(v.c); else if (open(k, s.c)) cuts[k].push(s.c);
  }));
  const out: Seg[] = [], first: number[] = [];
  walls.forEach((s, i) => {
    first.push(out.length);
    const ends = [s.lo, ...[...new Set(cuts[i])].sort((a, b) => a - b), s.hi];
    ends.slice(1).forEach((hi, k) => out.push({ ...s, lo: ends[k], hi }));
  });
  for (const h of holes) {
    let at = first[h.wall];
    while (at + 1 < (first[h.wall + 1] ?? out.length) && out[at].hi < h.to - TOL) at++;
    h.wall = at;
  }
  return out;
}

/** Does the box [x0, y0, x1, y1] reach into one of the rooms? */
function inRoom(box: number[], rooms: RoomIn[]): boolean {
  const [x0, y0, x1, y1] = [box[0] + 0.001, box[1] + 0.001, box[2] - 0.001, box[3] - 0.001];   // touching is not reaching in
  if (x1 <= x0 || y1 <= y0) return false;
  return cells([...rooms.map(r => r.poly), [[x0, y0], [x1, y1]] as P2[]]).some(c =>
    c.p[0] > x0 && c.p[0] < x1 && c.p[1] > y0 && c.p[1] < y1 && rooms.some(r => inPoly(c.p, r.poly)));
}
const boxOf = (w: Seg, lo: number, hi: number): number[] => (w.axis === 0 ? [lo, w.c - w.t / 2, hi, w.c + w.t / 2] : [w.c - w.t / 2, lo, w.c + w.t / 2, hi]);

/** A wall runs on half its thickness past both ends, so that corners close. Where that would stand in a room (a thick
 *  wall ending on a thinner one) it must not: the wall is drawn with `extend: false`. Its other end's corner is then
 *  usually closed by the wall it meets there; where it is not, the wall is drawn in two, and only one part runs on. */
function ends(walls: Seg[], rooms: RoomIn[], holes: Hole[]): { seg: Seg; lo: number; hi: number; extend: boolean; wall: number }[] {
  const bad = walls.map(w => [inRoom(boxOf(w, w.lo - w.t / 2, w.lo), rooms), inRoom(boxOf(w, w.hi, w.hi + w.t / 2), rooms)]);
  const solid = walls.map((w, i) => boxOf(w, w.lo - (bad[i][0] || bad[i][1] ? 0 : w.t / 2), w.hi + (bad[i][0] || bad[i][1] ? 0 : w.t / 2)));
  const covered = (box: number[], not: number) => cells([...solid, box].map(b => [[b[0], b[1]], [b[2], b[3]]] as P2[])).every(c =>
    !(c.p[0] > box[0] && c.p[0] < box[2] && c.p[1] > box[1] && c.p[1] < box[3])
    || solid.some((b, i) => i !== not && c.p[0] > b[0] && c.p[0] < b[2] && c.p[1] > b[1] && c.p[1] < b[3]));
  return walls.flatMap((w, i) => {
    const whole = [{ seg: w, lo: w.lo, hi: w.hi, extend: !bad[i][0] && !bad[i][1], wall: i }];
    if (bad[i][0] === bad[i][1]) return whole;
    const low = !bad[i][0];                                   // the end that may, and here must, run on
    if (covered(low ? boxOf(w, w.lo - w.t / 2, w.lo) : boxOf(w, w.hi, w.hi + w.t / 2), i)) return whole;
    // cut where there is no door or window, so that the part at the bad end stops flush
    const gaps = holes.filter(h => h.wall === i);
    const free = (at: number) => at > w.lo + 0.05 && at < w.hi - 0.05 && gaps.every(h => at <= h.from - 0.001 || at >= h.to + 0.001)
      && !inRoom(low ? boxOf(w, at, at + w.t / 2) : boxOf(w, at - w.t / 2, at), rooms);   // the part that runs on must not reach a room past the cut
    const tries = [w.lo + w.t * 1.5, w.hi - w.t * 1.5, w.lo + w.t / 2, w.hi - w.t / 2, (w.lo + w.hi) / 2, ...gaps.flatMap(h => [h.from - 0.01, h.to + 0.01])].map(r3).filter(free);
    const at = tries.sort((a, b) => Math.abs(a - (low ? w.lo : w.hi)) - Math.abs(b - (low ? w.lo : w.hi)))[0];
    if (at === undefined) return whole;
    return [{ seg: w, lo: w.lo, hi: at, extend: low, wall: i }, { seg: w, lo: at, hi: w.hi, extend: !low, wall: i }];
  });
}

/** A room's outline on the centre lines of the walls behind its faces, the way room outlines are drawn. It is worked
 *  out here rather than found from the walls, so that a few cm step between two thicknesses cannot upset it. */
function outlineOnWalls(room: RoomIn, edges: Edge[], pieces: Piece[], walls: Seg[]): P2[] {
  const run = edges.filter(e => e.room === room).flatMap(e => {
    const a = room.poly[e.i], b = room.poly[(e.i + 1) % room.poly.length], up = b[e.axis] > a[e.axis];
    const own = pieces.filter(p => p.edge === e).sort((p, q) => (up ? p.lo - q.lo : q.lo - p.lo));
    return own.map(p => ({ axis: e.axis, c: p.seg.c, from: up ? p.lo : p.hi }));
  });
  const out: P2[] = [];
  const at = (axis: 0 | 1, along: number, across: number): P2 => (axis === 0 ? [r3(along), r3(across)] : [r3(across), r3(along)]);
  run.forEach((s, i) => {
    const before = run[(i + run.length - 1) % run.length];
    if (before.axis !== s.axis) out.push(at(s.axis, before.c, s.c));
    else if (Math.abs(before.c - s.c) > 0.001) {
      // a step between two walls: it lies on the crossing wall there, when there is one
      const cross = walls.find(w => w.axis !== s.axis && Math.abs(w.c - s.from) <= w.t / 2 + 0.001 && w.lo <= Math.max(s.c, before.c) && w.hi >= Math.min(s.c, before.c))?.c ?? s.from;
      out.push(at(s.axis, cross, before.c), at(s.axis, cross, s.c));
    }
  });
  return out;
}

interface Hole { wall: number; from: number; to: number; op: Record<string, any>; rooms: string[]; given: Set<string>; label: string }

function openingsOf(rooms: RoomIn[], edges: Edge[], pieces: Piece[], walls: Seg[]): Hole[] {
  const holes: Hole[] = [];
  for (const room of rooms) {
    const list = room.src.openings ?? [];
    if (!Array.isArray(list)) fail('invalid_input', `${room.key}: openings is a list`);
    for (const [k, raw] of (list as unknown[]).entries()) {
      const what = `${room.key} opening ${k + 1}`;
      const o = obj(raw, what, OPENING_KEYS);
      if (!['door', 'window', 'open'].includes(o.kind)) fail('invalid_input', `${what}: kind is door, window or open`);
      const mine = edges.filter(e => e.room === room);
      let edge: Edge;
      if (o.edge !== undefined) edge = mine[num(o.edge, `${what} edge`, 0, mine.length - 1)] ?? fail('invalid_input', `${what}: edge is a whole number from 0`);
      else {
        const hit = mine.filter(e => e.facing === o.wall);
        if (hit.length !== 1) fail('invalid_input', hit.length ? `${what}: ${room.key} has ${hit.length} ${o.wall} walls: give edge (${hit.map(e => `${e.i}: ${mm(e.hi - e.lo)}`).join(', ')})` : `${what}: wall is n, s, e or w`);
        edge = hit[0];
      }
      if (o.at === undefined || o.width === undefined) fail('invalid_input', `${what} needs at (from the wall's ${edge.axis === 0 ? 'west' : 'south'} inner corner to its near side) and width`);
      const at = num(o.at, `${what} at`, 0, 100), width = num(o.width, `${what} width`, 0.2, 20), len = r3(edge.hi - edge.lo);
      if (at + width > len + TOL) fail('invalid_input', `${what}: ${mm(at)} + ${mm(width)} = ${mm(at + width)} but the ${edge.facing} wall of ${room.key} is ${mm(len)}`);
      const from = r3(edge.lo + at), to = r3(from + width);
      const piece = pieces.find(p => p.edge === edge && from >= p.lo - TOL && to <= p.hi + TOL)
        ?? fail('invalid_input', `${what}: ${mm(at)} to ${mm(at + width)} runs past where the wall behind it changes (${pieces.filter(p => p.edge === edge).map(p => `${mm(p.lo - edge.lo)}-${mm(p.hi - edge.lo)} ${p.other ? 'to ' + p.other.key : 'outer'}`).join(', ')})`);
      const wall = walls.findIndex(w => w.axis === edge.axis && Math.abs(w.c - piece.seg.c) < 0.001 && w.lo <= from + TOL && w.hi >= to - TOL);
      const given = new Set(['width', ...(o.sill !== undefined ? ['sill'] : []), ...(o.head !== undefined ? ['height'] : [])]);
      const op: Record<string, any> = { kind: o.kind, width: r3(width), ...(o.sill !== undefined ? { sill: num(o.sill, `${what} sill`, 0, 5) } : {}), ...(o.head !== undefined ? { head: num(o.head, `${what} head`, 0.1, 6) } : {}) };
      const door: Record<string, any> = {};
      if (o.kind === 'door') {
        if (o.name !== undefined) door.name = String(o.name);
        if (o.hinge !== undefined) {
          const sides = edge.axis === 0 ? ['w', 'e'] : ['s', 'n'];
          if (!sides.includes(o.hinge)) fail('invalid_input', `${what}: hinge on a ${edge.facing} wall is ${sides.join(' or ')}`);
          door.hinge = o.hinge;
        }
        if (o.swing !== undefined) {
          if (o.swing !== 'in' && o.swing !== 'out') fail('invalid_input', `${what}: swing is in or out (of ${room.key})`);
          door.opens = o.swing === 'out' ? edge.facing : OPPOSITE[edge.facing];
        }
      } else if (o.hinge !== undefined || o.swing !== undefined || o.name !== undefined) fail('invalid_input', `${what}: hinge, swing and name are a door's`);
      const same = holes.find(h => h.wall === wall && Math.min(h.to, to) - Math.max(h.from, from) > TOL);
      if (same) {
        const both = `${same.rooms[0]} puts it at ${mm(same.from - walls[wall].lo)}-${mm(same.to - walls[wall].lo)} along the wall, ${room.key} at ${mm(from - walls[wall].lo)}-${mm(to - walls[wall].lo)}`;
        if (same.rooms.includes(room.key) || Math.abs(same.from - from) > TOL || Math.abs(same.to - to) > TOL || same.op.kind !== op.kind) fail('invalid_input', `${what}: two openings overlap or disagree: ${both}`);
        for (const key of ['sill', 'head'] as const) {
          if (op[key] !== undefined && same.op[key] !== undefined && Math.abs(op[key] - same.op[key]) > TOL) fail('invalid_input', `${what}: ${key} ${mm(op[key])} here but ${mm(same.op[key])} seen from ${same.rooms[0]}`);
          if (op[key] !== undefined) same.op[key] = op[key];
        }
        for (const [key, value] of Object.entries(door)) {
          if (same.op.door?.[key] !== undefined && same.op.door[key] !== value) fail('invalid_input', `${what}: door ${key} ${value} here but ${same.op.door[key]} seen from ${same.rooms[0]}`);
          same.op.door = { ...same.op.door, [key]: value };
        }
        given.forEach(g => same.given.add(g));
        same.rooms.push(room.key);
        continue;
      }
      if (Object.keys(door).length) op.door = door;
      holes.push({ wall, from, to, op, rooms: [room.key], given, label: `${room.key} (${edge.facing} wall, ${mm(at)} from the corner)` });
    }
  }
  return holes;
}

function plan(text: string, v: Values): RecipePlan {
  const ctx = readHouse(text);
  const rooms = roomsIn(v.rooms);
  const inner: number | undefined = v.inner, outer: number = v.outer ?? OUTER;
  const origin = String(v.origin).split(',').map(Number);
  if (origin.length !== 2 || !origin.every(Number.isFinite)) fail('invalid_input', '--origin is x,y of the outer south-west corner');
  const floor = ctx.house.floors.find(f => f.id === v.floor);
  if (floor && (floor.walls.length || floor.rooms.length)) fail('impossible', `floor ${v.floor} has ${floor.walls.length} wall(s) and ${floor.rooms.length} room(s): the import makes a whole floor. Give --floor a new or empty floor`,
    ctx.house.floors.map(f => ({ floor: f.id, walls: f.walls.length })));
  if (!floor && !/^[A-Za-z][\w-]{0,40}$/.test(v.floor)) fail('invalid_input', `--floor '${v.floor}' is a letter, then letters, digits, _ or -`);
  if (floor && v.height !== undefined && Math.abs(floor.height - v.height) > TOL) fail('invalid_input', `--height ${mm(v.height)} but floor ${v.floor} is ${mm(floor.height)} high`);

  place(rooms, inner ?? INNER, origin as P2, outer);
  for (const c of cells(rooms.map(r => r.poly))) {
    const hit = rooms.filter(r => inPoly(c.p, r.poly));
    if (hit.length > 1) fail('invalid_input', `${hit[0].key} and ${hit[1].key} overlap by ${mm(c.w)} x ${mm(c.h)} at ${r3(c.p[0])}, ${r3(c.p[1])}`);
  }
  const edges = edgesOf(rooms);
  checkSteps(edges, outer);
  const pieces = piecesOf(rooms, edges, inner, outer);
  const walls = wallsOf(pieces, rooms);
  const xs = walls.filter(w => w.axis === 1).flatMap(w => [w.c - w.t / 2, w.c + w.t / 2]), ys = walls.filter(w => w.axis === 0).flatMap(w => [w.c - w.t / 2, w.c + w.t / 2]);
  const size = { width: r3(Math.max(...xs) - Math.min(...xs)), depth: r3(Math.max(...ys) - Math.min(...ys)) };
  for (const k of ['width', 'depth'] as const) {
    const given: number | undefined = v[`overall-${k}`];
    if (given !== undefined && Math.abs(given - size[k]) > 0.02)
      fail('invalid_input', `the measurements contradict each other: the rooms and walls add up to ${mm(size[k])} ${k} outside, --overall-${k} is ${mm(given)} (${mm(Math.abs(given - size[k]))} apart)`);
  }
  const holes = openingsOf(rooms, edges, pieces, walls);

  const measured = v.measured === 'yes';
  const thick = measured && inner !== undefined && v.outer !== undefined;
  const ops: Record<string, unknown>[] = [], marks: Record<string, unknown>[] = [], about: Record<number, string> = {};
  const mark = (alias: string, sure: string[], rest: string[]) => {
    if (sure.length) marks.push({ op: 'confirm', id: '@' + alias, quantities: sure, provenance: 'measured' });
    if (rest.length) marks.push({ op: 'guess', id: '@' + alias, quantities: rest });
  };
  if (!floor) ops.push({ op: 'floor.add', id: v.floor, height: v.height ?? HEIGHT });
  const drawn = ends(cutCrossings(walls, holes), rooms, holes);
  drawn.forEach((d, i) => {
    const w = d.seg;
    const from: P2 = w.axis === 0 ? [d.lo, w.c] : [w.c, d.lo], to: P2 = w.axis === 0 ? [d.hi, w.c] : [w.c, d.hi];
    ops.push({ op: 'wall.add', floor: v.floor, from, to, thickness: r3(w.t), ...(w.outer ? { outer: true } : {}), ...(d.extend ? {} : { extend: false }), as: `w${i}` });
    // where a wall lies and how long it is follow from the room sizes and the thicknesses: sure only if both were measured
    const thickSure = measured && (w.outer ? v.outer !== undefined : inner !== undefined);
    const sure = [...(thick ? ['length', 'position'] : []), ...(thickSure ? ['thickness'] : [])];
    mark(`w${i}`, sure, ['length', 'position', 'thickness'].filter(q => !sure.includes(q)));
  });
  holes.forEach((h, i) => {
    const on = drawn.findIndex(d => d.wall === h.wall && d.lo <= h.from + TOL && d.hi >= h.to - TOL);
    const what = `the ${h.op.kind} of ${h.label}`;
    if (on < 0) fail('impossible', `${what} runs across the place where two walls meet behind it. Move it away from the corner or check the sizes`);
    about[ops.length] = what;
    ops.push({ op: 'opening.add', wall: `@w${on}`, from_start: r3(h.from - drawn[on].lo), ...h.op, as: `o${i}` });
    const has = ['width', 'offset', ...(h.op.kind === 'window' ? ['sill'] : []), 'height'];
    const sure = measured ? has.filter(q => (q === 'offset' ? thick : h.given.has(q))) : [];
    mark(`o${i}`, sure, has.filter(q => !sure.includes(q)));
  });
  rooms.forEach((r, i) => {
    const ring = outlineOnWalls(r, edges, pieces, walls), xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    const shape = ring.length === 4 ? { rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] } : { points: ring };
    ops.push({ op: 'room.add', floor: v.floor, key: r.key, name: r.name, ...shape, ...(r.src.material !== undefined ? { material: String(r.src.material) } : {}), as: `r${i}` });
    mark(`r${i}`, thick ? ['size'] : [], thick ? [] : ['size']);
  });
  ops.push(...marks);
  return {
    recipe: 'measured-floor', ops: ops as any, about,
    creates: [...(floor ? [] : [`floor ${v.floor}`]), `${drawn.filter(d => d.seg.outer).length} outer and ${drawn.filter(d => !d.seg.outer).length} inner walls`,
      ...rooms.map(r => `room ${r.key}, ${r3(r.w)} x ${r3(r.d)} m inside`), `${holes.length} opening(s)`],
    notes: {
      floor: v.floor, outside: size,
      rooms: rooms.map(r => ({ room: r.key, inner: [r3(r.w), r3(r.d)], at: [r.x, r.y] })),
      thickness: { inner: inner ?? `${INNER} assumed (or the gap between placed rooms)`, outer: v.outer ?? `${OUTER} assumed` },
      certainty: measured ? (thick ? 'confirmed where you gave the value; the rest guessed' : 'sizes you gave are confirmed; wall lengths, places and room sizes depend on an assumed thickness, so guessed (give --inner and --outer)')
        : 'all guessed: add --measured yes only when these values were measured',
    },
  };
}

export const measuredFloor: Recipe = {
  name: 'measured-floor',
  summary: "one floor's walls, rooms, doors and windows from measured rooms; shared walls become one, contradictions are refused",
  params: [
    { name: 'rooms', type: 'json', required: true, help: 'JSON list of rooms: {name, width, depth | outline [[x,y]...], east_of|west_of|north_of|south_of <room key> | at [x,y], align n|s|e|w, shift, wall (thickness to that neighbour), material, openings [{kind door|window|open, wall n|s|e|w | edge, at (from the west or south inner corner), width, sill, head, hinge, swing in|out, name}]}' },
    { name: 'floor', type: 'text', default: 'ground', help: 'the floor to make; it is added when the house has none of that id, else it must be empty' },
    { name: 'height', type: 'length', unit: 'm', min: 1.8, max: 6, help: 'floor height for a new floor (2.5 when left out)' },
    { name: 'inner', type: 'length', unit: 'm', min: 0.04, max: 0.6, help: 'inner wall thickness (0.12 when left out)' },
    { name: 'outer', type: 'length', unit: 'm', min: 0.05, max: 0.6, help: 'outer wall thickness (0.3 when left out)' },
    { name: 'overall-width', type: 'length', unit: 'm', min: 0.5, max: 200, help: 'outside width measured east-west: checked, not used' },
    { name: 'overall-depth', type: 'length', unit: 'm', min: 0.5, max: 200, help: 'outside depth measured north-south: checked, not used' },
    { name: 'origin', type: 'text', default: '0,0', help: 'x,y of the outer south-west corner (not used when rooms have at)' },
    { name: 'measured', type: 'choice', choices: ['yes', 'no'], default: 'no', help: 'yes only when the values were measured: they are then marked confirmed' },
  ],
  prerequisites: ['the floor is new or has no walls and rooms', 'rooms with square corners', 'measurements that agree within 5 mm'],
  creates: ['floor.add when needed', 'wall.add, opening.add, room.add (room outlines on the wall centre lines)', 'confirm or guess marks'],
  plan,
};
