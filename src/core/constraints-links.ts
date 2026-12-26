// Relationships between walls, stairs and rooms (#213). Three kinds in `constraints:`:
//   - {id, kind: parallel, a: w-1, b: w-2, distance: 1.2}       # clear distance between the faces of two parallel walls
//   - {id, kind: stair, stair: s-1, wall: w-1, distance: 0}     # clear distance from the wall's face to the stair
//   - {id, kind: stair, stair: s-1, other: s-2, by: [0, 0]}     # south-west corner of s-1 minus that of s-2
//   - {id, kind: area, room: r-1, area: 14}                     # a wanted area: reported, never enforced
// The walls and stairs are fixed up after an edit like the other kinds (constraints.ts); walls move with the
// same moveWall as wall.move, so joined walls, openings and rooms follow. `room.reach-area` moves one chosen
// wall until a room has a wanted area. Pure: no DOM.
import { insideOrNull } from '../geom/room-inside.ts';
import { ConstraintError, type Constraint } from './constraints.ts';
import type { HouseDocument } from './document.ts';
import * as ops from './edit-ops.ts';
import { wallPlace } from './human.ts';
import { backsEdge, roomRing, signedArea } from './ops/room-follow.ts';
import { ensureStableId } from './stable-ids.ts';
import type { P2 } from './spec.ts';

export type LinkConstraint =
  | { id: string; kind: 'parallel'; a: string; b: string; distance: number }
  | { id: string; kind: 'stair'; stair: string; wall?: string; distance?: number; other?: string; by?: [number, number] }
  | { id: string; kind: 'area'; room: string; area: number };
export const isLink = (c: Constraint): c is LinkConstraint => c.kind === 'parallel' || c.kind === 'stair' || c.kind === 'area';

/** What a refusal is about, for the editor to say it in the user's language (src/app/editor.ts refusalWords). */
export interface LinkWhy { reason: 'skew' | 'held' | 'both' | 'stuck' | 'not-side' | 'same-area' | 'no-effect' | 'unreachable'; walls?: { side?: string; room?: string }[]; cause?: Error }

const TOL = 0.002;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const release = (id: string) => `release it first (constraint.remove {"id":"${id}"})`;

function fail(message: string, code: ConstraintError['code'], why?: LinkWhy, field?: string): never {
  const e = new ConstraintError(message, code, field);
  e.why = why;
  throw e;
}

function houseOf(doc: HouseDocument): any { try { return doc.house(); } catch { return null; } }

// ---- reading -----------------------------------------------------------------------------------

export interface WallState { fi: number; wi: number; a: P2; b: P2; u: P2; n: P2; t: number; curved: boolean }
export function wallOf(raw: any, house: any, ref: unknown): WallState | null {
  if (typeof ref !== 'string') return null;
  try {
    const { fi, wi } = ops.parseWallRef(raw, ref);
    const w = raw.floors[fi].walls[wi];
    const [a, b] = ops.line(w);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const built = house?.floors?.[fi]?.walls?.[wi];
    const t = built?.line?.[2] ?? built?.thickness ?? (typeof w?.thickness === 'number' ? w.thickness : 0.1);
    return { fi, wi, a, b, u, n: [-u[1], u[0]], t, curved: !Array.isArray(w) && (!!w.bulge || Array.isArray(w.through)) };
  } catch { return null; }
}

export interface StairState { fi: number; k: number; rect: number[] }
/** A stair by its `id`, else by its place ("ground.stairs[0]"). */
export function stairOf(raw: any, ref: unknown): StairState | null {
  if (typeof ref !== 'string') return null;
  const hits: StairState[] = [];
  (raw?.floors ?? []).forEach((f: any, fi: number) => (Array.isArray(f?.stairs) ? f.stairs : []).forEach((s: any, k: number) => {
    if (isObj(s) && s.id === ref && Array.isArray(s.rect)) hits.push({ fi, k, rect: s.rect.map(Number) });
  }));
  if (hits.length) return hits.length === 1 ? hits[0]! : null;
  const m = /^([^.\s]+)\.stairs\[(\d+)\]$/.exec(ref);
  if (!m) return null;
  const fi = (raw?.floors ?? []).findIndex((f: any) => String(f?.id) === m[1]), k = Number(m[2]);
  const s = raw?.floors?.[fi]?.stairs?.[k];
  return isObj(s) && Array.isArray(s.rect) ? { fi, k, rect: s.rect.map(Number) } : null;
}

export function roomAt(raw: any, ref: unknown, floor?: string) {
  if (typeof ref !== 'string') return null;
  try { const t = ops.findRoom(raw, ref, floor); return { ...t, room: raw.floors[t.fi].rooms[t.ri] }; } catch { return null; }
}

/** The room's floor area as the editor shows it (a floor opening without a stair taken off). */
export function areaOf(doc: HouseDocument, ref: string): number | null {
  const at = roomAt(doc.raw(), ref);
  const floor = at && houseOf(doc)?.floors?.[at.fi];
  const room = floor?.rooms?.find((r: any) => r.src === `${floor.id}.rooms[${at!.ri}]`);
  return room ? insideOrNull(floor, room)?.net ?? null : null;
}

const axisOf = (w: WallState): 0 | 1 | null => (Math.abs(w.u[1]) < 0.002 ? 1 : Math.abs(w.u[0]) < 0.002 ? 0 : null);
const skew = (a: WallState, b: WallState) => Math.abs(a.u[0] * b.u[1] - a.u[1] * b.u[0]) > 0.005;
const mid = (w: WallState): P2 => [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
/** b's signed distance from a's line, along a's normal. */
const off = (a: WallState, b: WallState) => dot(sub(mid(b), a.a), a.n);
const clearOf = (a: WallState, b: WallState) => Math.abs(off(a, b)) - (a.t + b.t) / 2;
/** The stair's side of an axis-aligned wall: +1 beyond it (north or east), -1 before it. */
const sideOf = (s: StairState, w: WallState, k: 0 | 1) => ((s.rect[k]! + s.rect[k + 2]!) / 2 >= w.a[k] ? 1 : -1);
const stairClear = (s: StairState, w: WallState, k: 0 | 1, side: number) => (side > 0 ? s.rect[k]! - (w.a[k] + w.t / 2) : w.a[k] - w.t / 2 - s.rect[k + 2]!);

/** How far a link is from holding, in metres (m² for an area); null when it cannot be read. */
export function linkOff(doc: HouseDocument, c: LinkConstraint): number | null {
  const raw = doc.raw(), house = houseOf(doc);
  if (c.kind === 'area') { const a = areaOf(doc, c.room); return a === null ? null : a - c.area; }
  if (c.kind === 'parallel') {
    const a = wallOf(raw, house, c.a), b = wallOf(raw, house, c.b);
    return a && b && !skew(a, b) ? clearOf(a, b) - c.distance : null;
  }
  const s = stairOf(raw, c.stair);
  if (!s) return null;
  if (c.other !== undefined) {
    const o = stairOf(raw, c.other);
    return o && c.by ? Math.hypot(s.rect[0]! - o.rect[0]! - c.by[0], s.rect[1]! - o.rect[1]! - c.by[1]) : null;
  }
  const w = wallOf(raw, house, c.wall), k = w && axisOf(w);
  return w && k !== null ? stairClear(s, w, k, sideOf(s, w, k)) - c.distance! : null;
}

/** The nodes a link ties: walls and stairs, by the floor and place they resolve to. */
function ends(raw: any, c: LinkConstraint): [string, string] | null {
  const wall = (ref: unknown) => { const w = wallOf(raw, null, ref); return w ? `w|${w.fi}|${w.wi}` : null; };
  const stair = (ref: unknown) => { const s = stairOf(raw, ref); return s ? `s|${s.fi}|${s.k}` : null; };
  if (c.kind === 'area') return null;
  const x = c.kind === 'parallel' ? wall(c.a) : stair(c.stair), y = c.kind === 'parallel' ? wall(c.b) : c.other !== undefined ? stair(c.other) : wall(c.wall);
  return x && y ? [x, y] : null;
}

/** Problems with the links: bad entries, references that are gone, conflicts and loops. */
export function checkLinks(raw: any, list: LinkConstraint[], idOf: (c: LinkConstraint) => string): { id: string; code: ConstraintError['code']; message: string }[] {
  const out: { id: string; code: ConstraintError['code']; message: string }[] = [];
  const taken = new Map<string, string>();       // one driven thing, one rule
  const parent = new Map<string, string>();
  const find = (x: string): string => { while (parent.has(x) && parent.get(x) !== x) x = parent.get(x)!; return x; };
  for (const c of list) {
    const id = idOf(c);
    const bad = (message: string, code: ConstraintError['code'] = 'invalid') => { out.push({ id, code, message: `${id}: ${message}` }); };
    const once = (key: string, what: string) => { if (taken.has(key)) { bad(`conflicts with ${taken.get(key)}: ${what}`, 'conflict'); return false; } taken.set(key, id); return true; };
    if (c.kind === 'area') {
      if (typeof c.room !== 'string') bad('an area constraint names a room');
      else if (!(typeof c.area === 'number' && c.area > 0)) bad('area is a number of square metres above 0');
      else { const r = roomAt(raw, c.room); if (!r) bad(`there is no room '${c.room}'`, 'broken'); else once(`r|${r.fi}|${r.ri}`, `room '${c.room}' already has a wanted area`); }
      continue;
    }
    if (c.kind === 'parallel') {
      if (typeof c.a !== 'string' || typeof c.b !== 'string') { bad('a parallel constraint names two walls, a and b'); continue; }
      if (!(typeof c.distance === 'number' && c.distance >= 0)) { bad('distance is a number of metres, 0 or more'); continue; }
      const a = wallOf(raw, null, c.a), b = wallOf(raw, null, c.b);
      if (!a || !b) { bad(`there is no wall '${a ? c.b : c.a}'`, 'broken'); continue; }
      if (a.fi !== b.fi) { bad('the two walls are on different floors'); continue; }
      if (a.wi === b.wi) { bad('a and b are the same wall'); continue; }
      if (a.curved || b.curved) { bad('a curved wall has no one distance to another wall: use straight walls'); continue; }
      if (skew(a, b)) { bad('the two walls are not parallel', 'cannot-hold'); continue; }
      if (Math.abs(off(a, b)) < 0.01) { bad('the two walls are on one line: there is no distance to keep'); continue; }
      const pair = [a.wi, b.wi].sort((x, y) => x - y).join(',');
      if (!once(`p|${a.fi}|${pair}`, 'these two walls already keep a distance')) continue;
    } else if (c.kind === 'stair') {
      if (typeof c.stair !== 'string' || (c.wall === undefined) === (c.other === undefined)) { bad('a stair constraint names a stair and either a wall or another stair (other)'); continue; }
      const s = stairOf(raw, c.stair);
      if (!s) { bad(`there is no one stair '${c.stair}'`, 'broken'); continue; }
      if (c.other !== undefined) {
        const o = stairOf(raw, c.other);
        if (!o) { bad(`there is no one stair '${c.other}'`, 'broken'); continue; }
        if (o.fi === s.fi) { bad('the other stair is on the same floor: align with a stair on the floor above or below'); continue; }
        if (!Array.isArray(c.by) || c.by.length !== 2 || !c.by.every(Number.isFinite)) { bad('by is [dx, dy] in metres'); continue; }
      } else {
        const w = wallOf(raw, null, c.wall), k = w && axisOf(w);
        if (!w) { bad(`there is no wall '${c.wall}'`, 'broken'); continue; }
        if (w.fi !== s.fi) { bad('the stair and the wall are on different floors'); continue; }
        if (w.curved || k === null) { bad('a stair is square to the plan: it can only be held to a straight wall running east-west or north-south', 'cannot-hold'); continue; }
        if (!(typeof c.distance === 'number' && Number.isFinite(c.distance))) { bad('distance is a number of metres'); continue; }
        if (!once(`s|${s.fi}|${s.k}|${k}`, `the stair is already held ${k ? 'north-south' : 'east-west'} by a wall`)) continue;
      }
    }
    const pair = ends(raw, c);
    if (!pair) continue;
    const [x, y] = pair.map(find) as [string, string];
    if (x === y) { bad('closes a loop of rules: a chain of walls and stairs must not come back to where it started; remove one of them', 'cycle'); continue; }
    parent.set(x, y); if (!parent.has(y)) parent.set(y, y);
  }
  return out;
}

export const describeLink = (c: LinkConstraint): string =>
  c.kind === 'parallel' ? `walls ${c.a} and ${c.b} ${r3(+c.distance)} m apart`
  : c.kind === 'area' ? `room ${c.room} wants ${r3(+c.area)} m²`
  : c.other !== undefined ? `stair ${c.stair} aligned with stair ${c.other}` : `stair ${c.stair} ${r3(+c.distance!)} m from wall ${c.wall}`;

// ---- holding them ------------------------------------------------------------------------------

export type LinkSnap = { raw: any; house: any };
const placeOf = (raw: any, ref: unknown) => { const w = wallOf(raw, null, ref); if (!w) return {}; const p = wallPlace(raw, w.fi, w.wi); return { side: p.side, room: p.room }; };

const wallMoved = (now: WallState, was: WallState | null) =>
  !!was && (Math.abs(now.t - was.t) > 5e-4 || [now.a, now.b].some((p) => Math.abs(dot(sub(p, was.a), was.n)) > 5e-4));

function moveStair(doc: HouseDocument, s: StairState, by: P2) {
  const rect = [s.rect[0]! + by[0], s.rect[1]! + by[1], s.rect[2]! + by[0], s.rect[3]! + by[1]].map(r3);
  doc.set(['floors', s.fi, 'stairs', s.k, 'rect'], rect);
}

/** Move walls and stairs until every link holds: the side that moved drives, else b (a wall), the stair (a
 *  wall holds it) or the stair named first. `list` has no entry with a problem (checkLinks). */
export function enforceLinks(doc: HouseDocument, before: LinkSnap | null, list: LinkConstraint[], moved: (c: LinkConstraint) => void = () => {}) {
  const links = list.filter((c) => c.kind !== 'area') as Exclude<LinkConstraint, { kind: 'area' }>[];
  if (!links.length) return;
  for (let pass = 0; pass <= links.length * 3 + 2; pass++) {
    const raw = doc.raw(), house = houseOf(doc);
    type Step = { sure: boolean; run(): void; c: LinkConstraint };
    const steps: Step[] = [];
    for (const c of links) {
      const step = stepFor(doc, raw, house, before, c);
      if (step) steps.push({ ...step, c });
    }
    if (!steps.length) return;
    // a link with one side moved goes first; only then one where neither did (a rule just added)
    const next = steps.find((s) => s.sure) ?? steps[0]!;
    next.run();
    moved(next.c);
  }
  fail(`constraints conflict: ${links.map((c) => c.id).join(', ')} cannot all hold at once`, 'conflict', { reason: 'both' });
}

/** What it takes to make `c` hold, or null when it does. */
function stepFor(doc: HouseDocument, raw: any, house: any, before: LinkSnap | null, c: Exclude<LinkConstraint, { kind: 'area' }>): { sure: boolean; run(): void } | null {
  const name = `${c.id} (${describeLink(c)})`;
  const both = (walls: unknown[]) => fail(`constraints conflict: both sides of ${name} moved and it no longer holds; move both by the same amount, move only one, or release ${c.id}`, 'conflict', { reason: 'both', walls: walls.map((w) => placeOf(raw, w)) });
  if (c.kind === 'parallel') {
    const a = wallOf(raw, house, c.a)!, b = wallOf(raw, house, c.b)!;
    if (skew(a, b)) fail(`constraint ${name}: the walls would no longer be parallel; ${release(c.id)}`, 'cannot-hold', { reason: 'skew', walls: [placeOf(raw, c.a), placeOf(raw, c.b)] });
    const a0 = before && wallOf(before.raw, before.house, c.a), b0 = before && wallOf(before.raw, before.house, c.b);
    if (Math.abs(clearOf(a, b) - c.distance) < TOL) return null;   // also after both turned or were mirrored
    const side = a0 && b0 && Math.abs(off(a0, b0)) > TOL ? Math.sign(off(a0, b0)) * Math.sign(dot(a0.n, a.n) || 1) : Math.sign(off(a, b)) || 1;
    const change = side * (c.distance + (a.t + b.t) / 2) - off(a, b);
    if (Math.abs(change) < TOL) return null;
    const ma = wallMoved(a, a0), mb = wallMoved(b, b0);
    return { sure: ma !== mb, run() {
      if (ma && mb) both([c.a, c.b]);
      const x = mb ? a : b, ref = mb ? c.a : c.b, s = mb ? -change : change;
      const kept = movedNow(doc, before);
      try { ops.moveWall(doc, { fi: x.fi, wi: x.wi }, [a.n[0] * s, a.n[1] * s]); }
      catch (e) { fail(`constraint ${name} cannot move wall ${ref}: ${(e as Error).message}`, 'cannot-hold', { reason: 'stuck', walls: [placeOf(raw, ref)], cause: e as Error }); }
      stayed(doc, before, kept, c, [placeOf(raw, c.a), placeOf(raw, c.b)]);
    } };
  }
  const s = stairOf(raw, c.stair)!, s0 = before && stairOf(before.raw, c.stair);
  if (c.other !== undefined) {
    const o = stairOf(raw, c.other)!, o0 = before && stairOf(before.raw, c.other);
    const dx = o.rect[0]! + c.by![0] - s.rect[0]!, dy = o.rect[1]! + c.by![1] - s.rect[1]!;
    if (Math.abs(dx) < TOL && Math.abs(dy) < TOL) return null;
    const corner = (x: StairState, y: StairState | null) => !!y && (Math.abs(x.rect[0]! - y.rect[0]!) > 5e-4 || Math.abs(x.rect[1]! - y.rect[1]!) > 5e-4);
    const ms = corner(s, s0), mo = corner(o, o0);
    return { sure: ms !== mo, run() {
      if (ms && mo) both([]);
      if (ms) moveStair(doc, o, [-dx, -dy]); else moveStair(doc, s, [dx, dy]);
    } };
  }
  const w = wallOf(raw, house, c.wall)!, k = axisOf(w);
  if (k === null) fail(`constraint ${name}: the wall would no longer run east-west or north-south; ${release(c.id)}`, 'cannot-hold', { reason: 'skew', walls: [placeOf(raw, c.wall)] });
  if (Math.abs(stairClear(s, w, k!, sideOf(s, w, k!)) - c.distance!) < TOL) return null;   // also after both turned or were mirrored
  const w0 = before && wallOf(before.raw, before.house, c.wall);
  const side = w0 && s0 && axisOf(w0) === k ? sideOf(s0, w0, k!) : sideOf(s, w, k!);
  const change = c.distance! - stairClear(s, w, k!, side);
  if (Math.abs(change) < TOL) return null;
  const edge = side > 0 ? k! : k! + 2;
  const ms = !!s0 && Math.abs(s.rect[edge]! - s0.rect[edge]!) > 5e-4, mw = wallMoved(w, w0);
  return { sure: ms !== mw, run() {
    if (ms && !mw) fail(`stair ${c.stair} is held by constraint ${name}: move the wall, or ${release(c.id)}`, 'driven', { reason: 'held', walls: [placeOf(raw, c.wall)] }, 'rect');
    if (ms && mw) both([c.wall]);
    moveStair(doc, s, k ? [0, side * change] : [side * change, 0]);
  } };
}

/** The lines of the walls the edit itself (or an earlier step) has moved, which a later step must leave. */
function movedNow(doc: HouseDocument, before: LinkSnap | null): { fi: number; wi: number; was: WallState }[] {
  if (!before) return [];
  const raw = doc.raw(), house = houseOf(doc);
  return (raw.floors ?? []).flatMap((f: any, fi: number) => (f.walls ?? []).flatMap((_: unknown, wi: number) => {
    const ref = `${f.id}.walls[${wi}]`, now = wallOf(raw, house, ref), was = wallOf(before.raw, before.house, ref);
    return now && was && wallMoved(now, was) ? [{ fi, wi, was: now }] : [];
  }));
}
function stayed(doc: HouseDocument, before: LinkSnap | null, kept: ReturnType<typeof movedNow>, c: LinkConstraint, walls: { side?: string; room?: string }[]) {
  const raw = doc.raw(), house = houseOf(doc);
  for (const k of kept) {
    const now = wallOf(raw, house, `${raw.floors[k.fi].id}.walls[${k.wi}]`);
    if (now && wallMoved(now, k.was)) fail(`constraints conflict: keeping ${c.id} (${describeLink(c)}) would move wall ${raw.floors[k.fi].id}.walls[${k.wi}] again, which this edit has already placed`, 'conflict', { reason: 'both', walls });
  }
}

// ---- adding ------------------------------------------------------------------------------------

type Len = (v: unknown, field: string) => number;

function pinWall(doc: HouseDocument, ref: unknown, field: string): string {
  if (typeof ref !== 'string' || !ref) fail(`${field} is required: a wall id`, 'invalid', undefined, field);
  let t: { fi: number; wi: number };
  try { t = ops.parseWallRef(doc.raw(), ref as string, field); } catch (e) { return fail((e as Error).message, 'broken', undefined, field); }
  return ensureStableId(doc, 'wall', ['floors', t.fi, 'walls', t.wi], true) ?? (ref as string);
}

/** A stair's own id, written when it has none, so the rule survives renumbering. */
function pinStair(doc: HouseDocument, ref: unknown, field: string): string {
  const s = typeof ref === 'string' ? stairOf(doc.raw(), ref) : null;
  if (!s) return fail(`there is no one stair '${String(ref)}' (give it as "ground.stairs[0]" or its id)`, 'broken', undefined, field);
  const path = ['floors', s.fi, 'stairs', s.k];
  const have = (doc.raw().floors[s.fi].stairs[s.k] as any).id;
  if (typeof have === 'string' && have) return have;
  const taken = new Set(JSON.stringify(doc.raw()).match(/s-\d+/g) ?? []);
  let n = 1; while (taken.has(`s-${n}`)) n++;
  doc.set([...path, 'id'], `s-${n}`);
  return `s-${n}`;
}

/** The entry constraint.add writes for a link kind: references made durable, values as they are now. */
export function buildLink(doc: HouseDocument, c: Record<string, unknown>, id: string, len: Len): LinkConstraint {
  if (c.kind === 'parallel') {
    const a = pinWall(doc, c.a, 'a'), b = pinWall(doc, c.b, 'b');
    const x = wallOf(doc.raw(), houseOf(doc), a)!, y = wallOf(doc.raw(), houseOf(doc), b)!;
    const distance = c.distance === undefined ? r3(Math.max(0, clearOf(x, y))) : r3(len(c.distance, 'distance'));
    return { id, kind: 'parallel', a, b, distance };
  }
  if (c.kind === 'area') {
    const at = roomAt(doc.raw(), c.room, c.floor === undefined ? undefined : String(c.floor));
    if (!at) fail(`there is no one room '${String(c.room)}'`, 'broken', undefined, 'room');
    const room = ensureStableId(doc, 'room', ['floors', at!.fi, 'rooms', at!.ri], true) ?? String(c.room);
    const area = c.area === undefined ? areaOf(doc, room) : Number(c.area);
    if (!(typeof area === 'number' && Number.isFinite(area) && area > 0)) fail('area is a number of square metres above 0', 'invalid', undefined, 'area');
    return { id, kind: 'area', room, area: Math.round(area! * 100) / 100 };
  }
  if ((c.wall === undefined) === (c.other === undefined)) fail('give wall or other (a stair on the floor above or below)', 'invalid', undefined, 'wall');
  const stair = pinStair(doc, c.stair, 'stair');
  if (c.other !== undefined) {
    const other = pinStair(doc, c.other, 'other');
    const s = stairOf(doc.raw(), stair)!, o = stairOf(doc.raw(), other)!;
    const by = c.by === undefined ? [s.rect[0]! - o.rect[0]!, s.rect[1]! - o.rect[1]!] : Array.isArray(c.by) && c.by.length === 2 ? c.by.map((v) => len(v, 'by')) : fail('by is [dx, dy]', 'invalid', undefined, 'by');
    return { id, kind: 'stair', stair, other, by: [r3(by[0]!), r3(by[1]!)] };
  }
  const wall = pinWall(doc, c.wall, 'wall');
  const w = wallOf(doc.raw(), houseOf(doc), wall)!, k = axisOf(w), s = stairOf(doc.raw(), stair)!;
  if (k === null) return { id, kind: 'stair', stair, wall, distance: 0 };   // checkLinks says why
  const distance = c.distance === undefined ? r3(stairClear(s, w, k, sideOf(s, w, k))) : r3(len(c.distance, 'distance'));
  return { id, kind: 'stair', stair, wall, distance };
}

// ---- reaching an area --------------------------------------------------------------------------

/** room.reach-area: move `wall` across itself until the room has `area` m² (default: its wanted area).
 *  `fix` keeps the other rules on a changed document; each try runs on a copy, so a refusal changes nothing. */
export function reachArea(doc: HouseDocument, c: Record<string, unknown>, fix: (d: HouseDocument, move: () => void) => void) {
  const raw = doc.raw();
  const at = roomAt(raw, c.room, c.floor === undefined ? undefined : String(c.floor));
  if (!at) fail(`there is no one room '${String(c.room)}'`, 'broken', undefined, 'room');
  let t: { fi: number; wi: number };
  try { t = ops.parseWallRef(raw, String(c.wall)); } catch (e) { return fail((e as Error).message, 'broken', undefined, 'wall'); }
  const wanted = c.area === undefined
    ? (Array.isArray(raw.constraints) ? raw.constraints : []).find((x: any) => x?.kind === 'area' && roomAt(raw, x.room)?.fi === at!.fi && roomAt(raw, x.room)?.ri === at!.ri)?.area
    : Number(c.area);
  if (!(typeof wanted === 'number' && Number.isFinite(wanted) && wanted > 0)) fail('give area (m²): the room has no wanted area', 'invalid', undefined, 'area');
  const label = String(at!.room.name ?? at!.key);
  const ring = roomRing(at!.room);
  const wall = wallOf(raw, houseOf(doc), c.wall)!;
  const where = placeOf(raw, c.wall);
  const notSide = () => fail(`that wall does not run along a side of the room '${label}'`, 'cannot-hold', { reason: 'not-side', walls: [where] }, 'wall');
  if (!ring || t!.fi !== at!.fi || wall.curved) notSide();
  const turn = signedArea(ring!) < 0 ? -1 : 1;
  let out: P2 | null = null, length = 0;
  ring!.forEach((a, i) => {
    const b = ring![(i + 1) % ring!.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L <= length || !backsEdge({ old: [wall.a, wall.b], thickness: wall.t }, a, b)) return;
    length = L; out = [turn * (b[1] - a[1]) / L, -turn * (b[0] - a[0]) / L];
  });
  if (!out) notSide();
  const now = areaOf(doc, at!.room.id ?? at!.key)!;
  const near = Math.max(0.005, length * 0.001);
  if (Math.abs(now - wanted!) <= near) fail(`room '${label}' already is ${r3(now)} m²`, 'cannot-hold', { reason: 'same-area' });

  const [ox, oy] = out as unknown as P2;
  const apply = (d: HouseDocument, s: number) => fix(d, () => { ops.moveWall(d, t!, [ox * s, oy * s]); });
  const cannot = (why: string, cause?: Error) => fail(`room '${label}' cannot reach ${r3(wanted!)} m² by moving wall ${String(c.wall)}: ${why}`, 'cannot-hold', { reason: cause ? 'unreachable' : 'no-effect', walls: [where], ...(cause ? { cause } : {}) });
  let s0 = 0, a0 = now, s = r3((wanted! - now) / length), got: number | null = null;
  for (let i = 0; i < 12; i++) {
    const d = doc.clone();
    try { apply(d, s); } catch (e) { cannot((e as Error).message, e as Error); }
    const area = areaOf(d, at!.room.id ?? at!.key);
    if (area === null) cannot('the room would be gone', new Error('the room would be gone'));
    if (Math.abs(area! - wanted!) <= near) { got = area!; break; }
    if (Math.abs(area! - a0) < 1e-4) cannot('moving it does not change the area (another side follows along)');
    const next = r3(s + (wanted! - area!) * (s - s0) / (area! - a0));
    if (next === s) { got = area!; break; }
    s0 = s; a0 = area!; s = next;
  }
  if (got === null) cannot('no position of it gives that area', new Error('no position of it gives that area'));
  apply(doc, s);
  return { op: 'room.reach-area', room: at!.key, wall: ops.wallSrc(doc.raw(), t!), by: r3(s), area: r3(areaOf(doc, at!.room.id ?? at!.key)!) };
}
