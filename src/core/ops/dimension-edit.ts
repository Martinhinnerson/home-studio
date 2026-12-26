// Edit a measured span by typing its value (A1, #208): `dimension.edit` sets a wall's length, an opening's width,
// height, sill or offset from a wall end, a room side's length or a saved dimension (#227) to a value or an
// expression (src/core/length-expr.ts: "3.2 m + 40 cm", "+10 cm", "*2"), and makes the edits that get there:
//
//   wall length         the free end moves along the wall (wall.move-end): walls joined there and rooms follow
//   opening width       opening.set width, anchored at keep        height: the head (keep start) or sill (keep end) moves
//   opening sill        opening.set sill (the head stays)          offset (from: start|end): opening.move
//   room side           the side at the free end moves (room.move-side): its walls and the rooms along them follow
//   saved dimension     the free reference moves: a wall end along its wall (or the wall), a wall face or room side
//                       across, an opening along its wall
//
// keep: start (default) holds the span's start (a wall's `from`, a room side's west or south end, a saved dimension's
// a), end holds its end, centre moves both halves. One op: one undo step; constraints (#213) fix up after it in the
// same batch. preview: true writes nothing and lists what would change: walls, rooms, openings, saved dimensions and
// the constraints that would fix up. Refused: a bad expression, a wall made shorter than 10 cm, an opening pushed off
// its wall, a change a constraint or a confirmed measurement (#362) does not allow.
import { HouseDocument } from '../document.ts';
import * as ops from '../edit-ops.ts';
import { OpError, type OpeningT, type WallT } from '../edit-ops.ts';
import { evalLength } from '../length-expr.ts';
import { findStable } from '../stable-ids.ts';
import { roomRing, signedArea } from './room-follow.ts';
import { insideOrNull, insideSide } from '../../geom/room-inside.ts';
import { stairOf, wallOf } from '../constraints-links.ts';
import { constraintSnap, enforceConstraints, readConstraints, describeConstraint, type Constraint } from '../constraints.ts';
import { CertaintyError, certaintyGuard } from '../certainty.ts';
import type { DimRef } from '../linked-dims.ts';
import type { P2 } from '../spec.ts';

export const DIMENSION_EDIT_ROW = {
  op: 'dimension.edit',
  fields: ['wall', 'opening', 'room', 'floor', 'side', 'id', 'measure', 'from', 'value', 'keep', 'preview'],
  summary: 'set a measured span to value ("3.2 m + 40 cm", "+10 cm", "*2"): wall length; opening (measure width|height|sill|offset, from start|end); room side (n|e|s|w) length; saved dimension id. keep start|end|centre; preview lists what follows, writes nothing',
  example: '{"op":"dimension.edit","wall":"ground.walls[0]","value":"+20 cm","keep":"start"}',
};

export const MIN_WALL = 0.1;
const EPS = 0.0015;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const addv = (a: P2, b: P2, k = 1): P2 => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unit = (a: P2): P2 => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const SIDES: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

type Keep = 'start' | 'end' | 'centre';
type Helpers = { wall(v: unknown, field?: string): WallT; opening(v: unknown, field?: string): OpeningT };

/** A measured span: what it is, its value now, how to set it (returns the edits made). */
interface Span {
  label: string; measure: string; fi: number; signed?: boolean; min: number;
  /** the wall, opening, room or dimension itself: left out of the neighbours */
  self: { wall?: string; opening?: string; room?: string; dim?: string };
  current(doc: HouseDocument): number;
  apply(doc: HouseDocument, v: number, keep: Keep): Record<string, unknown>[];
}

function fail(m: string, field?: string): never { throw new OpError(m, field); }

const wallLine = (doc: HouseDocument, t: WallT): [P2, P2] => ops.line(doc.raw().floors[t.fi].walls[t.wi]);

/** Lengthens wall t by `by` at one end. One wall turning away there (a room's corner) moves across itself, so it
 *  keeps its direction and the walls beyond stretch (wall.move); otherwise the end itself moves (wall.move-end) and
 *  the walls ending there follow it. */
function growEnd(d: HouseDocument, t: WallT, end: 'from' | 'to', by: number): Record<string, unknown> {
  const walls: any[] = d.raw().floors[t.fi].walls ?? [];
  const [a, b] = wallLine(d, t), u = unit(sub(b, a)), out: P2 = end === 'to' ? u : [-u[0], -u[1]], at = end === 'to' ? b : a;
  const turning = walls.flatMap((w, wi) => {
    if (wi === t.wi) return [];
    const [p, q] = ops.line(w);
    if (dist(p, at) > 0.005 && dist(q, at) > 0.005) return [];
    const k = unit(sub(q, p));
    return [{ wi, n: [-k[1], k[0]] as P2, turns: Math.abs(dot(k, u)) < 0.999 }];
  });
  if (turning.length === 1 && turning[0].turns) {
    const { wi, n } = turning[0], s = by * dot(out, n);
    return { op: 'wall.move', wall: ops.wallSrc(d.raw(), { fi: t.fi, wi }), ...ops.moveWall(d, { fi: t.fi, wi }, [n[0] * s, n[1] * s]) };
  }
  return { op: 'wall.move-end', end, ...ops.moveWallEnd(d, t, end, addv(at, out, by)) };
}

function wallSpan(doc: HouseDocument, c: Record<string, unknown>, h: Helpers): Span {
  const t = h.wall(c.wall, 'wall');
  if (c.measure !== undefined && c.measure !== 'length') fail('a wall\'s measure is length', 'measure');
  const src = ops.wallSrc(doc.raw(), t);
  return {
    label: `${src} length`, measure: 'length', fi: t.fi, min: MIN_WALL, self: { wall: src },
    current: (d) => ops.wallLength(d, t),
    apply(d, v, keep) {
      const arc = ops.arcOfWall(d.raw().floors[t.fi].walls[t.wi]);
      if (arc) {                                       // a curved wall keeps its shape: its ends and its bulge grow alike
        const k = v / arc.length, by = dist(...wallLine(d, t)) * (k - 1), out: Record<string, unknown>[] = [];
        if (keep !== 'start') out.push(growEnd(d, t, 'from', keep === 'end' ? by : by / 2));
        if (keep !== 'end') out.push(growEnd(d, t, 'to', keep === 'start' ? by : by / 2));
        return [...out, { op: 'wall.set', ...ops.setWall(d, t, { bulge: Math.round(arc.bulge * k * 1e4) / 1e4 }) }];
      }
      const [a, b] = wallLine(d, t), L = dist(a, b);
      if (keep === 'start') return [growEnd(d, t, 'to', v - L)];
      if (keep === 'end') return [growEnd(d, t, 'from', v - L)];
      return [growEnd(d, t, 'from', (v - L) / 2), growEnd(d, t, 'to', v - dist(...wallLine(d, t)))];
    },
  };
}

function openingSpan(doc: HouseDocument, c: Record<string, unknown>, h: Helpers): Span {
  const t = h.opening(c.opening, 'opening');
  const measure = String(c.measure ?? 'width');
  const src = ops.openingSrc(doc.raw(), t);
  const raw0 = () => doc.raw().floors[t.fi].walls[t.wi].openings[t.j];
  const o0 = raw0(), kind = o0.type ?? 'window', poly = Array.isArray(o0.points);
  const get = (d: HouseDocument) => d.raw().floors[t.fi].walls[t.wi].openings[t.j];
  const heights = (d: HouseDocument) => {
    const f = d.house().floors[t.fi], o = get(d);
    const sill = typeof o.sill === 'number' ? o.sill : f.sill, head = typeof o.head === 'number' ? o.head : f.head;
    return { sill, head, door: isObj(o.door) && typeof o.door.height === 'number' ? o.door.height : f.door_height };
  };
  const base = { fi: t.fi, self: { opening: src }, measure };
  if (poly && measure !== 'offset') fail(`${src} is a polygon: its ${measure} comes from its points (opening.set points)`, 'measure');
  if (measure === 'width') return {
    ...base, label: `${src} width`, min: 0.05,
    current: (d) => ops.widthOf(d.raw(), t.fi, get(d)),
    apply: (d, v, keep) => [{ op: 'opening.set', ...ops.setOpening(d, t, { width: v, anchor: keep }) }],
  };
  if (measure === 'offset') {
    const from = c.from ?? 'start';
    if (from !== 'start' && from !== 'end') fail('from is start or end (the wall end the offset is measured from)', 'from');
    return {
      ...base, label: `${src} offset from the wall's ${from}`, min: 0,
      current: (d) => {
        const o = get(d);
        if (from === 'start') return +o.offset;
        return ops.wallLength(d, t) - +o.offset - ops.widthOf(d.raw(), t.fi, o);
      },
      apply: (d, v) => [{ op: 'opening.move', ...ops.moveOpening(d, t, from === 'start' ? { fromStart: v } : { fromEnd: v }) }],
    };
  }
  if (measure === 'height') {
    if (kind === 'open') fail(`${src} is an open passage: it is as high as the floor (floor.set height)`, 'measure');
    if (kind === 'door') return {
      ...base, label: `${src} door height`, min: 0.5,
      current: (d) => heights(d).door,
      apply(d, v, keep) {
        if (keep !== 'start') fail('a door stands on the floor: its height keeps the start (keep start)', 'keep');
        const o = get(d);
        return [{ op: 'opening.set', ...ops.setOpening(d, t, { door: { ...(isObj(o.door) ? o.door : {}), height: v } }) }];
      },
    };
    return {
      ...base, label: `${src} height`, min: 0.05,
      current: (d) => { const x = heights(d); return x.head - x.sill; },
      apply(d, v, keep) {
        const { sill, head } = heights(d);
        const f = keep === 'start' ? { head: r6(sill + v) } : keep === 'end' ? { sill: r6(head - v) } : { sill: r6((sill + head - v) / 2), head: r6((sill + head + v) / 2) };
        if ((f.sill ?? sill) < 0) fail(`the sill would be ${r3(f.sill!)} m, below the floor`, 'value');
        return [{ op: 'opening.set', ...ops.setOpening(d, t, f) }];
      },
    };
  }
  if (measure === 'sill') {
    if (kind !== 'window') fail(`${src} is a ${kind}: only a window has a sill`, 'measure');
    return {
      ...base, label: `${src} sill`, min: 0,
      current: (d) => heights(d).sill,
      apply(d, v, keep) {
        if (keep !== 'start') fail('a sill is measured up from the floor: keep start (the head stays where it is)', 'keep');
        return [{ op: 'opening.set', ...ops.setOpening(d, t, { sill: v }) }];
      },
    };
  }
  return fail('an opening\'s measure is width, height, sill or offset', 'measure');
}

/** The one edge of a room's outline facing `side`, and its outward normal. */
function roomEdge(doc: HouseDocument, t: ops.RoomT, side: string): { a: P2; b: P2; ring: P2[]; i: number } {
  const ring = roomRing(doc.raw().floors[t.fi].rooms[t.ri]);
  if (!ring) fail(`room '${t.key}' has rects that make no single outline: reshape it first`, 'room');
  const turn = signedArea(ring) < 0 ? -1 : 1, f = SIDES[side];
  const hits = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length], L = dist(a, b) || 1;
    const out: P2 = [turn * (b[1] - a[1]) / L, -turn * (b[0] - a[0]) / L];
    return dot(out, f) > 0.999 ? { a, b, ring, i } : null;
  }).filter((x) => x) as { a: P2; b: P2; ring: P2[]; i: number }[];
  if (hits.length !== 1) fail(`${hits.length ? 'more than one edge' : 'no edge'} of room '${t.key}' faces ${side}`, 'side');
  return hits[0];
}

function roomSpan(doc: HouseDocument, c: Record<string, unknown>): Span {
  if (typeof c.room !== 'string') fail('room is a room key', 'room');
  if (c.floor !== undefined && typeof c.floor !== 'string') fail('floor is a floor id', 'floor');
  const t = ops.findRoom(doc.raw(), c.room, c.floor as string | undefined);
  const side = String(c.side ?? '');
  if (!SIDES[side]) fail('side is n, e, s or w: the room side whose length to set', 'side');
  if (c.measure !== undefined && c.measure !== 'length') fail('a room side\'s measure is length', 'measure');
  roomEdge(doc, t, side);
  // the side's start is its west (n, s) or south (e, w) end; the sides at its ends move
  const [lo, hi] = side === 'n' || side === 's' ? ['w', 'e'] : ['s', 'n'];
  // the side as it is shown and typed: inside the walls (#712)
  const inside = (d: HouseDocument) => { const e = roomEdge(d, t, side), f = d.house().floors[t.fi]; return f ? insideSide(f, e.ring, e.i) : dist(e.a, e.b); };
  return {
    label: `room ${t.key} side ${side}`, measure: 'length', fi: t.fi, min: MIN_WALL, self: { room: t.key },
    current: inside,
    apply(d, v, keep) {
      const delta = v - inside(d);
      const sides = keep === 'start' ? [{ side: hi, by: delta }] : keep === 'end' ? [{ side: lo, by: delta }] : [{ side: lo, by: delta / 2 }, { side: hi, by: delta / 2 }];
      return [{ op: 'room.move-side', ...ops.moveRoomSide(d, t, sides) }];
    },
  };
}

/** A saved dimension (#227) as the house measures it now. */
function linkedNow(d: HouseDocument, fi: number, id: string) {
  const m = (d.house().floors[fi].dimensions?.linked ?? []).find((x) => x.id === id);
  if (!m) fail(`there is no saved dimension '${id}'`, 'id');
  if (m.value === null || !m.p) fail(`dimension ${id} is broken (${m.broken}): fix its references first`, 'id');
  return m as typeof m & { value: number; p: [P2, P2] };
}

/** Moves the thing a reference names by `disp` (metres on the floor). */
function moveRef(d: HouseDocument, r: DimRef, disp: P2): Record<string, unknown> {
  const raw = d.raw();
  const hit = (id: string, kind: 'wall' | 'opening' | 'room') => findStable(raw, id, kind) ?? fail(`${kind} '${id}' is gone`, 'id');
  const along = (u: P2, what: string) => {
    const k = dot(unit(disp), u);
    if (Math.abs(k) < 0.999) fail(`${what} cannot move that way: the dimension does not run ${what.startsWith('opening') ? 'along its wall' : 'across it'}`, 'id');
    return dot(disp, u);
  };
  if ('wall' in r) {
    const h = hit(r.wall, 'wall'), t = { fi: h.fi, wi: h.wi! }, [a, b] = wallLine(d, t), u = unit(sub(b, a));
    if (r.end) {
      if (Math.abs(dot(unit(disp), u)) > 0.999) {
        const end = r.end === 'start' ? 'from' : 'to';
        return { op: 'wall.move-end', end, ...ops.moveWallEnd(d, t, end, addv(end === 'from' ? a : b, disp)) };
      }
      return { op: 'wall.move', ...ops.moveWall(d, t, disp) };
    }
    const n: P2 = [-u[1], u[0]];
    return { op: 'wall.move', ...ops.moveWall(d, t, addv([0, 0], n, along(n, `wall ${r.wall}`))) };
  }
  if ('opening' in r) {
    const h = hit(r.opening, 'opening'), t = { fi: h.fi, wi: h.wi!, j: h.j! }, [a, b] = wallLine(d, t);
    return { op: 'opening.move', ...ops.moveOpening(d, t, { by: along(unit(sub(b, a)), `opening ${r.opening}`) }) };
  }
  const t = ops.findRoom(raw, r.room);
  return { op: 'room.move-side', ...ops.moveRoomSide(d, t, [{ side: r.side, by: along(SIDES[r.side], `room ${r.room} side ${r.side}`) }]) };
}

function linkedSpan(doc: HouseDocument, c: Record<string, unknown>): Span {
  if (typeof c.id !== 'string') fail('id is a saved dimension\'s id', 'id');
  const id = c.id;
  const fi = (doc.raw().floors ?? []).findIndex((f: any) => Array.isArray(f?.dimensions?.linked) && f.dimensions.linked.some((x: any) => x?.id === id));
  if (fi < 0) fail(`there is no saved dimension '${id}' (dimensions <house> lists them)`, 'id');
  if (c.measure !== undefined && c.measure !== 'length') fail('a saved dimension\'s measure is length', 'measure');
  linkedNow(doc, fi, id);
  return {
    label: `dimension ${id}`, measure: 'length', fi, min: 0, self: { dim: id },
    current: (d) => linkedNow(d, fi, id).value,
    apply(d, v, keep) {
      // keep start: b moves; end: a moves; centre: a takes half the change, b the rest
      const plan: ['a' | 'b', number][] = keep === 'start' ? [['b', 1]] : keep === 'end' ? [['a', 1]] : [['a', 0.5], ['b', 1]];
      const out: Record<string, unknown>[] = [];
      for (const [end, k] of plan) {
        const m = linkedNow(d, fi, id);
        if (m.value < 1e-6) fail(`dimension ${id} measures 0: it has no direction to grow in`, 'id');
        const dir = unit(sub(m.p[1], m.p[0])), by = (v - m.value) * k;
        out.push(moveRef(d, m[end], addv([0, 0], dir, end === 'b' ? by : -by)));
      }
      return out;
    },
  };
}

// ---- preview -----------------------------------------------------------------------------------

type Pair = [number, number];
const pair = (a: number, b: number): Pair => [r3(a), r3(b)];
const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

/** A room's floor area inside the walls (#712), by its place on a built floor. */
function roomArea(house: any, fi: number, r: any): number | null {
  const f = house.floors?.[fi], ring = roomRing(r);
  if (!ring) return null;
  return (f && insideOrNull(f, { points: ring })?.area) ?? Math.abs(signedArea(ring));
}

/** What differs between two states of a house: walls, rooms, openings and saved dimensions. */
function neighbours(before: any, beforeHouse: any, after: any, afterHouse: any, self: Span['self']) {
  const walls: { wall: string; length: Pair }[] = [], rooms: { room: string; area: Pair | null }[] = [];
  const openings: { opening: string; changed: Record<string, [unknown, unknown]> }[] = [], dims: { id: string; value: Pair }[] = [];
  (after.floors ?? []).forEach((f: any, fi: number) => {
    const f0 = before.floors?.[fi];
    if (!f0) return;
    (f.walls ?? []).forEach((w: any, wi: number) => {
      const w0 = f0.walls?.[wi];
      if (w0 === undefined) return;
      const src = ops.wallSrc(after, { fi, wi });
      const [a0, b0] = ops.line(w0), [a1, b1] = ops.line(w);
      if (src !== self.wall && (changed(a0, a1) || changed(b0, b1))) walls.push({ wall: (isObj(w) && w.id) || src, length: pair(dist(a0, b0), dist(a1, b1)) });
      (Array.isArray(w) ? [] : w.openings ?? []).forEach((o: any, j: number) => {
        const o0 = isObj(w0) ? w0.openings?.[j] : undefined;
        const osrc = ops.openingSrc(after, { fi, wi, j });
        if (!o0 || osrc === self.opening) return;
        const diff: Record<string, [unknown, unknown]> = {};
        for (const k of ['offset', 'width', 'sill', 'head']) if (changed(o0[k], o[k])) diff[k] = [o0[k], o[k]];
        if (changed(o0.door?.height, o.door?.height)) diff.height = [o0.door?.height, o.door?.height];
        if (Object.keys(diff).length) openings.push({ opening: o.id ?? osrc, changed: diff });
      });
    });
    (f.rooms ?? []).forEach((r: any, ri: number) => {
      const r0 = f0.rooms?.[ri];
      if (!r0 || String(r.key) === self.room) return;
      // a wall made thicker changes a room's floor without touching its outline
      const a0 = roomArea(beforeHouse, fi, r0), a1 = roomArea(afterHouse, fi, r);
      if (changed(r0.rects, r.rects) || changed(r0.points, r.points) || (a0 !== null && a1 !== null && Math.abs(a1 - a0) >= 0.005)) {
        rooms.push({ room: String(r.key), area: a0 === null || a1 === null ? null : pair(a0, a1) });
      }
    });
    const l0 = new Map<string, number | null>((beforeHouse.floors[fi]?.dimensions?.linked ?? []).map((x: any) => [x.id, x.value]));
    for (const x of afterHouse.floors[fi]?.dimensions?.linked ?? []) {
      const v0 = l0.get(x.id);
      if (x.id !== self.dim && v0 !== undefined && v0 !== null && x.value !== null && Math.abs(v0 - x.value) > 5e-4) dims.push({ id: x.id, value: pair(v0, x.value) });
    }
  });
  return { walls, rooms, openings, dimensions: dims };
}

/** The constraints whose driven thing the fix-up changed, between the edit (mid) and after it (end). */
function fixedUp(list: Constraint[], mid: HouseDocument, end: HouseDocument): { id: string; what: string }[] {
  const val = (d: HouseDocument, c: Constraint): unknown => {
    try {
      if (c.kind === 'centre') { const t = ops.parseOpeningRef(d.raw(), c.opening); return d.raw().floors[t.fi].walls[t.wi].openings[t.j].offset; }
      if (c.kind === 'gap') return [d.findItem(c.a)?.item.at, d.findItem(c.b)?.item.at];
      if (c.kind === 'offset') return d.findItem(c.terrace)?.item.z;
      if (c.kind === 'parallel') return [c.a, c.b].map((r) => { const w = wallOf(d.raw(), null, r); return w && [w.a, w.b]; });
      return c.kind === 'stair' ? [c.stair, c.other].map((r) => stairOf(d.raw(), r)?.rect) : null;
    } catch { return null; }
  };
  return list.filter((c) => changed(val(mid, c), val(end, c))).map((c) => ({ id: c.id, what: describeConstraint(c) }));
}

// ---- the op ------------------------------------------------------------------------------------

export function dimensionEdit(doc0: HouseDocument, c: Record<string, unknown>, h: Helpers): Record<string, unknown> {
  if (c.preview !== undefined && typeof c.preview !== 'boolean') fail('preview is true or false', 'preview');
  const keep = (c.keep ?? 'start') as Keep;
  if (!['start', 'end', 'centre'].includes(keep)) fail('keep is start, end or centre (the part of the span that stays)', 'keep');
  const named = ['wall', 'opening', 'room', 'id'].filter((k) => c[k] !== undefined);
  if (named.length !== 1) fail('give one of wall, opening, room (with side) or id (a saved dimension)', named[1] ?? 'wall');
  if (c.value === undefined || c.value === null) fail('value is required: a length or an expression ("2.4 m", "+10 cm", "*2")', 'value');
  if (typeof c.value !== 'string' && typeof c.value !== 'number') fail('value is a length or an expression', 'value');
  const preview = c.preview === true;
  const doc = preview ? HouseDocument.parse(doc0.toString()) : doc0;
  const span = c.wall !== undefined ? wallSpan(doc, c, h) : c.opening !== undefined ? openingSpan(doc, c, h) : c.room !== undefined ? roomSpan(doc, c) : linkedSpan(doc, c);
  const now = span.current(doc);
  const r = evalLength(c.value, { current: now, signed: span.signed });
  if (!r.ok) fail(`value: ${r.message}`, 'value');
  const v = r.metres;
  if (v < span.min - 1e-9) fail(`${span.label} would be ${r3(v)} m; it must be at least ${r3(span.min)} m`, 'value');
  const head = { op: 'dimension.edit', target: span.label, measure: span.measure, keep, before: r3(now), after: r3(v) };
  if (Math.abs(v - now) < 1e-6) return { ...head, ...(preview ? { preview: true } : {}), edits: [] };

  const raw0 = doc.raw(), house0 = preview ? doc.house() : null;
  const snap = preview ? constraintSnap(doc) : null;
  const certainty = preview ? certaintyGuard(doc) : null;
  const short = new Set<string>((raw0.floors[span.fi].walls ?? []).flatMap((w: any, wi: number) => { const [a, b] = ops.line(w); return dist(a, b) < MIN_WALL ? [String(wi)] : []; }));
  const edits = span.apply(doc, v, keep);
  // no wall of the floor newly shorter than MIN_WALL (the edited one, or one joined to it)
  (doc.raw().floors[span.fi].walls ?? []).forEach((w: any, wi: number) => {
    const [a, b] = ops.line(w), L = dist(a, b);
    if (L < MIN_WALL - 1e-9 && !short.has(String(wi))) fail(`${ops.wallSrc(doc.raw(), { fi: span.fi, wi })} would be ${r3(L)} m long; a wall must be at least ${MIN_WALL} m`, 'value');
  });
  const got = span.current(doc);
  // (ends and bulge are whole millimetres in the file: a curved wall's length comes out a little off)
  if (Math.abs(got - v) > (c.wall !== undefined && ops.arcOfWall(doc.raw().floors[span.fi].walls[h.wall(c.wall).wi]) ? 0.005 : EPS)) fail(`${span.label} measures ${r3(got)} m after the edit, not ${r3(v)} m: something holds it (try another keep)`, 'value');
  if (!preview) return { ...head, edits };

  // preview: the constraints' fix-up and the certainty guard as the real batch would run them, then what changed
  const mid = HouseDocument.parse(doc.toString());
  if (snap) enforceConstraints(doc, snap);
  try { certainty!.finish(doc); } catch (e) { if (e instanceof CertaintyError) fail(e.message, 'value'); throw e; }
  const n = neighbours(raw0, house0, doc.raw(), doc.house(), span.self);
  return { ...head, preview: true, edits, ...n, constraints: snap ? fixedUp(readConstraints(doc.raw()), mid, doc) : [] };
}
