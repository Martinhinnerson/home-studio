// Rooms repaired when their boundary changes (#397). A wall drawn across a room splits it; a wall taken
// away between rooms merges them. roomChangeFor says what a boundary change would do to the rooms without
// changing anything (for a preview, and to ask where names, finishes and Home Assistant bindings go);
// changeBoundary makes the wall change and the room repair together, as one edit (one undo step).
// splitRoom and mergeRooms are the two repairs on their own.
import { HouseDocument, type Path } from './document.ts';
import type { P2 } from './spec.ts';
import { areaTotals, type Counts, type RoomCount } from '../geom/area-totals.ts';
import { addWalls, deleteWall, floorIndex, moveWall, OpError, parseWallRef, wallSegments, type RoomT, type WallAddOptions } from './edit-ops.ts';
import { backsEdge, roomRing, signedArea } from './ops/room-follow.ts';
import { newStableId } from './stable-ids.ts';

// ---- what a caller gives and gets ---------------------------------------------------------------

/** A boundary change, described as the wall ops take it. */
export type BoundaryChange =
  | { op: 'wall.add'; floor: string; from?: P2; to?: P2; points?: P2[]; closed?: boolean; thickness?: number; outer?: boolean; material?: string; finish?: Record<string, string> }
  | { op: 'wall.delete'; wall: string; drop_refs?: boolean }
  | { op: 'wall.move'; wall: string; by: P2 };

/** Something bound to Home Assistant that stands in a part (or is tied to the room's key). */
export interface Bound { kind: 'motion' | 'device' | 'lamp' | 'leak' | 'power'; ref: string; entity?: string; at: P2 }

export interface SplitPart {
  outline: P2[];        // counter-clockwise
  area: number;         // m²
  label: P2;            // a point inside, for a label
  bound: Bound[];       // HA-bound things standing in this part
  key: string;          // the key it gets: the room's for the part that keeps it, else a new one
  name: string;
}
/** What the part that keeps the room takes; the other parts get a new key and name, and a copy of `copied`. */
export const KEEPS = ['key', 'name', 'id', 'area', 'temperature', 'humidity', 'co2', 'pm25', 'voc', 'motion'] as const;
export const COPIED = ['floor', 'ceiling', 'buildup', 'counts_as'] as const;
export interface RoomSplit {
  floor: string;
  key: string;
  name: string;
  parts: SplitPart[];   // the larger first
  keep: number;         // index into parts of the part that keeps the room (the default)
  ambiguous: boolean;   // true: ask; `choices` are the parts to choose from
  choices: number[];
  why: string;          // why that part keeps it, or why it is unclear
}
export type MergeField = 'area' | 'temperature' | 'humidity' | 'co2' | 'pm25' | 'voc' | 'floor' | 'ceiling' | 'buildup' | 'counts_as';
/** What a room counts as in the area totals (#882): what the file says, else worked out ('both': partly each). */
export type CountsNow = Counts | RoomCount['auto'];
/** Rooms of a merge that counted otherwise than the merged room does: it keeps `kept`; `dropped` by room key. */
export interface CountsDropped { kept: CountsNow; dropped: Record<string, CountsNow> }
export interface MergeConflict { field: MergeField; values: { key: string; value: unknown }[] }
export interface RoomMerge {
  floor: string;
  keys: string[];       // the rooms that become one, the larger first
  outline: P2[];        // counter-clockwise
  area: number;
  keep: string;         // the key (and name, id, bindings) that wins by default
  name: string;
  ambiguous: boolean;   // true when bindings conflict: ask
  conflicts: MergeConflict[];   // fields set differently in two rooms; the winner's value is kept unless chosen
  why: string;
}
export interface RoomReshape { floor: string; key: string; outline: P2[]; area: number; was: number }
export interface RoomChange {
  change: BoundaryChange;
  floor: string;
  split: RoomSplit[];
  merge: RoomMerge[];
  reshaped: RoomReshape[];   // wall.move: rooms that follow the wall
  unchanged: string[];       // keys of the floor's other rooms
  ambiguous: boolean;        // some split or merge needs a choice
  notes: string[];           // what could not be worked out (a room whose rects make no outline, ...)
}

/** The caller's answers. A split is named by the room's key; a merge by any of its keys (`keep`). */
export interface RoomChoices {
  split?: Record<string, { keep?: number; names?: (string | null)[]; keys?: (string | null)[] }>;
  merge?: { keep: string; name?: string; take?: Partial<Record<MergeField, string>> }[];
}

export interface RepairResult {
  split: { key: string; keys: string[]; kept: number }[];
  merged: { into: string; from: string[]; counts_as?: CountsDropped }[];
}

// ---- geometry -----------------------------------------------------------------------------------

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const rp = (p: P2): P2 => [r3(p[0]), r3(p[1])];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const cross = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lerp = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const ccw = (ring: P2[]) => (signedArea(ring) < 0 ? [...ring].reverse() : ring);
/** Counter-clockwise, starting at the lowest corner (then the leftmost), as a rect's corners go. */
function canon(ring: P2[]): P2[] {
  const r = ccw(ring);
  let k = 0;
  r.forEach((p, i) => { if (p[1] < r[k][1] - 1e-9 || (Math.abs(p[1] - r[k][1]) < 1e-9 && p[0] < r[k][0])) k = i; });
  return [...r.slice(k), ...r.slice(0, k)];
}
const areaOf = (ring: P2[]) => r3(Math.abs(signedArea(ring)));
/** A cut must leave parts at least this big (m²); a wall along a room's edge cuts nothing. */
const MIN_PART = 0.1;
/** A new wall ending this near a room's edge reaches it (it ends on a face, or just short). */
const REACH = 0.2;

/** Drops repeated and straight-through corners. */
function tidy(ring: P2[]): P2[] {
  const out = ring.map(rp);
  for (let i = 0; out.length > 2 && i < out.length;) {
    const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
    if (dist(a, b) < 0.0015 || Math.abs(cross(sub(b, a), sub(c, b))) < 1e-7 * Math.max(1, dist(a, c))) { out.splice(i, 1); i = Math.max(0, i - 1); } else i++;
  }
  return out;
}

function distToSeg(p: P2, a: P2, b: P2): number {
  const d = sub(b, a), L2 = dot(d, d);
  const t = L2 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / L2)) : 0;
  return dist(p, lerp(a, b, t));
}
const onBoundary = (p: P2, ring: P2[], tol = 1e-3) => ring.some((a, i) => distToSeg(p, a, ring[(i + 1) % ring.length]) < tol);
export function inside(p: P2, ring: P2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** A point well inside the ring: its centroid when that is inside, else the middle of the widest run
 *  across it at the centroid's height. */
function labelPoint(ring: P2[]): P2 {
  let A = 0, cx = 0, cy = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], c = cross(p, q); A += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c; });
  const c: P2 = A ? [cx / (3 * A), cy / (3 * A)] : ring[0];
  if (inside(c, ring) && !onBoundary(c, ring)) return rp(c);
  const y = c[1], xs: number[] = [];
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); });
  xs.sort((p, q) => p - q);
  let best: P2 = c, w = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
  return rp(best);
}

interface Hit { t: number; pos: number; p: P2 }

/** Where the path crosses or touches the ring's edges: its distance along the path and the place on the
 *  ring (edge index + fraction). */
function crossings(ring: P2[], path: P2[]): Hit[] {
  const out: Hit[] = [];
  let T = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const p0 = path[k], d = sub(path[k + 1], p0), L = Math.hypot(d[0], d[1]);
    ring.forEach((a, i) => {
      const e = sub(ring[(i + 1) % ring.length], a), den = cross(d, e);
      if (Math.abs(den) < 1e-12) return;
      const t = cross(sub(a, p0), e) / den, s = cross(sub(a, p0), d) / den;
      if (t < -1e-9 || t > 1 + 1e-9 || s < -1e-9 || s > 1 + 1e-9) return;
      out.push({ t: T + t * L, pos: (i + Math.min(Math.max(s, 0), 1 - 1e-9)) % ring.length, p: lerp(p0, path[k + 1], t) });
    });
    T += L;
  }
  out.sort((a, b) => a.t - b.t);
  return out.filter((h, i) => !i || h.t - out[i - 1].t > 1e-6);
}

/** The ring's corners after place `from` up to and including place `to`, going round. */
function walk(ring: P2[], from: number, to: number): P2[] {
  const n = ring.length, span = ((to - from) % n + n) % n || n, out: P2[] = [];
  for (let k = 1; k <= n; k++) {
    const v = (Math.floor(from) + k) % n, dv = ((v - from) % n + n) % n;
    if (dv > 1e-9 && dv <= span + 1e-9) out.push(ring[v]);
  }
  return out;
}

function pathPoint(path: P2[], t: number): P2 {
  let T = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const L = dist(path[k], path[k + 1]);
    if (t <= T + L || k + 2 === path.length) return lerp(path[k], path[k + 1], L ? (t - T) / L : 0);
    T += L;
  }
  return path[0];
}
function pathBetween(path: P2[], t0: number, t1: number): P2[] {
  const out: P2[] = [];
  let T = 0;
  for (let k = 0; k + 1 < path.length; k++) { T += dist(path[k], path[k + 1]); if (T > t0 + 1e-6 && T < t1 - 1e-6 && k + 1 < path.length - 1) out.push(path[k + 1]); }
  return out;
}

/** The ring cut in two along the path, the first cut that leaves two real parts; null when none. */
function cutOnce(ring: P2[], path: P2[]): [P2[], P2[]] | null {
  const hits = crossings(ring, path);
  for (let i = 0; i + 1 < hits.length; i++) {
    const h1 = hits[i], h2 = hits[i + 1];
    const mid = pathPoint(path, (h1.t + h2.t) / 2);
    if (!inside(mid, ring) || onBoundary(mid, ring)) continue;
    const chord = [h1.p, ...pathBetween(path, h1.t, h2.t), h2.p];
    const a = tidy(ccw([...chord, ...walk(ring, h2.pos, h1.pos).filter((p) => dist(p, h1.p) > 1e-4)]));
    const b = tidy(ccw([...[...chord].reverse(), ...walk(ring, h1.pos, h2.pos).filter((p) => dist(p, h2.p) > 1e-4)]));
    if (a.length < 3 || b.length < 3 || Math.abs(signedArea(a)) < MIN_PART || Math.abs(signedArea(b)) < MIN_PART) continue;
    return [a, b];
  }
  return null;
}

/** The parts a path (a chain of wall centre lines) cuts a ring into; one part when it cuts nothing. */
export function cutRing(ring: P2[], path: P2[], depth = 0): P2[][] {
  const r = ccw(tidy(ring));
  const two = depth < 16 ? cutOnce(r, path) : null;
  return two ? [...cutRing(two[0], path, depth + 1), ...cutRing(two[1], path, depth + 1)] : [canon(r)];
}

/** The path a chain of new walls draws, its open ends reaching on by REACH (to a room edge on a face). */
function reachingPath(points: P2[], closed: boolean): P2[] {
  const pts = points.map(rp);
  if (closed) return [...pts, pts[0]];
  if (pts.length < 2) return pts;
  const on = (a: P2, b: P2): P2 => { const L = dist(a, b) || 1; return [b[0] + ((b[0] - a[0]) / L) * REACH, b[1] + ((b[1] - a[1]) / L) * REACH]; };
  return [on(pts[1], pts[0]), ...pts, on(pts.at(-2)!, pts.at(-1)!)];
}

/** One outline of rings that touch along edges; null when they make no single ring (apart, a hole, or
 *  overlapping). */
export function unionRings(rings: P2[][]): P2[] | null {
  const rs = rings.map((r) => ccw(tidy(r)));
  const all = rs.flat();
  const edges: [P2, P2][] = [];
  for (const r of rs) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length], L = dist(a, b);
    const cuts = all.filter((p) => distToSeg(p, a, b) < 0.0015 && dist(p, a) > 0.0015 && dist(p, b) > 0.0015)
      .map((p) => dot(sub(p, a), sub(b, a)) / (L * L)).sort((x, y) => x - y);
    let prev = a;
    for (const t of cuts) { const p = rp(lerp(a, b, t)); if (dist(p, prev) > 0.0015) { edges.push([prev, p]); prev = p; } }
    edges.push([prev, b]);
  });
  const k = (a: P2, b: P2) => `${rp(a)}|${rp(b)}`;
  const have = new Set(edges.map(([a, b]) => k(a, b)));
  const kept = edges.filter(([a, b]) => !have.has(k(b, a)));
  const next = new Map<string, P2>();
  for (const [a, b] of kept) { if (next.has(String(rp(a)))) return null; next.set(String(rp(a)), rp(b)); }
  if (!kept.length) return null;
  const start = String(rp(kept[0][0])), ring: P2[] = [];
  let at = start;
  do { const p = next.get(at); if (!p) return null; ring.push(p); at = String(p); } while (at !== start && ring.length <= kept.length);
  if (ring.length !== kept.length) return null;
  const out = canon(tidy(ring));
  const sum = rs.reduce((s, r) => s + Math.abs(signedArea(r)), 0);
  return Math.abs(Math.abs(signedArea(out)) - sum) < 0.01 ? out : null;
}

// ---- reading the house --------------------------------------------------------------------------

const isRect = (ring: P2[]) => ring.length === 4 && ring.every((p, i) => { const q = ring[(i + 1) % 4]; return Math.abs(p[0] - q[0]) < 0.0005 || Math.abs(p[1] - q[1]) < 0.0005; });
const text = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const pt = (v: unknown): P2 | null => (Array.isArray(v) && v.length >= 2 && v.slice(0, 2).every((x) => Number.isFinite(+x)) ? [+v[0], +v[1]] : null);

/** HA-bound things of floor fi that belong to room `key` (motion by key; the rest by where they stand). */
function boundOf(raw: any, fi: number, key: string, ring: P2[]): Bound[] {
  const f = raw.floors[fi], id = String(f.id), out: Bound[] = [];
  (f.motion ?? []).forEach((m: any, k: number) => { const at = pt(m?.at); if (String(m?.room) === key && at) out.push({ kind: 'motion', ref: `${id}.motion[${k}]`, ...(text(m.entity) ? { entity: m.entity } : {}), at }); });
  const placed = (list: string, kind: Bound['kind'], entity: (x: any) => unknown) => (f[list] ?? []).forEach((x: any, k: number) => {
    const at = pt(x?.at), e = entity(x);
    if (at && text(e) && inside(at, ring)) out.push({ kind, ref: `${id}.${list}[${k}]`, entity: String(e), at });
  });
  placed('devices', 'device', (x) => x.entity);
  placed('lamps', 'lamp', (x) => x.entity);
  placed('leaks', 'leak', (x) => x.entity);
  placed('power', 'power', (x) => x.sensor);
  return out;
}
const hasBindings = (room: any) => ['area', 'temperature', 'humidity', 'co2', 'pm25', 'voc'].some((k) => text(room?.[k]));

function newKey(raw: any, fi: number, base: string, taken: Set<string>): string {
  const keys = new Set([...(raw.floors[fi].rooms ?? []).map((r: any) => String(r?.key)), ...taken]);
  let k = `${base}_2`;
  for (let i = 3; keys.has(k); i++) k = `${base}_${i}`;
  taken.add(k);
  return k;
}

/** How each of these rooms counts now; null while none of them says (nothing can be lost then). */
function countsOf(doc: HouseDocument, fi: number, rooms: any[]): { key: string; value: CountsNow }[] | null {
  if (!rooms.some((r) => r.counts_as != null)) return null;
  const floor = String(doc.raw().floors[fi].id), all = areaTotals(doc.house()).flatMap((a) => a.rooms).filter((r) => r.floor === floor);
  return rooms.map((r) => ({ key: String(r.key), value: (r.counts_as ?? all.find((x) => x.key === String(r.key))?.auto ?? 'living') as CountsNow }));
}

// ---- what a change would do ---------------------------------------------------------------------

function planSplit(raw: any, fi: number, room: any, ring: P2[], path: P2[], taken: Set<string>): RoomSplit | null {
  const rings = cutRing(ring, path);
  if (rings.length < 2) return null;
  const key = String(room.key), name = String(room.name ?? key);
  const all = boundOf(raw, fi, key, ring);
  const parts = rings.map((outline) => ({ outline, area: areaOf(outline), label: labelPoint(outline), bound: all.filter((b) => inside(b.at, outline)), key: '', name: '' }))
    .sort((a, b) => b.area - a.area);
  const holding = parts.map((p, i) => (p.bound.length ? i : -1)).filter((i) => i >= 0);
  let keep = 0, ambiguous = false, why: string;
  if (holding.length === 1) { keep = holding[0]; why = `it holds the room's sensors and devices (${parts[keep].bound.map((b) => b.entity ?? b.ref).join(', ')})`; }
  else if (holding.length > 1) { keep = holding[0]; ambiguous = true; why = `sensors and devices of the room are in ${holding.length} parts`; }
  else if (hasBindings(room) && parts[1].area > parts[0].area * 0.9) { ambiguous = true; why = 'the parts are about the same size and the room is bound to Home Assistant'; }
  else why = 'it is the larger part';
  parts.forEach((p, i) => {
    if (i === keep) { p.key = key; p.name = name; } else { p.key = newKey(raw, fi, key, taken); p.name = `${name} ${p.key.slice(key.length + 1)}`; }
  });
  return { floor: String(raw.floors[fi].id), key, name, parts, keep, ambiguous, choices: ambiguous ? parts.map((_, i) => i) : [keep], why };
}

function planMerge(doc: HouseDocument, fi: number, rooms: { room: any; ring: P2[] }[]): RoomMerge | { note: string } {
  const raw = doc.raw();
  const keys = rooms.map((r) => String(r.room.key));
  const outline = unionRings(rooms.map((r) => r.ring));
  if (!outline) return { note: `rooms ${keys.join(', ')} would open into each other but make no single outline: they stay apart` };
  const order = [...rooms].sort((a, b) => Math.abs(signedArea(b.ring)) - Math.abs(signedArea(a.ring)));
  const bound = order.filter((r) => hasBindings(r.room));
  const winner = (bound.length === 1 ? bound[0] : order[0]).room;
  const conflicts: MergeConflict[] = [];
  for (const field of ['area', 'temperature', 'humidity', 'co2', 'pm25', 'voc', 'floor', 'ceiling', 'buildup'] as const) {
    const values = order.filter((r) => r.room[field] !== undefined && r.room[field] !== null).map((r) => ({ key: String(r.room.key), value: r.room[field] }));
    if (new Set(values.map((v) => JSON.stringify(v.value))).size > 1) conflicts.push({ field, values });
  }
  const counts = countsOf(doc, fi, order.map((r) => r.room));   // a room that says nothing differs only where the worked-out value does
  if (counts && new Set(counts.map((v) => v.value)).size > 1) conflicts.push({ field: 'counts_as', values: counts });
  const ambiguous = conflicts.some((c) => ['area', 'temperature', 'humidity', 'co2', 'pm25', 'voc'].includes(c.field));
  return {
    floor: String(raw.floors[fi].id), keys: order.map((r) => String(r.room.key)), outline, area: areaOf(outline),
    keep: String(winner.key), name: String(winner.name ?? winner.key), ambiguous, conflicts,
    why: ambiguous ? 'more than one room is bound to Home Assistant' : bound.length === 1 ? 'it is the room bound to Home Assistant' : 'it is the larger room',
  };
}

function ringsOf(raw: any, fi: number, notes: string[]) {
  return (raw.floors[fi].rooms ?? []).flatMap((room: any) => {
    const ring = roomRing(room ?? {});
    if (!ring || ring.length < 3) { notes.push(`room '${room?.key}' has rects that make no single outline: left as it is`); return []; }
    return [{ room, ring: ccw(ring) }];
  }) as { room: any; ring: P2[] }[];
}

function addPoints(c: Extract<BoundaryChange, { op: 'wall.add' }>): P2[] {
  const pts = c.points ?? (c.from && c.to ? [c.from, c.to] : null);
  if (!pts || pts.length < 2) throw new OpError('give from and to, or points', 'points');
  return pts.map((p) => [+p[0], +p[1]] as P2);
}

/** What a boundary change would do to the rooms of its floor, without changing anything. */
export function roomChangeFor(doc: HouseDocument, change: BoundaryChange): RoomChange {
  const raw = doc.raw(), notes: string[] = [];
  const out = (fi: number, rest: Partial<RoomChange>): RoomChange => {
    const touched = new Set([...(rest.split ?? []).map((s) => s.key), ...(rest.merge ?? []).flatMap((m) => m.keys), ...(rest.reshaped ?? []).map((r) => r.key)]);
    const split = rest.split ?? [], merge = rest.merge ?? [];
    return { change, floor: String(raw.floors[fi].id), split, merge, reshaped: rest.reshaped ?? [],
      unchanged: (raw.floors[fi].rooms ?? []).map((r: any) => String(r?.key)).filter((k: string) => !touched.has(k)),
      ambiguous: split.some((s) => s.ambiguous) || merge.some((m) => m.ambiguous), notes };
  };
  if (change.op === 'wall.add') {
    const fi = floorIndex(raw, change.floor);
    const path = reachingPath(addPoints(change), !!change.closed);
    const taken = new Set<string>();
    const split = ringsOf(raw, fi, notes).flatMap(({ room, ring }) => { const s = planSplit(raw, fi, room, ring, path, taken); return s ? [s] : []; });
    return out(fi, { split });
  }
  const t = parseWallRef(raw, change.wall);
  if (change.op === 'wall.delete') {
    const seg = wallSegments(doc, t.fi)[t.wi];
    const w = { old: seg.line, thickness: seg.thickness };
    const d = sub(w.old[1], w.old[0]), L = Math.hypot(d[0], d[1]) || 1, u: P2 = [d[0] / L, d[1] / L], n: P2 = [-u[1], u[0]];
    // the rooms along the wall, each with its side of it and the stretch it covers; drawn on a face,
    // their edge goes onto the wall's centre line
    const along = ringsOf(raw, t.fi, notes).flatMap(({ room, ring }) => {
      const edges = ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length]; return backsEdge(w, a, b) ? [i] : []; });
      if (!edges.length) return [];
      const snapped = ring.map((p, i) => (edges.includes(i) || edges.includes((i + ring.length - 1) % ring.length) ? rp(sub(p, [n[0] * dot(sub(p, w.old[0]), n), n[1] * dot(sub(p, w.old[0]), n)])) : p));
      const side = Math.sign(dot(sub(labelPoint(ring), w.old[0]), n));
      const s = edges.flatMap((i) => [ring[i], ring[(i + 1) % ring.length]].map((p) => Math.min(Math.max(dot(sub(p, w.old[0]), u), 0), L)));
      return [{ room, ring: snapped, side, span: [Math.min(...s), Math.max(...s)] as [number, number] }];
    });
    // rooms facing each other across the wall over more than 5 cm open into one
    const group = along.map((_, i) => i);
    const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
    along.forEach((a, i) => along.forEach((b, j) => {
      if (j > i && a.side !== b.side && Math.min(a.span[1], b.span[1]) - Math.max(a.span[0], b.span[0]) > 0.05) group[root(j)] = root(i);
    }));
    const merge: RoomMerge[] = [];
    for (const r of new Set(along.map((_, i) => root(i)))) {
      const members = along.filter((_, i) => root(i) === r);
      if (members.length < 2) continue;
      const m = planMerge(doc, t.fi, members);
      if ('note' in m) notes.push(m.note); else merge.push(m);
    }
    return out(t.fi, { merge });
  }
  // wall.move: the rooms follow (#214); tried on a copy
  const trial = HouseDocument.parse(doc.toString());
  moveWall(trial, t, change.by);
  const after = new Map<string, any>((trial.raw().floors[t.fi].rooms ?? []).map((r: any) => [String(r?.key), r]));
  const reshaped = ringsOf(raw, t.fi, notes).flatMap(({ room, ring }) => {
    const next = roomRing(after.get(String(room.key)) ?? {});
    if (!next || (next.length === ring.length && ccw(next).every((p, i) => dist(p, ring[i]) < 0.0005))) return [];
    return [{ floor: String(raw.floors[t.fi].id), key: String(room.key), outline: canon(next.map(rp)), area: areaOf(next), was: areaOf(ring) }];
  });
  return out(t.fi, { reshaped });
}

/** The merge of these rooms of a floor, without changing anything (the editor's "Merge with"); null when
 *  their outlines make no single ring. */
export function roomMergeFor(doc: HouseDocument, floor: string, keys: string[]): RoomMerge | null {
  const raw = doc.raw(), fi = floorIndex(raw, floor);
  const rooms = ringsOf(raw, fi, []).filter((r) => keys.includes(String(r.room.key)));
  if (rooms.length !== keys.length || keys.length < 2) return null;
  const m = planMerge(doc, fi, rooms);
  return 'note' in m ? null : m;
}

/** The keys of the rooms that touch room `key` along an edge, so the two make one outline. */
export function neighbourRooms(doc: HouseDocument, floor: string, key: string): string[] {
  const raw = doc.raw(), rooms = ringsOf(raw, floorIndex(raw, floor), []);
  const own = rooms.find((r) => String(r.room.key) === key);
  return own ? rooms.filter((r) => r !== own && unionRings([own.ring, r.ring])).map((r) => String(r.room.key)) : [];
}

// ---- making the change --------------------------------------------------------------------------

function roomIndex(raw: any, fi: number, key: string): number {
  const ri = (raw.floors[fi].rooms ?? []).findIndex((r: any) => String(r?.key) === key);
  if (ri < 0) throw new OpError(`there is no room '${key}' on floor ${raw.floors[fi].id}`, 'room');
  return ri;
}

/** Writes a ring as the room's shape: one rect while a rect says it and the room was drawn with rects. */
function writeShape(doc: HouseDocument, path: Path, room: any, ring: P2[]) {
  const pts = ccw(ring.map(rp));
  if (!(Array.isArray(room?.points) && room.points.length) && isRect(pts)) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    doc.set([...path, 'rects'], [[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]]);
    if (room?.points !== undefined) doc.remove([...path, 'points']);
  } else {
    doc.set([...path, 'points'], pts);
    if (room?.rects !== undefined) doc.remove([...path, 'rects']);
  }
}

const KEY_RE = /^[A-Za-z][\w-]{0,40}$/;

/** room.split (#397): room `t` becomes the given parts (rings that tile it). Part `keep` keeps its key,
 *  name, id and Home Assistant bindings; motion sensors standing in another part go with that part; the
 *  others get a new key and name (or the ones given) and a copy of the floor finish and build-up. */
export function splitRoom(doc: HouseDocument, t: RoomT, parts: P2[][], o: { keep?: number; names?: (string | null)[]; keys?: (string | null)[] } = {}) {
  const raw = doc.raw();
  const keep = o.keep ?? 0;
  if (parts.length < 2) throw new OpError('a split needs two parts or more', 'parts');
  if (!Number.isInteger(keep) || keep < 0 || keep >= parts.length) throw new OpError(`keep is a part index, 0 to ${parts.length - 1}`, 'keep');
  const room = raw.floors[t.fi].rooms[t.ri], name = String(room.name ?? t.key);
  const taken = new Set<string>();
  const given = parts.map((_, i) => {
    const k = i === keep ? null : o.keys?.[i];
    if (k == null) return null;
    if (!KEY_RE.test(k)) throw new OpError('a room key is a short id: a letter, then letters, digits, _ or -', 'keys');
    if ((raw.floors[t.fi].rooms ?? []).some((r: any) => String(r?.key) === k) || taken.has(k)) throw new OpError(`room '${k}' already exists on floor ${raw.floors[t.fi].id}`, 'keys');
    taken.add(k);
    return k;
  });
  const keys = given.map((k, i) => (i === keep ? t.key : k ?? newKey(raw, t.fi, t.key, taken)));
  const names = parts.map((_, i) => {
    const n = o.names?.[i];
    if (n != null) { if (typeof n !== 'string' || !n.trim() || n.length > 80) throw new OpError('a name is 1 to 80 characters', 'names'); return n.trim(); }
    return i === keep ? name : `${name} ${keys[i].startsWith(t.key + '_') ? keys[i].slice(t.key.length + 1) : i + 1}`;
  });
  const rings = parts.map((p) => ccw(p.map(rp)));
  // motion sensors standing in another part are that part's now
  (raw.floors[t.fi].motion ?? []).forEach((m: any, k: number) => {
    const at = pt(m?.at);
    if (String(m?.room) !== t.key || !at) return;
    const i = rings.findIndex((r, j) => j !== keep && inside(at, r));
    if (i >= 0) doc.set(['floors', t.fi, 'motion', k, 'room'], keys[i]);
  });
  const path: Path = ['floors', t.fi, 'rooms', t.ri];
  writeShape(doc, path, room, rings[keep]);
  if (names[keep] !== name) doc.set([...path, 'name'], names[keep]);
  let n = raw.floors[t.fi].rooms.length;
  rings.forEach((ring, i) => {
    if (i === keep) return;
    const entry: Record<string, unknown> = { key: keys[i], name: names[i] };
    if (room.id !== undefined) entry.id = newStableId(doc.raw(), 'room', doc.seedText() + '|split|' + keys[i]);
    const pts = ring.map(rp);
    if (!(Array.isArray(room.points) && room.points.length) && isRect(pts)) {
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      entry.rects = [[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]];
    } else entry.points = pts;
    for (const k of COPIED) if (room[k] !== undefined) entry[k] = room[k];
    doc.insert(['floors', t.fi, 'rooms'], n++, entry);
  });
  doc.house();
  return { key: t.key, keys, kept: keep };
}

/** room.merge (#397): rooms `keys` of floor fi become one with outline `outline`. Room `keep` stays (key,
 *  name, id, bindings); a field it lacks comes from the others in order; `take` picks the room whose value
 *  a field gets. Motion sensors of the others become the kept room's. How the room counts in the area totals
 *  is kept when they all count the same; else the kept room's holds and the result says what was dropped. */
export function mergeRooms(doc: HouseDocument, fi: number, keys: string[], outline: P2[], o: { keep?: string; name?: string; take?: Partial<Record<MergeField, string>> } = {}) {
  const raw = doc.raw();
  if (new Set(keys).size < 2) throw new OpError('a merge needs two rooms or more', 'rooms');
  const keep = o.keep ?? keys[0];
  if (!keys.includes(keep)) throw new OpError(`keep is one of ${keys.join(', ')}`, 'keep');
  const rooms = keys.map((k) => raw.floors[fi].rooms[roomIndex(raw, fi, k)]);
  const ri = roomIndex(raw, fi, keep), path: Path = ['floors', fi, 'rooms', ri], winner = raw.floors[fi].rooms[ri];
  const counts = countsOf(doc, fi, rooms);   // before anything is written
  for (const field of ['area', 'temperature', 'humidity', 'co2', 'pm25', 'voc', 'floor', 'ceiling', 'buildup', 'counts_as'] as const) {
    const from = o.take?.[field];
    if (from !== undefined && !keys.includes(from)) throw new OpError(`take.${field} is one of ${keys.join(', ')}`, 'take');
    // unlike the others, a kept room that says nothing takes another's counts_as only when they all count the same
    if (field === 'counts_as' && from === undefined && new Set(counts?.map((c) => c.value)).size !== 1) continue;
    const src = from !== undefined ? rooms[keys.indexOf(from)] : winner[field] != null ? null : rooms.find((r) => r[field] != null);
    if (!src || src === winner) continue;
    if (src[field] == null) { if (winner[field] !== undefined) doc.remove([...path, field]); } else doc.set([...path, field], src[field]);
  }
  if (o.name !== undefined) {
    if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 80) throw new OpError('a name is 1 to 80 characters', 'name');
    doc.set([...path, 'name'], o.name.trim());
  }
  writeShape(doc, path, winner, outline);
  (raw.floors[fi].motion ?? []).forEach((m: any, k: number) => { if (keys.includes(String(m?.room)) && String(m.room) !== keep) doc.set(['floors', fi, 'motion', k, 'room'], keep); });
  const gone = keys.filter((k) => k !== keep).map((k) => roomIndex(doc.raw(), fi, k)).sort((a, b) => b - a);
  for (const i of gone) doc.remove(['floors', fi, 'rooms', i]);
  doc.house();
  const kept = counts?.[keys.indexOf(o.take?.counts_as ?? keep)].value;
  const dropped = counts?.filter((c) => c.value !== kept) ?? [];
  return { into: keep, from: keys.filter((k) => k !== keep),
    ...(dropped.length ? { counts_as: { kept: kept!, dropped: Object.fromEntries(dropped.map((c) => [c.key, c.value])) } } : {}) };
}

/** Applies the room side of a planned change with the caller's choices (defaults where none). */
export function applyRoomChange(doc: HouseDocument, plan: RoomChange, choices: RoomChoices = {}): RepairResult {
  const fi = floorIndex(doc.raw(), plan.floor);
  const out: RepairResult = { split: [], merged: [] };
  for (const s of plan.split) {
    const c = choices.split?.[s.key] ?? {};
    const keep = c.keep ?? s.keep;
    const keys = c.keys ?? s.parts.map((p, i) => (i === keep ? null : i === s.keep ? null : p.key));
    const t: RoomT = { fi, ri: roomIndex(doc.raw(), fi, s.key), key: s.key };
    out.split.push(splitRoom(doc, t, s.parts.map((p) => p.outline), { keep, keys, names: c.names }));
  }
  for (const m of plan.merge) {
    const c = choices.merge?.find((x) => m.keys.includes(x.keep));
    out.merged.push(mergeRooms(doc, fi, m.keys, m.outline, { keep: c?.keep ?? m.keep, name: c?.name, take: c?.take }));
  }
  return out;
}

/** wall.add / wall.delete / wall.move with the rooms repaired, as one edit: what roomChangeFor says, with
 *  the caller's choices. For wall.move the rooms follow as wall.move makes them (#214). */
export function changeBoundary(doc: HouseDocument, change: BoundaryChange, choices: RoomChoices = {}) {
  const plan = roomChangeFor(doc, change);
  const raw = doc.raw();
  let wall: unknown;
  if (change.op === 'wall.add') {
    const opts: WallAddOptions = { thickness: change.thickness, outer: change.outer, material: change.material, finish: change.finish, closed: change.closed };
    wall = addWalls(doc, floorIndex(raw, change.floor), addPoints(change), opts);
  } else if (change.op === 'wall.delete') wall = deleteWall(doc, parseWallRef(raw, change.wall), !!change.drop_refs);
  else wall = moveWall(doc, parseWallRef(raw, change.wall), change.by);
  const rooms = change.op === 'wall.move' ? { split: [], merged: [] } : applyRoomChange(doc, plan, choices);
  return { wall, rooms, plan };
}
