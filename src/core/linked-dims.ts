// Associative dimensions (B3, #227): saved dimensions whose ends name walls, openings and rooms by their
// durable ids (D5), so they re-measure when the geometry moves. A floor's `dimensions:` block holds them:
//
//   dimensions:
//     linked:
//       - {id: d1, a: {wall: w-front, end: start, face: outer}, b: {opening: o-win, edge: start}, offset: 0.6}
//       - {id: d2, a: {room: hall, side: w}, b: {room: hall, side: e}, offset: -0.4, text: "clear width"}
//
// A reference is a point or a line:
//   {wall, end: start|end [, face]}   the wall's end (past its half-thickness run-on), on its centre line or a face: a point
//   {wall, face}                      a face of the wall (n|s|e|w, left|right of from→to, inner|outer with `out`): a line
//   {opening, edge: start|end|centre} an opening's edge on its wall's centre line (start: nearer the wall's `from`): a point
//   {room, side: n|s|e|w}             a side of the room's extent (room key or id): a line
// The measured direction is the first line's normal (a face or a side), else the first point's wall. The
// figure is the distance between the two ends along it. A reference that no longer resolves (a deleted wall
// or opening, a room gone, an id on two entries) leaves the dimension broken: kept in the file, listed by
// `home-studio dimensions`, drawn dashed in red with "?", never moved onto something else or dropped.
// Pure: reads the raw file only for ids, the normalized floor for geometry.
import type { Floor, P2, Side, Wall } from './spec.ts';
import { findStable } from './stable-ids.ts';
import { roomGeometry } from '../geom/room-geometry.ts';

export type WallFace = Side | 'left' | 'right' | 'inner' | 'outer';
export type DimRef =
  | { wall: string; end?: 'start' | 'end'; face?: WallFace }
  | { opening: string; edge: 'start' | 'end' | 'centre' }
  | { room: string; side: Side };
export interface LinkedDimDef { id: string; a: DimRef; b: DimRef; offset: number; text?: string }
export interface LinkedDim extends LinkedDimDef {
  /** The measured length, metres; null when broken. */
  value: number | null;
  /** The two measured ends on the floor, metres (the dimension line runs between them, `offset` to the left). */
  p?: [P2, P2];
  /** A broken dimension: why, and the end that still resolves (to draw it where it was). */
  broken?: string;
  anchor?: { at: P2; dir: P2 };
  /** Walls (src) whose openings it measures. */
  walls: string[];
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const SIDES: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const FACES = new Set(['n', 's', 'e', 'w', 'left', 'right', 'inner', 'outer']);
export const DIM_ID_RE = /^[A-Za-z][\w-]{0,40}$/;

/** Check one reference as written; `fail(msg)` throws. */
export function dimRefRaw(v: unknown, where: string, fail: (m: string) => never): DimRef {
  if (!isObj(v)) fail(`${where} is {wall, end|face}, {opening, edge} or {room, side}`);
  const str = (x: unknown, f: string) => { if (typeof x !== 'string' || !x) fail(`${where}.${f} is an id`); return x as string; };
  const only = (keys: string[]) => { for (const k of Object.keys(v)) if (!keys.includes(k)) fail(`${where}.${k}: use ${keys.join(', ')}`); };
  if ('wall' in v) {
    only(['wall', 'end', 'face']);
    const r: DimRef = { wall: str(v.wall, 'wall') };
    if (v.end !== undefined) { if (v.end !== 'start' && v.end !== 'end') fail(`${where}.end is start or end`); r.end = v.end; }
    if (v.face !== undefined) { if (!FACES.has(v.face)) fail(`${where}.face is n, s, e, w, left, right, inner or outer`); r.face = v.face; }
    if (!r.end && !r.face) fail(`${where}: give the wall's end (start|end) or face`);
    return r;
  }
  if ('opening' in v) {
    only(['opening', 'edge']);
    if (!['start', 'end', 'centre'].includes(v.edge)) fail(`${where}.edge is start, end or centre`);
    return { opening: str(v.opening, 'opening'), edge: v.edge };
  }
  if ('room' in v) {
    only(['room', 'side']);
    if (!SIDES[v.side as Side]) fail(`${where}.side is n, s, e or w`);
    return { room: str(v.room, 'room'), side: v.side };
  }
  return fail(`${where} is {wall, end|face}, {opening, edge} or {room, side}`);
}

/** Check a floor's `dimensions.linked` list as written. */
export function linkedRaw(v: unknown, fail: (m: string) => never): LinkedDimDef[] {
  if (!Array.isArray(v)) fail('dimensions.linked is a list of {id, a, b, offset, text}');
  const seen = new Set<string>();
  return v.map((d: unknown, i: number) => {
    const where = `dimensions.linked[${i}]`;
    if (!isObj(d)) fail(`${where} is {id, a, b, offset, text}`);
    for (const k of Object.keys(d)) if (!['id', 'a', 'b', 'offset', 'text'].includes(k)) fail(`${where}.${k}: use id, a, b, offset or text`);
    if (typeof d.id !== 'string' || !DIM_ID_RE.test(d.id)) fail(`${where}.id: a letter, then letters, digits, _ or -`);
    if (seen.has(d.id)) fail(`${where}: the id '${d.id}' is used twice`);
    seen.add(d.id);
    const out: LinkedDimDef = { id: d.id, a: dimRefRaw(d.a, `${where}.a`, fail), b: dimRefRaw(d.b, `${where}.b`, fail), offset: 0 };
    if (d.offset !== undefined) { if (typeof d.offset !== 'number' || !Number.isFinite(d.offset)) fail(`${where}.offset is a number (metres, + left of a→b)`); out.offset = d.offset; }
    if (d.text !== undefined && d.text !== null) { if (typeof d.text !== 'string') fail(`${where}.text is text`); out.text = d.text; }
    return out;
  });
}

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: P2, b: P2, k = 1): P2 => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const unit = (a: P2): P2 => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

/** What a reference resolves to: a point (with the wall's direction) or a line (with its normal). */
type Resolved = { at: P2; u?: P2; n?: P2; wall?: string };
class Broken extends Error {}

/** A wall's centre line as built: from, to, thickness, run-on at each end. */
function wallLine(w: Wall, rawWall: any): { from: P2; to: P2; t: number; ext: number } {
  let from: P2, to: P2, t: number;
  if (w.line) { from = w.line[0]; to = w.line[1]; t = w.line[2]; }
  else {
    const a = (w.angle ?? 0) * Math.PI / 180, L = w.length ?? 0;
    from = w.origin!; to = [from[0] + Math.cos(a) * L, from[1] + Math.sin(a) * L]; t = w.thickness ?? 0;
  }
  const ext = isObj(rawWall) && rawWall.extend === false ? 0 : t / 2;
  return { from, to, t, ext };
}

/** Each saved dimension of floor `f` (raw floor index `fi`) measured on the floor as it is now. */
export function resolveLinked(raw: any, fi: number, f: Floor, defs: LinkedDimDef[], defaults: { door_width: number; window_width: number }): LinkedDim[] {
  const rawFloor = raw.floors[fi];
  const hitOn = (id: string, kind: 'wall' | 'opening' | 'room') => {
    let h;
    try { h = findStable(raw, id, kind); } catch (e) { throw new Broken((e as Error).message); }
    if (!h) return null;
    if (h.fi !== fi) throw new Broken(`${kind} '${id}' is on floor ${raw.floors[h.fi]?.id}`);
    return h;
  };
  let mid: P2 | null = null;
  const centre = (): P2 => mid ??= [
    (Math.min(...f.walls.map((w) => w.rect[0])) + Math.max(...f.walls.map((w) => w.rect[2]))) / 2,
    (Math.min(...f.walls.map((w) => w.rect[1])) + Math.max(...f.walls.map((w) => w.rect[3]))) / 2];
  const one = (r: DimRef): Resolved => {
    if ('wall' in r) {
      const h = hitOn(r.wall, 'wall');
      if (!h) throw new Broken(`wall '${r.wall}' is gone`);
      const w = f.walls[h.wi!], L = wallLine(w, rawFloor.walls[h.wi!]);
      const u = unit(sub(L.to, L.from)), left: P2 = [-u[1], u[0]];
      let n: P2 | undefined;
      if (r.face) {
        if (r.face === 'inner' || r.face === 'outer') {
          // the outside: the wall's `out`, else away from the middle of the floor's walls
          const mid: P2 = [(L.from[0] + L.to[0]) / 2, (L.from[1] + L.to[1]) / 2], c = centre();
          const outN: P2 = w.out ? SIDES[w.out] : dot(sub(mid, c), left) >= 0 ? left : [-left[0], -left[1]];
          n = r.face === 'outer' ? outN : [-outN[0], -outN[1]];
        } else n = r.face === 'left' ? left : r.face === 'right' ? [-left[0], -left[1]] : SIDES[r.face];
        const face = r.face;
        if (Math.abs(dot(n, left)) < 0.9) throw new Broken(`wall '${r.wall}' has no ${face} face`);
        n = dot(n, left) > 0 ? left : [-left[0], -left[1]];
      }
      const base: P2 = r.end === 'start' ? add(L.from, u, -L.ext) : r.end === 'end' ? add(L.to, u, L.ext) : [(L.from[0] + L.to[0]) / 2, (L.from[1] + L.to[1]) / 2];
      const at = n ? add(base, n, L.t / 2) : base;
      return r.end ? { at, u } : { at, n };
    }
    if ('opening' in r) {
      const h = hitOn(r.opening, 'opening');
      if (!h) throw new Broken(`opening '${r.opening}' is gone`);
      const w = f.walls[h.wi!], L = wallLine(w, rawFloor.walls[h.wi!]), o = rawFloor.walls[h.wi!].openings[h.j!];
      const width = Array.isArray(o?.points) ? Math.max(...o.points.map((p: any) => +p[0]))
        : typeof o?.width === 'number' ? o.width : (o?.type ?? 'window') === 'door' ? defaults.door_width : defaults.window_width;
      const u = unit(sub(L.to, L.from)), s = +o.offset + (r.edge === 'start' ? 0 : r.edge === 'end' ? width : width / 2);
      return { at: add(L.from, u, s), u, wall: w.src };
    }
    let room = f.rooms.find((x) => x.key === r.room);
    if (!room) { const h = hitOn(r.room, 'room'); room = h ? f.rooms[h.ri!] : undefined; }
    if (!room) throw new Broken(`room '${r.room}' is gone`);
    const b = roomGeometry(room).bounds;
    const at: P2 = r.side === 'n' ? [(b[0] + b[2]) / 2, b[3]] : r.side === 's' ? [(b[0] + b[2]) / 2, b[1]] : r.side === 'e' ? [b[2], (b[1] + b[3]) / 2] : [b[0], (b[1] + b[3]) / 2];
    return { at, n: SIDES[r.side] };
  };
  return defs.map((d) => {
    const walls: string[] = [];
    let A: Resolved | null = null, B: Resolved | null = null, why = '';
    try { A = one(d.a); } catch (e) { if (!(e instanceof Broken)) throw e; why = `a: ${e.message}`; }
    try { B = one(d.b); } catch (e) { if (!(e instanceof Broken)) throw e; why = why || `b: ${e.message}`; }
    for (const x of [A, B]) if (x?.wall) walls.push(x.wall);
    if (!A || !B) {
      const s = A ?? B;
      return { ...d, value: null, broken: why, walls, ...(s ? { anchor: { at: s.at, dir: s.u ?? (s.n ? [-s.n[1], s.n[0]] as P2 : [1, 0] as P2) } } : {}) };
    }
    const dir = A.n ?? B.n ?? A.u ?? B.u ?? unit(sub(B.at, A.at));
    const s = dot(sub(B.at, A.at), dir);
    // a line end sits at the foot of the other end; two points: the line runs from a along the direction
    const p: [P2, P2] = A.n && !B.n ? [add(B.at, dir, -s), B.at] : [A.at, add(A.at, dir, s)];
    return { ...d, value: Math.round(Math.abs(s) * 1e6) / 1e6, p, walls };
  });
}

/** A reference as text: "wall w-front end start (outer)", "opening o-win start", "room hall side w". */
export function refText(r: DimRef): string {
  if ('wall' in r) return `wall ${r.wall}${r.end ? ` ${r.end}` : ''}${r.face ? ` ${r.face} face` : ''}`;
  if ('opening' in r) return `opening ${r.opening} ${r.edge}`;
  return `room ${r.room} side ${r.side}`;
}
