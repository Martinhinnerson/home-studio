// Relationships that hold while geometry moves (A2, #213), first slice. A house file may carry
//   constraints:
//     - {id: c1, kind: centre, opening: o-win, on: wall}                     # stays centred on its wall
//     - {id: c2, kind: centre, opening: o-win, on: room-side, room: hall, side: n}
//     - {id: c3, kind: gap, a: desk, b: shelf, axis: x, distance: 0.3}      # clear gap between footprints
//     - {id: c4, kind: offset, terrace: site:terrace:terrace, floor: ground, dz: -0.15}  # top = floor z + dz
// After every edit op (constraintHooks, given to applyCommands) the driven geometry is fixed up in the same
// batch, so the edit and its fix-up are one undo step. Which side drives: a wall's or room side's change
// re-centres its window; the item of a gap that moved drags its partner (and on along a chain); a floor's
// new level moves its terrace. Editing the driven value itself (sliding a centred window, raising a held
// terrace) is refused, as is a change two constraints cannot both follow. Conflicting constraints and a
// gap chain that loops are reported (checkConstraints) and refused when added. Parallel walls, stairs and a
// room's wanted area (kinds parallel, stair, area; op room.reach-area) are in constraints-links.ts.
import { buildLink, checkLinks, describeLink, enforceLinks, isLink, linkOff, reachArea, type LinkConstraint, type LinkWhy } from './constraints-links.ts';
import type { HouseDocument } from './document.ts';
import { OpError, parseOpeningRef } from './edit-ops.ts';
import * as ops from './edit-ops.ts';
import { defaultOpeningWidth, uidKey, uids } from './normalize.ts';
import { itemCorners } from './ops/select.ts';
import { roomRing, signedArea } from './ops/room-follow.ts';
import { ensureStableId, findStable } from './stable-ids.ts';
import { parseLength } from './units.ts';
import { levels } from '../geom/site-features.ts';
import type { P2 } from './spec.ts';

export type Side = 'n' | 'e' | 's' | 'w';
export type Constraint =
  | { id: string; kind: 'centre'; opening: string; on: 'wall' }
  | { id: string; kind: 'centre'; opening: string; on: 'room-side'; room: string; side: Side }
  | { id: string; kind: 'gap'; a: string; b: string; axis: 'x' | 'y'; distance: number }
  | { id: string; kind: 'offset'; terrace: string; floor: string; dz: number }
  | LinkConstraint;

/** A constraint op failed, or a constraint cannot hold: `code` says which. */
export class ConstraintError extends OpError {
  why?: LinkWhy;
  constructor(message: string, readonly code: 'invalid' | 'conflict' | 'cycle' | 'broken' | 'driven' | 'cannot-hold', field?: string) { super(message, field); }
}

/** The rules that moved something on a document since last asked: who is pulling, when a lock refuses the edit. */
const pulledOn = new WeakMap<HouseDocument, Constraint[]>();
const note = (doc: HouseDocument, c: Constraint) => { pulledOn.set(doc, [...(pulledOn.get(doc) ?? []), c]); };
export function takePulled(doc: HouseDocument): Constraint[] { const out = pulledOn.get(doc) ?? []; pulledOn.delete(doc); return out; }

export const CONSTRAINT_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'constraint.add', fields: ['id', 'kind', 'opening', 'on', 'room', 'side', 'a', 'b', 'axis', 'distance', 'terrace', 'floor', 'dz', 'stair', 'wall', 'other', 'by', 'area'],
    summary: 'keep a relationship while geometry moves (#213): kind centre {opening, on: wall | room-side (+ room, side n|e|s|w)} keeps a door or window centred; gap {a, b, axis x|y, distance (default: as now)} keeps two items\' clear gap, the partner of a moved one follows; offset {terrace, floor, dz (default: as now)} keeps a deck\'s or terrace\'s top dz above a floor\'s level; parallel {a, b (walls), distance (default: as now)} keeps the clear distance between two parallel walls, the other one follows; stair {stair, wall (+ distance) | other (a stair on the floor above or below, + by [dx, dy])} keeps a stair by a wall or over a stair; area {room, area (m²)} notes a wanted area (nothing moves). Applied at once; conflicts and loops are refused',
    example: '{"op":"constraint.add","kind":"centre","opening":"ground.walls[0].openings[0]","on":"wall"}' },
  { op: 'constraint.set', fields: ['id', 'distance'], summary: 'change the distance a gap, parallel or stair-and-wall rule keeps (metres or "90 cm"); the follower moves (b, or the stair)', example: '{"op":"constraint.set","id":"c1","distance":1.2}' },
  { op: 'room.reach-area', fields: ['room', 'floor', 'wall', 'area'], summary: 'move one wall of a room across itself until the room has `area` m² (default: its wanted area, constraint kind area); joined walls, rooms and rules follow; refused when it cannot be reached', example: '{"op":"room.reach-area","room":"hall","wall":"ground.walls[1]","area":14}' },
  { op: 'constraint.remove', fields: ['id'], summary: 'release a constraint by its id (constraints <house> lists them); the geometry stays where it is', example: '{"op":"constraint.remove","id":"c1"}' },
];
export const CONSTRAINT_OPS = new Set(CONSTRAINT_COMMANDS.map((c) => c.op));

const EPS = 0.0015;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const SIDES: Record<Side, P2> = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] };
const AX = { x: 0, y: 1 } as const;

// ---- reading -----------------------------------------------------------------------------------

/** The constraints in the file as given (entries that are not mappings are skipped; checkConstraints reports them). */
export function readConstraints(raw: any): Constraint[] {
  return (Array.isArray(raw?.constraints) ? raw.constraints : []).filter(isObj) as Constraint[];
}

/** The opening a constraint names: by durable id, else by its place. Null when gone. */
function openingOf(raw: any, ref: string) {
  try {
    const t = parseOpeningRef(raw, ref);
    const w = raw.floors[t.fi].walls[t.wi];
    const line: [P2, P2] = Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
    const o = w.openings[t.j];
    return { t, o, line, thickness: typeof w.thickness === 'number' ? w.thickness : null, width: openingWidth(raw, raw.floors[t.fi], o), offset: +o.offset };
  } catch { return null; }
}
function openingWidth(raw: any, floor: any, o: any): number {
  if (Array.isArray(o?.points)) return Math.max(...o.points.map((p: any) => +p[0]));
  return typeof o?.width === 'number' ? o.width : defaultOpeningWidth(raw, floor, o?.type ?? 'window');
}

/** An item (furniture, device, lamp, garden thing or feature) by uid: its entry, place and footprint. */
function itemOf(raw: any, uid: string) {
  for (const [key, u] of uids(raw)) {
    if (u !== uid) continue;
    const [sec, lst, i] = key.split('|');
    const holder = sec === 'site' ? raw.site : raw.floors.find((f: any) => isObj(f) && String(f.id) === sec);
    const entry = holder?.[lst]?.[+i];
    const c = itemCorners(entry);
    if (!c) return { entry, list: lst, centre: null, min: null, max: null };
    const min: P2 = [Math.min(...c.map((p) => p[0])), Math.min(...c.map((p) => p[1]))];
    const max: P2 = [Math.max(...c.map((p) => p[0])), Math.max(...c.map((p) => p[1]))];
    return { entry, list: lst, centre: centreOf(entry, min, max), min, max };
  }
  return null;
}
/** The point doc.moveItem places: `at`, a rect's middle, or a point group's centroid. */
function centreOf(e: any, min: P2, max: P2): P2 {
  if (Array.isArray(e?.at)) return [+e.at[0], +e.at[1]];
  if (Array.isArray(e?.points) && !Array.isArray(e?.rect)) {
    const n = e.points.length;
    return [e.points.reduce((s: number, p: any) => s + +p[0], 0) / n, e.points.reduce((s: number, p: any) => s + +p[1], 0) / n];
  }
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
}

function roomOf(raw: any, key: string) {
  try { const t = ops.findRoom(raw, key); return raw.floors[t.fi].rooms[t.ri]; } catch { return null; }
}

const floorZ = (house: any, id: string): number | null => house?.floors?.find((f: any) => String(f.id) === id)?.z ?? null;
function terraceTop(house: any, uid: string): number | null {
  const f = house?.site?.features?.find((x: any) => x.uid === uid);
  return f ? levels(f, house).top : null;
}

// ---- what a constraint wants -------------------------------------------------------------------

/** The offset that centres the opening of a centre constraint (null: the opening, room or side is gone). */
function centredOffset(raw: any, c: Extract<Constraint, { kind: 'centre' }>): { offset: number; width: number; length: number } | null {
  const o = openingOf(raw, c.opening);
  if (!o) return null;
  const [a, b] = o.line;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (c.on === 'wall') return { offset: r3((L - o.width) / 2), width: o.width, length: L };
  const room = roomOf(raw, c.room);
  const ring: P2[] | null = room ? roomRing(room) : null;
  if (!ring || !SIDES[c.side]) return null;
  const u: P2 = [(b[0] - a[0]) / (L || 1), (b[1] - a[1]) / (L || 1)];
  const turn = signedArea(ring) < 0 ? -1 : 1, want = SIDES[c.side];
  let best: { d: number; s0: number; s1: number } | null = null;
  ring.forEach((p: P2, i: number) => {
    const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const out: P2 = [turn * (q[1] - p[1]) / l, -turn * (q[0] - p[0]) / l];
    if (out[0] * want[0] + out[1] * want[1] < 0.99) return;   // not this side
    if (Math.abs((q[0] - p[0]) * u[1] - (q[1] - p[1]) * u[0]) / l > 0.01) return;   // not along the wall
    const d = Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]);
    const along = (v: P2) => (v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1];
    const s0 = Math.max(0, Math.min(along(p), along(q))), s1 = Math.min(L, Math.max(along(p), along(q)));
    if (s1 - s0 > EPS && (!best || d < best.d)) best = { d, s0, s1 };
  });
  const hit = best as { d: number; s0: number; s1: number } | null;
  if (!hit || hit.d > Math.max(0.6, (o.thickness ?? 0) / 2 + 0.05)) return null;
  return { offset: r3((hit.s0 + hit.s1) / 2 - o.width / 2), width: o.width, length: hit.s1 - hit.s0 };
}

/** The clear gap between two footprints along an axis, and which way b lies from a (+1 / -1). */
function gapOf(a: { centre: P2; min: P2; max: P2 }, b: { centre: P2; min: P2; max: P2 }, k: 0 | 1) {
  const dir = b.centre[k] >= a.centre[k] ? 1 : -1;
  return { gap: dir > 0 ? b.min[k] - a.max[k] : a.min[k] - b.max[k], dir };
}

// ---- checking the set --------------------------------------------------------------------------

export interface ConstraintProblem { id: string; code: ConstraintError['code']; message: string }

const describe = (c: Constraint): string =>
  isLink(c) ? describeLink(c) : c.kind === 'centre' ? `${c.opening} centred on ${c.on === 'wall' ? 'its wall' : `room ${c.room}'s ${c.side} side`}`
  : c.kind === 'gap' ? `${c.a} – ${c.b} gap ${r3(+c.distance)} m along ${c.axis}`
  : c.kind === 'offset' ? `${c.terrace} top at floor ${c.floor} ${+c.dz >= 0 ? '+' : ''}${r3(+c.dz)} m` : `unknown kind ${(c as any).kind}`;
export { describe as describeConstraint };

/** Every problem with the constraints: bad entries, references that are gone, conflicts and gap loops. */
export function checkConstraints(raw: any, list = readConstraints(raw)): ConstraintProblem[] {
  const out: ConstraintProblem[] = [];
  const idOf = (c: Constraint) => (typeof c.id === 'string' && c.id ? c.id : `constraints[${list.indexOf(c)}]`);
  const seen = new Map<string, string>();
  const ids = new Set<string>();
  const pairs = new Map<string, Constraint & { kind: 'gap' }>();
  for (const [n, c] of list.entries()) {
    const id = typeof c.id === 'string' && c.id ? c.id : `constraints[${n}]`;
    const bad = (message: string, code: ConstraintError['code'] = 'invalid') => out.push({ id, code, message: `${id}: ${message}` });
    if (ids.has(id)) bad('the id is given twice');
    ids.add(id);
    if (isLink(c)) continue;   // checkLinks, below
    if (c.kind === 'centre') {
      if (typeof c.opening !== 'string') { bad('a centre constraint names an opening'); continue; }
      if (c.on !== 'wall' && c.on !== 'room-side') { bad('on is wall or room-side'); continue; }
      if (c.on === 'room-side' && (typeof c.room !== 'string' || !SIDES[c.side])) { bad('on: room-side needs room and side (n, e, s or w)'); continue; }
      const o = openingOf(raw, c.opening);
      if (!o) { bad(`there is no opening '${c.opening}'`, 'broken'); continue; }
      if (c.on === 'room-side' && !centredOffset(raw, c)) { bad(`room '${c.room}' has no ${c.side} side along the wall of ${c.opening}`, 'broken'); continue; }
      const key = `o|${o.t.fi}|${o.t.wi}|${o.t.j}`;
      if (seen.has(key)) bad(`conflicts with ${seen.get(key)}: ${c.opening} is already centred by it, and one opening cannot be centred on two things`, 'conflict');
      else seen.set(key, id);
    } else if (c.kind === 'gap') {
      if (typeof c.a !== 'string' || typeof c.b !== 'string') { bad('a gap constraint names two items, a and b'); continue; }
      if (c.a === c.b) { bad('a and b are the same item'); continue; }
      if (c.axis !== 'x' && c.axis !== 'y') { bad('axis is x or y'); continue; }
      if (typeof c.distance !== 'number' || !Number.isFinite(c.distance)) { bad('distance is a number of metres'); continue; }
      let gone = false;
      for (const k of [c.a, c.b]) { const it = itemOf(raw, k); if (!it || !it.centre) { bad(`there is no item '${k}' with a place of its own`, 'broken'); gone = true; } }
      if (gone) continue;
      const key = [c.a, c.b].sort().join('|') + '|' + c.axis;
      const other = pairs.get(key);
      if (other) bad(`conflicts with ${other.id}: ${c.a} and ${c.b} already keep a gap along ${c.axis}${Math.abs(other.distance - c.distance) > EPS ? ` of ${r3(other.distance)} m, not ${r3(c.distance)} m` : ''}`, 'conflict');
      else pairs.set(key, { ...c, id });
    } else if (c.kind === 'offset') {
      if (typeof c.terrace !== 'string' || typeof c.floor !== 'string') { bad('an offset constraint names a terrace and a floor'); continue; }
      if (typeof c.dz !== 'number' || !Number.isFinite(c.dz)) { bad('dz is a number of metres'); continue; }
      const t = itemOf(raw, c.terrace);
      if (!t || t.list !== 'features' || !['terrace', 'deck'].includes(t.entry?.type)) { bad(`there is no terrace or deck '${c.terrace}'`, 'broken'); continue; }
      if (!raw.floors?.some((f: any) => String(f?.id) === c.floor)) { bad(`there is no floor '${c.floor}'`, 'broken'); continue; }
      const key = 't|' + c.terrace;
      if (seen.has(key)) bad(`conflicts with ${seen.get(key)}: ${c.terrace}'s height is already held by it`, 'conflict');
      else seen.set(key, id);
    } else bad(`unknown kind '${(c as any).kind}': centre, gap, offset, parallel, stair or area`);
  }
  // a gap chain that loops: union-find over the item pairs (two axes of one pair are one link)
  const parent = new Map<string, string>();
  const find = (x: string): string => { while (parent.has(x) && parent.get(x) !== x) x = parent.get(x)!; return x; };
  const linked = new Set<string>();
  for (const g of pairs.values()) {
    const pair = [g.a, g.b].sort().join('|');
    if (linked.has(pair)) continue;
    linked.add(pair);
    const ra = find(g.a), rb = find(g.b);
    if (ra === rb) { out.push({ id: g.id, code: 'cycle', message: `${g.id}: closes a loop of gaps through ${g.a} and ${g.b}: a chain of gaps must not come back to where it started; remove one of them` }); continue; }
    parent.set(ra, rb); if (!parent.has(rb)) parent.set(rb, rb);
  }
  out.push(...checkLinks(raw, list.filter(isLink), idOf));
  return out;
}

// ---- applying ----------------------------------------------------------------------------------

type Snap = { raw: any; house: any };
function houseOf(doc: HouseDocument): any { try { return doc.house(); } catch { return null; } }
const snap = (doc: HouseDocument): Snap => {
  const raw = doc.raw();
  return { raw, house: readConstraints(raw).some((c) => c.kind === 'offset' || c.kind === 'parallel' || c.kind === 'stair') ? houseOf(doc) : null };
};

/** Fix up the driven geometry after a change from `before` (null: nothing moved, as when a constraint is added).
 *  Throws ConstraintError when a constraint cannot hold or the change edits a driven value directly. On a free
 *  document (#914) a constraint that cannot hold, conflicts or lost what it names is left unmet, and kept: the house
 *  check names it (rule constraint). Editing a held value directly is refused either way, as the constraint is there
 *  to stop just that; a constraint being added (`only`) must hold. */
export function enforceConstraints(doc: HouseDocument, before: Snap | null, only?: string) {
  if (!doc.free || only !== undefined || !before) return enforceAll(doc, before, only);
  const all = readConstraints(doc.raw());
  if (!all.length) return;
  const problems = checkConstraints(doc.raw(), all), old = new Set(checkConstraints(before.raw, all).map((p) => p.id));
  if (problems.some((p) => p.code === 'invalid' && !old.has(p.id))) return enforceAll(doc, before);   // a bad entry: refused
  const skip = new Set(problems.map((p) => p.id));
  const text = doc.toString();
  try { return enforceAll(doc, before, undefined, skip); }
  catch (e) { if (!unmet(e)) throw e; doc.rollback(text); }
  // one at a time, in the order they are fixed up: each that holds is kept, each that cannot is left as it is
  const order = [...all.filter(isLink), ...all.filter((c) => !isLink(c))].filter((c) => !skip.has(c.id));
  for (const c of order) {
    const at = doc.toString();
    try { enforceAll(doc, before, c.id, skip); }
    catch (e) { if (!unmet(e)) throw e; doc.rollback(at); }
  }
}
/** A constraint that does not hold, as a free document leaves it (#914); not a held value edited directly. */
const unmet = (e: unknown) => e instanceof ConstraintError && (e.code === 'broken' || e.code === 'cannot-hold' || e.code === 'conflict' || e.code === 'cycle');

function enforceAll(doc: HouseDocument, before: Snap | null, only?: string, leave?: ReadonlySet<string>) {
  const all = readConstraints(doc.raw());
  if (!all.length) return;
  // a problem the house already had (reported by `constraints`) leaves that constraint out; a new one stops the edit
  const problems = checkConstraints(doc.raw(), all);
  const old = new Set(before ? checkConstraints(before.raw, all).map((p) => p.id) : all.filter((c) => c.id !== only).map((c) => c.id));
  const fresh = leave ? undefined : problems.find((p) => !old.has(p.id));
  if (fresh) {
    const c = all.find((x) => x.id === fresh.id);
    if (fresh.code === 'broken' && before && c) throw new ConstraintError(`${fresh.message}: this edit breaks constraint ${c.id} (${describe(c)}); release it first (constraint.remove {"id":"${c.id}"})`, 'broken');
    if (fresh.code === 'cannot-hold' && before && c && isLink(c)) {   // a wall that was turned, or bent
      const e = new ConstraintError(`${fresh.message.replace('are not parallel', 'would no longer be parallel')}; release it first (constraint.remove {"id":"${c.id}"})`, 'cannot-hold');
      e.why = { reason: 'skew' };
      throw e;
    }
    throw new ConstraintError(fresh.message, fresh.code);
  }
  const skip = new Set(problems.map((p) => p.id));
  const list = all.filter((c) => !skip.has(c.id) && (!only || c.id === only));
  enforceLinks(doc, before, list.filter(isLink), (c) => note(doc, c));   // walls first: what is centred on them follows
  for (const c of list) if (c.kind === 'centre') centre(doc, before, c);
  gaps(doc, before, list.filter((c) => c.kind === 'gap') as any);
  for (const c of list) if (c.kind === 'offset') offset(doc, before, c);
}

function centre(doc: HouseDocument, before: Snap | null, c: Extract<Constraint, { kind: 'centre' }>) {
  const raw = doc.raw(), want = centredOffset(raw, c)!, o = openingOf(raw, c.opening)!;
  if (Math.abs(o.offset - want.offset) < EPS) return;
  if (before) {
    const was = centredOffset(before.raw, c), prev = openingOf(before.raw, c.opening);
    if (was && prev && Math.abs(was.offset - want.offset) < EPS && Math.abs(was.width - want.width) < EPS && Math.abs(prev.offset - o.offset) > EPS) {
      throw new ConstraintError(`${c.opening} is held centred by constraint ${c.id} (${describe(c)}): release it first (constraint.remove {"id":"${c.id}"})`, 'driven', 'opening');
    }
  }
  try { ops.moveOpening(doc, o.t, { fromStart: want.offset }); }
  catch (e) { throw new ConstraintError(`constraint ${c.id} (${describe(c)}) cannot hold: ${(e as Error).message}`, 'cannot-hold'); }
  note(doc, c);
}

function offset(doc: HouseDocument, before: Snap | null, c: Extract<Constraint, { kind: 'offset' }>) {
  const house = houseOf(doc);
  const fz = floorZ(house, c.floor), top = terraceTop(house, c.terrace);
  if (fz === null || top === null) throw new ConstraintError(`constraint ${c.id}: cannot read the levels of ${c.terrace} and floor ${c.floor}`, 'broken');
  const delta = fz + c.dz - top;
  if (Math.abs(delta) < EPS) return;
  if (before?.house) {
    const fz0 = floorZ(before.house, c.floor), top0 = terraceTop(before.house, c.terrace);
    if (fz0 !== null && Math.abs(fz0 - fz) < EPS && top0 !== null && Math.abs(top0 - top) > EPS) {
      throw new ConstraintError(`${c.terrace}'s height is held ${r3(c.dz)} m from floor ${c.floor} by constraint ${c.id}: release it first (constraint.remove {"id":"${c.id}"}) or change its dz`, 'driven', 'z');
    }
  }
  const { path, item } = doc.findItem(c.terrace)!;
  doc.set([...path, 'z'], r3((typeof item.z === 'number' ? item.z : 0) + delta));
  note(doc, c);
}

type Foot = { centre: P2; min: P2; max: P2 };
function gaps(doc: HouseDocument, before: Snap | null, list: Extract<Constraint, { kind: 'gap' }>[]) {
  if (!list.length) return;
  const raw = doc.raw();
  const now = new Map<string, Foot>(), moved = new Map<string, P2>();
  for (const c of list) for (const k of [c.a, c.b]) {
    if (now.has(k)) continue;
    now.set(k, itemOf(raw, k) as Foot);
    const was = before && itemOf(before.raw, k);
    if (was?.centre) {
      const d: P2 = [now.get(k)!.centre[0] - was.centre[0], now.get(k)!.centre[1] - was.centre[1]];
      const resized = ['min', 'max'].some((m) => (was as any)[m].some((v: number, i: number) => Math.abs(v + d[i] - (now.get(k) as any)[m][i]) > EPS));
      // a turned one moved too, also when it stands where it did (a building turned about it, #601)
      if (Math.hypot(d[0], d[1]) > EPS || resized || (was.entry?.rot ?? 0) !== ((now.get(k) as any).entry?.rot ?? 0)) moved.set(k, d);
    }
  }
  // each linked group: the items that moved drive; with none, each a drives its b (a constraint just added, or held)
  const links = new Map<string, Extract<Constraint, { kind: 'gap' }>[]>();
  for (const c of list) for (const k of [c.a, c.b]) links.set(k, [...(links.get(k) ?? []), c]);
  const done = new Set<string>();
  const placed = new Map<string, P2>();   // item → how far it has moved in this edit
  const queue: string[] = [];
  const holds = (c: Extract<Constraint, { kind: 'gap' }>) => Math.abs(gapOf(now.get(c.a)!, now.get(c.b)!, AX[c.axis]).gap - c.distance) < EPS;
  const groups: string[][] = [];
  for (const k of links.keys()) {
    if (done.has(k)) continue;
    const g: string[] = [], st = [k];
    done.add(k);
    while (st.length) { const x = st.pop()!; g.push(x); for (const c of links.get(x)!) for (const y of [c.a, c.b]) if (!done.has(y)) { done.add(y); st.push(y); } }
    groups.push(g);
  }
  for (const g of groups) {
    const drivers = g.filter((k) => moved.has(k));
    const members = list.filter((c) => g.includes(c.a));
    if (!drivers.length && members.every(holds)) continue;
    const roots = drivers.length ? drivers : [members.find((c) => !holds(c))!.a];
    for (const r of roots) { placed.set(r, moved.get(r) ?? [0, 0]); queue.push(r); }
    while (queue.length) {
      const u = queue.shift()!;
      for (const c of links.get(u)!) {
        const v = c.a === u ? c.b : c.a;
        if (placed.has(v)) {
          if (!holds(c)) throw new ConstraintError(`constraints conflict: ${c.a} and ${c.b} both moved, and the gap ${c.id} (${describe(c)}) no longer holds; move them together or release ${c.id}`, 'conflict');
          continue;
        }
        const by = placed.get(u)!, k = AX[c.axis];
        const own = moved.get(v) ?? [0, 0];
        const shift: P2 = [by[0] - own[0], by[1] - own[1]];
        const fu = now.get(u)!, fv = now.get(v)!;
        const next: Foot = { centre: [fv.centre[0] + shift[0], fv.centre[1] + shift[1]], min: [fv.min[0] + shift[0], fv.min[1] + shift[1]], max: [fv.max[0] + shift[0], fv.max[1] + shift[1]] };
        const { gap, dir } = gapOf(fu, next, k);
        const fix = (c.distance - gap) * dir;
        next.centre[k] += fix; next.min[k] += fix; next.max[k] += fix;
        const total: P2 = [shift[0] + (k === 0 ? fix : 0), shift[1] + (k === 1 ? fix : 0)];
        if (Math.hypot(total[0], total[1]) > 5e-4) {
          const at = doc.findItem(v)!.item.at;
          const to = [r3(next.centre[0]), r3(next.centre[1])];
          try { doc.moveItem(v, Array.isArray(at) && at.length === 3 ? [...to, +at[2]] : to); }
          catch (e) { throw new ConstraintError(`constraint ${c.id} (${describe(c)}) cannot move ${v}: ${(e as Error).message}`, 'cannot-hold'); }
          note(doc, c);
        }
        now.set(v, next);
        placed.set(v, [own[0] + total[0], own[1] + total[1]]);
        queue.push(v);
      }
    }
  }
}

/** The state before an edit that enforceConstraints needs, or null when the house has no constraints. */
export const constraintSnap = (doc: HouseDocument): Snap | null => (readConstraints(doc.raw()).length ? snap(doc) : null);

/** Remove the constraints whose opening, room, item or floor this edit took away; the ones removed. For an editor, where
 *  deleting a thing is a plain wish; the command line refuses instead (enforceConstraints). */
export function releaseGone(doc: HouseDocument, before: Snap): Constraint[] {
  const old = new Set(checkConstraints(before.raw).map((p) => p.id));
  const gone = new Set(checkConstraints(doc.raw()).filter((p) => p.code === 'broken' && !old.has(p.id)).map((p) => p.id));
  const out = readConstraints(doc.raw()).filter((c) => gone.has(c.id));
  for (const c of out) runConstraintOp(doc, { op: 'constraint.remove', id: c.id });
  return out;
}

/** Hooks for applyCommands (src/app/commands.ts): each op's change is followed by the constraints' fix-up,
 *  inside the same batch (one undo step). Cheap when the house has no constraints. */
export function constraintHooks(batch: readonly unknown[] = []) {
  let before: Snap | null = null;
  const moves = (i: number) => (batch[i] as any)?.op === 'wall.move';
  return {
    before(_i: number, _c: Record<string, unknown>, doc: HouseDocument): void {
      before ??= Array.isArray(doc.raw().constraints) && doc.raw().constraints.length ? snap(doc) : null;
    },
    after(i: number, doc: HouseDocument): void {
      // wall.move ops in a row on a house with tied walls count as one move: moving both is not dragging one back
      if (before && moves(i) && moves(i + 1) && readConstraints(doc.raw()).some((c) => c.kind === 'parallel' || c.kind === 'stair')) return;
      if (before) enforceConstraints(doc, before);
      before = null;
    },
  };
}

// ---- the ops -----------------------------------------------------------------------------------

function len(v: unknown, field: string): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') { const r = parseLength(v, { signed: true }); if (r.ok) return r.metres; throw new ConstraintError(`${field}: ${r.message}`, 'invalid', field); }
  throw new ConstraintError(`${field} is a length in metres`, 'invalid', field);
}
const str = (v: unknown, field: string): string => {
  if (typeof v !== 'string' || !v) throw new ConstraintError(`${field} is required: an id`, 'invalid', field);
  return v;
};

/** Gives an item without an explicit id its uid as one, so a reference to it survives renumbering. */
function pinItem(doc: HouseDocument, uid: string, field: string): string {
  const hit = doc.findItem(uid);
  if (!hit) throw new ConstraintError(`there is no item '${uid}'`, 'broken', field);
  if (hit.item.id === undefined || hit.item.id === null || hit.item.id === '') doc.set([...hit.path, 'id'], uid);
  return uid;
}

/** constraint.add / constraint.remove on a document. Returns what changed, for the batch's changes. */
export function runConstraintOp(doc: HouseDocument, c: Record<string, unknown>): Record<string, unknown> {
  const raw = doc.raw();
  if (c.op === 'constraint.remove') {
    const id = str(c.id, 'id');
    const k = readConstraints(raw).findIndex((x) => x.id === id);
    if (k < 0) throw new ConstraintError(`there is no constraint '${id}'${raw.constraints?.length ? `; constraints are ${readConstraints(raw).map((x) => x.id).join(', ')}` : ''}`, 'invalid', 'id');
    if (raw.constraints.length === 1) doc.remove(['constraints']); else doc.remove(['constraints', raw.constraints.indexOf(raw.constraints.find((x: any) => isObj(x) && x.id === id))]);
    return { op: 'constraint.remove', id };
  }
  if (c.op === 'room.reach-area') return reachArea(doc, c, (d, move) => { const was = snap(d); move(); enforceConstraints(d, was); });
  if (c.op === 'constraint.set') {
    const id = str(c.id, 'id');
    const k = (Array.isArray(raw.constraints) ? raw.constraints : []).findIndex((x: any) => isObj(x) && x.id === id);
    if (k < 0) throw new ConstraintError(`there is no constraint '${id}'`, 'invalid', 'id');
    const rule = raw.constraints[k] as Constraint;
    if (!(rule.kind === 'gap' || rule.kind === 'parallel' || (rule.kind === 'stair' && rule.wall !== undefined))) throw new ConstraintError(`constraint ${id} has no distance to set: gap, parallel and stair-and-wall rules do`, 'invalid', 'id');
    const distance = r3(len(c.distance, 'distance'));
    if (rule.kind === 'parallel' && distance < 0) throw new ConstraintError('distance is 0 or more', 'invalid', 'distance');
    doc.set(['constraints', k, 'distance'], distance);
    enforceConstraints(doc, snap(doc));   // nothing has moved yet: b, or the stair, goes
    return { op: 'constraint.set', id, distance };
  }
  if (c.op !== 'constraint.add') throw new ConstraintError(`unknown op ${String(c.op)}`, 'invalid', 'op');
  const allowed: Record<string, string[]> = { centre: ['opening', 'on', 'room', 'side'], gap: ['a', 'b', 'axis', 'distance'], offset: ['terrace', 'floor', 'dz'], parallel: ['a', 'b', 'distance'], stair: ['stair', 'wall', 'other', 'distance', 'by'], area: ['room', 'floor', 'area'] };
  const kind = c.kind as string;
  if (!allowed[kind]) throw new ConstraintError('kind is centre, gap, offset, parallel, stair or area', 'invalid', 'kind');
  for (const k of Object.keys(c)) if (!['op', 'as', 'id', 'kind', ...allowed[kind]].includes(k) && c[k] !== undefined) throw new ConstraintError(`${k} is not for a ${kind} constraint`, 'invalid', k);
  const taken = new Set(readConstraints(raw).map((x) => x.id));
  let id: string;
  if (c.id !== undefined) { id = str(c.id, 'id'); if (!/^[A-Za-z][\w-]{0,40}$/.test(id)) throw new ConstraintError('a constraint id is a short name starting with a letter', 'invalid', 'id'); if (taken.has(id)) throw new ConstraintError(`constraint id '${id}' is taken`, 'invalid', 'id'); }
  else { let n = 1; while (taken.has(`c${n}`)) n++; id = `c${n}`; }
  let entry: Constraint;
  let was: Snap | null = null;
  if (kind === 'parallel' || kind === 'stair' || kind === 'area') {
    entry = buildLink(doc, c, id, len);
  } else if (kind === 'centre') {
    const ref = str(c.opening, 'opening');
    let t;
    try { t = parseOpeningRef(raw, ref); } catch (e) { throw new ConstraintError((e as Error).message, 'broken', 'opening'); }
    const opening = ensureStableId(doc, 'opening', ['floors', t.fi, 'walls', t.wi, 'openings', t.j], true) ?? ref;   // durable: survives a split or reorder
    const on = c.on ?? 'wall';
    if (on === 'wall') entry = { id, kind: 'centre', opening, on: 'wall' };
    else if (on === 'room-side') {
      const side = String(c.side ?? '') as Side;
      if (!SIDES[side]) throw new ConstraintError('side is n, e, s or w', 'invalid', 'side');
      const roomRef = str(c.room, 'room');
      try { ops.findRoom(raw, roomRef); } catch (e) { throw new ConstraintError((e as Error).message, 'broken', 'room'); }
      entry = { id, kind: 'centre', opening, on: 'room-side', room: roomRef, side };
    } else throw new ConstraintError('on is wall or room-side', 'invalid', 'on');
  } else if (kind === 'gap') {
    const a = pinItem(doc, str(c.a, 'a'), 'a'), b = pinItem(doc, str(c.b, 'b'), 'b');
    const fa = itemOf(doc.raw(), a), fb = itemOf(doc.raw(), b);
    if (!fa?.centre) throw new ConstraintError(`${a} has no place of its own`, 'invalid', 'a');
    if (!fb?.centre) throw new ConstraintError(`${b} has no place of its own`, 'invalid', 'b');
    const axis = c.axis === undefined ? (Math.abs(fb.centre[0] - fa.centre[0]) >= Math.abs(fb.centre[1] - fa.centre[1]) ? 'x' : 'y') : c.axis;
    if (axis !== 'x' && axis !== 'y') throw new ConstraintError('axis is x or y', 'invalid', 'axis');
    const distance = c.distance === undefined ? r3(gapOf(fa as Foot, fb as Foot, AX[axis]).gap) : r3(len(c.distance, 'distance'));
    entry = { id, kind: 'gap', a, b, axis, distance };
  } else {
    const terrace = pinItem(doc, str(c.terrace, 'terrace'), 'terrace');
    const floor = str(c.floor, 'floor');
    let dz: number;
    if (c.dz !== undefined) dz = r3(len(c.dz, 'dz'));
    else {
      const h = houseOf(doc), fz = floorZ(h, floor), top = terraceTop(h, terrace);
      if (fz === null) throw new ConstraintError(`there is no floor '${floor}'`, 'broken', 'floor');
      if (top === null) throw new ConstraintError(`there is no terrace or deck '${terrace}'`, 'broken', 'terrace');
      dz = r3(top - fz);
    }
    entry = { id, kind: 'offset', terrace, floor, dz };
  }
  if (entry.kind === 'parallel' || entry.kind === 'stair') was = { raw: doc.raw(), house: houseOf(doc) };   // references pinned, nothing moved yet
  const next = [...readConstraints(doc.raw()), entry];
  const mine = checkConstraints(doc.raw(), next).filter((p) => p.id === id);
  if (mine.length) throw new ConstraintError(mine[0].message, mine[0].code, mine[0].code === 'invalid' ? undefined : 'kind');
  if (Array.isArray(doc.raw().constraints)) doc.insert(['constraints'], doc.raw().constraints.length, entry);
  else doc.set(['constraints'], [entry]);
  // make it hold now; a moved wall or stair takes what other rules tie to it
  if (was) enforceConstraints(doc, was);
  else if (entry.kind !== 'area') enforceConstraints(doc, null, id);
  return { op: 'constraint.add', id, constraint: entry };
}

/** The constraints with whether each holds now, and the problems with the set (for `home-studio constraints`). */
export function listConstraints(doc: HouseDocument) {
  const raw = doc.raw();
  const list = readConstraints(raw);
  const problems = checkConstraints(raw, list);
  const house = list.some((c) => c.kind === 'offset') ? houseOf(doc) : null;
  const rows = list.map((c) => {
    let off: number | null = null;
    try {
      if (c.kind === 'centre') { const w = centredOffset(raw, c), o = openingOf(raw, c.opening); if (w && o) off = o.offset - w.offset; }
      else if (c.kind === 'gap') { const a = itemOf(raw, c.a), b = itemOf(raw, c.b); if (a?.centre && b?.centre) off = gapOf(a as Foot, b as Foot, AX[c.axis]).gap - c.distance; }
      else if (isLink(c)) off = linkOff(doc, c);
      else if (c.kind === 'offset') { const fz = floorZ(house, c.floor), top = terraceTop(house, c.terrace); if (fz !== null && top !== null) off = top - (fz + c.dz); }
    } catch { off = null; }
    const own = problems.filter((p) => p.id === c.id).map((p) => p.message);
    return { ...c, text: describe(c), holds: off !== null && Math.abs(off) < EPS, ...(off !== null && Math.abs(off) >= EPS ? { off: r3(off) } : {}), ...(own.length ? { problems: own } : {}) };
  });
  return { constraints: rows, problems };
}
