// What changed from one state of a house to another, as an edit batch (#815): `home-studio ha draft … changes` writes the
// edits made in Home Assistant's panel as operations that `home-studio edit` takes, for a house that is made by replaying
// batches. Nothing is believed: every operation is tried on a copy, kept only when it brings the copy nearer to the other
// house, and in the end the whole batch is replayed on the first text and held against the second house as data. What no
// operation can say, or what comes out otherwise, is listed as not covered. Pure: text in, operations out.
//
// `gapsOf` is the measure: one entry for each thing, or field of a thing, that still differs, by the merge's own matching
// (core/alternatives.ts). An operation may bring small differences while it takes a larger one away (a wall end moves the
// doors on it), so places of walls and floors weigh more than what stands on them. The sum only falls, so it ends.
import { parse } from 'yaml';
import { COMMANDS } from '../app/commands.ts';
import { elements, pairList, wallOfKey, type Element } from './alternatives.ts';
import { certaintyCheck, findMarked, type CertaintyResult } from './certainty.ts';
import { marksOf, parseProvenance, QUANTITIES, type CertaintyKind } from './certainty-format.ts';
import { applyWithConstraints, stageWithConstraints } from './constraints-stage.ts';
import { CONSTRAINT_COMMANDS } from './constraints.ts';
import { HouseDocument } from './document.ts';
import { hiddenIds } from './hidden.ts';
import { uidKey, uids } from './normalize.ts';
import { SITE_FIELDS } from './ops/settings.ts';

export type Op = { op: string; [field: string]: unknown };
type Obj = Record<string, any>;
type Path = (string | number)[];

/** Something the batch does not bring over. `key` is the merge's name for the thing, with the field. */
export interface Uncovered { key: string; /** the merge's name for the thing alone */ thing: string; what: 'missing' | 'extra' | 'different' | 'order'; here?: unknown; there?: unknown; why: string }
/** A confirmed measurement that the change alters: the replay needs --unlock, with --reconfirm when it stays confirmed there. */
export interface Locked { id: string; quantity: string; from: string; to: string; reconfirm: boolean }
export interface HouseBatch {
  /** each fits one `home-studio edit`; the next goes onto the result of the one before */
  batches: Op[][];
  /** replayed on the first text, the batches give the second house as data */
  whole: boolean;
  uncovered: Uncovered[];
  /** for each batch, what it needs unlocked */
  locked: Locked[][];
  /** things that go away with confirmed measurements: allowed, but not without a word */
  deleted: { id: string; confirmed: string[] }[];
}

/** What one `home-studio edit` takes, less two operations for the unlocks a person adds. */
export const BATCH_LIMIT = { ops: 98, bytes: 60_000 };

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'undefined';
const same = (a: unknown, b: unknown) => a === b || canon(a) === canon(b);

// ---- one way of writing for both ----------------------------------------------------------------------------------

const TOP_LISTS = ['views', 'sheets', 'sections', 'circuits', 'constraints', 'paths', 'collections', 'ha_sensors', 'buildings', 'material_favourites', 'materials', 'components', 'opening_styles', 'models', 'house_parts'];
const FLOOR_LISTS = ['walls', 'rooms', 'furniture', 'devices', 'lamps', 'motion', 'leaks', 'power', 'stairs', 'balconies', 'blocks', 'chimneys', 'voids', 'hidden'];
const SITE_LISTS = ['features', 'outdoor', 'ramps', 'plantings', 'limits'];
const IN_LISTS: Record<string, string[]> = { walls: ['openings', 'electrical'], features: ['gates'], blocks: ['cuts'], chimneys: ['openings'], roofs: ['dormers', 'windows', 'solar'] };

/** The house as data, in one way of writing: a wall [x0, y0, x1, y1] as from and to, an empty list of things as none, marks
 *  in one order. Nothing else is evened out. */
export function asData(raw: any): any {
  const empty = (v: unknown) => (Array.isArray(v) ? !v.length : isObj(v) && !Object.keys(v).length);
  const without = (o: Obj, keys: readonly string[]): Obj => Object.fromEntries(Object.entries(o).filter(([k, v]) => !(keys.includes(k) && empty(v))));
  const marks = (o: Obj): Obj => { for (const k of ['confirmed', 'guessed']) if (Array.isArray(o[k])) o[k] = [...o[k]].sort(); return o; };
  const thing = (v: unknown, list: string): unknown => {
    if (list === 'walls' && Array.isArray(v) && v.length === 4) return { from: [v[0], v[1]], to: [v[2], v[3]] };
    if (!isObj(v)) return v;
    const o = marks(without(v, IN_LISTS[list] ?? []));
    if (list === 'walls' && Array.isArray(o.openings)) o.openings = o.openings.map((x) => thing(x, 'openings'));
    return o;
  };
  const lists = (o: Obj): Obj => { for (const [k, v] of Object.entries(o)) if (Array.isArray(v)) o[k] = v.map((x) => thing(x, k)); return marks(o); };
  if (!isObj(raw)) return raw;
  const out = without(raw, TOP_LISTS);
  if (Array.isArray(out.floors)) out.floors = out.floors.map((f: unknown) => (isObj(f) ? lists(without(f, FLOOR_LISTS)) : f));
  if (isObj(out.site)) out.site = lists(without(out.site, SITE_LISTS));
  return out;
}

// ---- what still differs -------------------------------------------------------------------------------------------

interface Gap extends Omit<Uncovered, 'why' | 'thing'> { cost: number; /** the thing it is of */ el: string }
type Gaps = Map<string, Gap>;
/** Ends the key of a list's order: nothing a thing or a floor can be called. */
const ORDER = '\u0000order';

/** What a thing weighs that is there on one side only: the sum of its parts and a little for itself, so that bringing one
 *  part of it is always a step nearer. */
const weight = (v: unknown): number => (Array.isArray(v) ? v.reduce((n: number, x) => n + weight(x), 0.5) : isObj(v) ? Object.values(v).reduce((n: number, x) => n + weight(x), 0.5) : 1);
const things = (v: unknown): v is unknown[] => Array.isArray(v) && v.some(isObj);
/** Lists that are one value, not things of their own. */
const VALUE_LISTS = new Set(['parts', 'mix', 'buildup', 'layers', 'options', 'steps', 'stations', 'widths', 'sculpt', 'overrides', 'sides', 'buildup_zones', 'n', 's', 'e', 'w', 'left', 'right', 'keyframes']);

function deep(a: unknown, b: unknown, key: string, el: string, out: Gaps): void {
  if (same(a, b)) return;
  const put = (k: string, what: Gap['what'], cost: number) => out.set(k, { key: k, el, what, cost, ...(a !== undefined ? { here: a } : {}), ...(b !== undefined ? { there: b } : {}) });
  const one = a === undefined ? b : b === undefined ? a : undefined, list = things(one) && !VALUE_LISTS.has(key.slice(key.lastIndexOf('.') + 1));
  if (a === undefined || b === undefined) {
    if (!isObj(one) && !list) return void put(key, a === undefined ? 'missing' : 'extra', weight(one));
    put(key, a === undefined ? 'missing' : 'extra', 0.5);
    return deep(a ?? (list ? [] : {}), b ?? (list ? [] : {}), key, el, out);
  }
  if (isObj(a) && isObj(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) deep(a[k], b[k], `${key}.${k}`, el, out); return; }
  if (Array.isArray(a) && Array.isArray(b) && (things(a) || things(b)) && !VALUE_LISTS.has(key.slice(key.lastIndexOf('.') + 1))) {
    const pairs = pairList(a, b), used = new Set(pairs.map((p) => p?.at));
    b.forEach((x, j) => deep(pairs[j] ? a[pairs[j]!.at] : undefined, x, `${key}[${pairs[j] ? pairs[j]!.at : `+${j}`}]`, el, out));
    a.forEach((x, i) => { if (!used.has(i)) deep(x, undefined, `${key}[${i}]`, el, out); });
    if (outOfOrder(pairs.flatMap((p) => (p ? [p.at] : [])))) out.set(`${key}${ORDER}`, { key, el, what: 'order', cost: 0.5 });
    return;
  }
  const field = key.slice(key.lastIndexOf('.') + 1), kind = el.split('/')[1];
  put(key, 'different', kind === 'walls' && (field === 'from' || field === 'to') && !wallOfKey(el) ? 60 : kind === 'floor' && (field === 'z' || field === 'height') ? 400 : 1);
}
const outOfOrder = (at: number[]) => at.some((x, i) => i > 0 && x < at[i - 1]!);

/** A thing that is there on one side only, over its parts. A wall weighs more than one that has both ends elsewhere, so that
 *  a wall that moved and got an id in the same edit is moved, not deleted and drawn again. */
const lone = (list: string) => (list.endsWith('/walls') ? 150 : 5);
interface View { gaps: Gaps; cost: number; here: Map<string, Element>; there: Map<string, Element> }
function look(work: any, goal: any): View {
  const w = asData(work), here = elements(w), there = elements(goal, w), gaps: Gaps = new Map(), order = new Map<string, [number, number][]>();
  for (const [key, g] of there) {
    const x = here.get(key), list = key.slice(0, key.lastIndexOf('/')), floor = key.endsWith('/floor') && key.split('/').length === 2;
    if (!x && key.startsWith('top/')) deep(undefined, g.value, key, key, gaps);
    else if (!x) gaps.set(key, { key, el: key, what: 'missing', cost: weight(g.value) + (floor ? 50 : lone(list)), there: g.value });
    else {
      deep(x.value, g.value, key, key, gaps);
      const at = x.path[x.path.length - 1], to = g.path[g.path.length - 1], k = floor ? 'floors' : list;
      if (typeof at === 'number' && typeof to === 'number') order.set(k, [...(order.get(k) ?? []), [to, at]]);
    }
  }
  for (const [key, x] of here) if (!there.has(key)) { if (key.startsWith('top/')) deep(x.value, undefined, key, key, gaps); else gaps.set(key, { key, el: key, what: 'extra', cost: weight(x.value) + lone(key.slice(0, key.lastIndexOf('/'))), here: x.value }); }
  // `there` goes by names, not by place: each list is read in its own order
  for (const [k, at] of order) if (outOfOrder(at.sort((x, y) => x[0] - y[0]).map((x) => x[1]))) gaps.set(k + ORDER, { key: k, el: k + ORDER, what: 'order', cost: k === 'floors' ? 30 : 0.5 });
  let cost = 0;
  for (const g of gaps.values()) cost += g.cost;
  return { gaps, cost, here, there };
}

// ---- operations to try --------------------------------------------------------------------------------------------

const FIELDS = new Map([...COMMANDS, ...CONSTRAINT_COMMANDS].map((c) => [c.op, new Set(c.fields)]));
const takes = (op: string, field: string) => !!FIELDS.get(op)?.has(field);

interface How { /** the file's key → the operation's field */ names?: Record<string, string>; /** fields the operation merges key by key, null taking one away */ merge?: string[]; skip?: string[] }
const MARKS = ['confirmed', 'guessed', 'provenance', 'info', 'id'];
/** The keys that differ in a mapping, null for one that is gone: what a merging field takes. */
const partly = (w: unknown, g: unknown): unknown => {
  if (!isObj(w) || !isObj(g)) return g ?? null;
  return Object.fromEntries([...new Set([...Object.keys(w), ...Object.keys(g)])].filter((k) => !same(w[k], g[k])).map((k) => [k, g[k] ?? null]));
};
/** A `.set` for everything that differs, then one for each field alone, for when the whole is refused. */
function setting(op: string, head: Obj, w: Obj, g: Obj, how: How = {}): Op[] {
  const vals: [string, unknown][] = [];
  for (const k of new Set([...Object.keys(g), ...Object.keys(w)])) {
    const f = how.names?.[k] ?? k;
    if (same(w[k], g[k]) || how.skip?.includes(k) || (MARKS.includes(k) && !how.names?.[k]) || !takes(op, f) || f in head) continue;
    vals.push([f, how.merge?.includes(k) ? partly(w[k], g[k]) : g[k] ?? null]);
  }
  if (!vals.length) return [];
  return [{ op, ...head, ...Object.fromEntries(vals) }, ...(vals.length > 1 ? vals.map(([f, v]) => ({ op, ...head, [f]: v })) : [])];
}
/** An `.add` with every key it takes. */
function adding(op: string, head: Obj, g: Obj, how: How = {}): Op {
  const out: Op = { op, ...head };
  for (const [k, v] of Object.entries(g)) {
    const f = how.names?.[k] ?? k;
    if (v === undefined || v === null || how.skip?.includes(k) || (MARKS.includes(k) && k !== 'id') || !takes(op, f) || f in head) continue;
    out[f] = v;
  }
  return out;
}
const single = (ops: Op[]): Op[][] => ops.map((o) => [o]);
/** The same again where a Home Assistant binding goes away with it. */
const dropping = (cands: Op[][]): Op[][] => [...cands, ...cands.filter((c) => c.some((o) => takes(o.op, 'drop_refs'))).map((c) => c.map((o) => (takes(o.op, 'drop_refs') ? { ...o, drop_refs: true } : o)))];

/** Things in a list of one thing (a roof's dormers): the operations for what differs. */
function inside(w: unknown, g: unknown, f: { add?: (v: Obj) => Op; set?: (i: number, a: Obj, b: Obj) => Op[]; del?: (i: number) => Op }): Op[][] {
  const a = Array.isArray(w) ? w : [], b = Array.isArray(g) ? g : [], pairs = pairList(a, b), used = new Set(pairs.map((p) => p?.at)), out: Op[][] = [];
  a.forEach((_, i) => { if (!used.has(i) && f.del) out.push([f.del(i)]); });
  b.forEach((x, j) => { const p = pairs[j]; if (p && f.set && isObj(x) && isObj(a[p.at]) && !same(a[p.at], x)) out.push(...single(f.set(p.at, a[p.at] as Obj, x))); });
  b.forEach((x, j) => { if (!pairs[j] && f.add && isObj(x)) out.push([f.add(x)]); });
  return out;
}

interface Kind { add?: string; set?: string; del?: string; target: string; /** named by its place even when it has an id */ place?: true; how?: How }
const KINDS: Record<string, Kind> = {
  furniture: { add: 'item.add', set: 'item.set', del: 'item.delete', target: 'id' },
  outdoor: { add: 'item.add', set: 'item.set', del: 'item.delete', target: 'id' },
  devices: { add: 'device.add', set: 'device.set', del: 'device.delete', target: 'id' },
  lamps: { add: 'lamp.add', set: 'lamp.set', del: 'lamp.delete', target: 'id' },
  motion: { add: 'sensor.add', set: 'sensor.set', del: 'sensor.delete', target: 'sensor', place: true },
  leaks: { add: 'sensor.add', set: 'sensor.set', del: 'sensor.delete', target: 'sensor', place: true },
  power: { add: 'sensor.add', set: 'sensor.set', del: 'sensor.delete', target: 'sensor', place: true, how: { names: { sensor: 'entity' } } },
  stairs: { add: 'stair.add', set: 'stair.set', del: 'stair.delete', target: 'stair', place: true },
  balconies: { add: 'balcony.add', set: 'balcony.set', del: 'balcony.delete', target: 'balcony', place: true },
  blocks: { add: 'block.add', set: 'block.set', del: 'block.delete', target: 'block', place: true },
  chimneys: { add: 'chimney.add', set: 'chimney.set', del: 'chimney.delete', target: 'chimney', place: true },
  voids: { add: 'void.add', set: 'void.set', del: 'void.delete', target: 'void', place: true, how: { names: { id: 'id' } } },
  hidden: { add: 'hidden.add', set: 'hidden.set', del: 'hidden.delete', target: 'id', how: { merge: ['in_wall'], names: { confirmed: 'confirmed', guessed: 'guessed' } } },
  roofs: { add: 'roof.add', set: 'roof.set', del: 'roof.delete', target: 'roof', how: { merge: ['chimney', 'parapet'] } },
  features: { add: 'feature.add', set: 'feature.set', del: 'feature.delete', target: 'feature' },
  ramps: { add: 'ramp.add', set: 'ramp.set', del: 'ramp.delete', target: 'ramp' },
  plantings: { add: 'planting.add', set: 'planting.set', del: 'planting.delete', target: 'id' },
  limits: { add: 'limit.set', set: 'limit.set', del: 'limit.delete', target: 'name' },
};
const MARK_KIND: Record<string, CertaintyKind> = { walls: 'wall', openings: 'opening', rooms: 'room', furniture: 'item', devices: 'item', lamps: 'item', outdoor: 'item', features: 'feature' };
const SENSOR: Record<string, string> = { motion: 'motion', leaks: 'leak', power: 'power' };
const STAMPED = ['walls', 'openings', 'rooms'];           // an edit gives these an id of its own making

/** "ground.walls[0].openings[1]" */
const placeOf = (raw: any, path: Path): string => (path[0] === 'floors' ? [String(raw.floors[path[1] as number].id), ...path.slice(2)] : path).reduce<string>((s, k) => (typeof k === 'number' ? `${s}[${k}]` : s ? `${s}.${k}` : k), '');

/** Groups of operations, any of which may bring `key` nearer to what it is in the other house. The caller tries them. */
function candidates(key: string, raw: any, goal: any, v: View): Op[][] {
  const w = v.here.get(key), g = v.there.get(key), a = isObj(w?.value) ? w!.value : {}, b = isObj(g?.value) ? g!.value : {};
  if (key === 'floors' + ORDER) return floorOrder(raw, goal);
  if (key.endsWith(ORDER)) return [];
  if (key.startsWith('top/')) return topOps(key.slice(4), w?.value, g?.value, v);
  if (key.startsWith('@buildings/')) return w && g ? [...single(setting('foundation.set', { building: a.name }, a.foundation ?? {}, b.foundation ?? {})), [{ op: 'building.place', building: a.name, at: b.at, rot: b.rot ?? 0 }], [{ op: 'building.set', building: a.name, name: b.name }]] : [];
  if (key.endsWith('/floor') && key.split('/').length === 2) return floorOps(raw, goal, w, g);

  const path = (w ?? g)!.path, list = String(path[path.length - 2]), fi = path[0] === 'floors' ? path[1] as number : -1;
  const floor = fi < 0 ? undefined : String((w ? raw : goal).floors[fi].id), sec = fi < 0 ? 'site' : floor!;
  const place = w ? placeOf(raw, w.path) : '';
  const uid = w && ['furniture', 'devices', 'lamps', 'outdoor'].includes(list) ? uids(raw).get(uidKey(sec, list, w.path[w.path.length - 1] as number)) : undefined;
  const kind = KINDS[list], out: Op[][] = [];
  const ref = uid ?? (typeof a.id === 'string' && a.id && !kind?.place ? a.id : list === 'roofs' && a.name ? String(a.name) : list === 'limits' ? String(a.name) : place);
  // an edit stamps an id where there is none: the other house's, or none
  const stamped = (ops: Op[], at = ref): Op[] => (STAMPED.includes(list) && (b.id === undefined ? a.id === undefined : a.id !== b.id) ? [...ops, { op: 'id.set', id: at, to: b.id ?? null }] : ops);
  const markRef = list === 'rooms' && a.id === undefined ? `${floor}/${a.key}` : ref;

  if (w && g) {
    if (a.id !== b.id && !(list === 'voids' || list === 'hidden')) out.push([{ op: 'id.set', id: list === 'rooms' ? place : ref, to: b.id ?? null }]);
    if (list === 'walls') out.push(...wallOps(raw, goal, w, g, ref).map((c) => stamped(c)));
    else if (list === 'openings') {
      const sets = setting('opening.set', { opening: ref, anchor: 'start' }, a, b, { names: { type: 'kind' }, merge: ['door', 'covering', 'window_well'] });
      const move: Op = { op: 'opening.move', opening: ref, from_start: b.offset };
      if (a.offset !== b.offset) out.push(...(sets.length ? [[sets[0]!, move], [move, sets[0]!]] : []), [move]);
      out.push(...single(sets));
      out.splice(0, out.length, ...out.map((c) => (c[0]!.op === 'id.set' ? c : stamped(c))));
    } else if (list === 'rooms') {
      const room = { room: String(a.key), floor }, shape = same(a.rects, b.rects) && same(a.points, b.points) ? [] : [{ op: 'room.reshape', ...room, ...(b.points ? { points: b.points } : { rects: b.rects }) }];
      // one rectangle stays an outline of points in a room that has points: two halves first, which only rects can say
      const [x0, y0, x1, y1] = b.rects?.length === 1 ? b.rects[0] : [], half = a.points && !b.points && typeof x0 === 'number' ? [{ op: 'room.reshape', ...room, rects: [[x0, y0, (x0 + x1) / 2, y1], [(x0 + x1) / 2, y0, x1, y1]] }, ...shape] : [];
      const sets = setting('room.set', room, a, b, { names: { floor: 'material' }, skip: ['key'] });
      const mine = [...(shape.length && sets.length ? [[...shape, sets[0]!]] : []), ...single(shape), ...(half.length ? [half] : []), ...single(sets)];
      out.push(...mine.map((c) => stamped(c, place)));
    } else if (kind?.set) {
      const sets = setting(kind.set, { [kind.target]: ref }, a, b, { ...kind.how, skip: [...(kind.how?.skip ?? []), ...(kind.target in a ? [kind.target] : [])] });
      out.push(...single(sets));
      // a deck's new outline with the railings on it, or without: what differs then decides
      if (list === 'features' && raw.site.features.some((f: any) => f?.type === 'railing' && f.on)) out.push(...single(sets.filter((o) => o.points).map((o) => ({ ...o, railings: false }))));
      if (list === 'outdoor' && typeof a.kind === 'string') out.push(...single(setting('device.set', { id: ref }, a, b)));
      out.push(...parts(list, ref, a, b));
    }
    out.push(...markOps(MARK_KIND[list], markRef, a, b), ...noteOps(list === 'rooms' ? { id: String(a.key), floor } : { id: ref }, a, b));
    return dropping(out);
  }
  if (w) {                                                                 // it is gone there
    if (list === 'walls') return dropping([[{ op: 'wall.delete', wall: ref }]]);
    if (list === 'openings') return dropping([[{ op: 'opening.delete', opening: ref }]]);
    if (list === 'rooms') return dropping([[{ op: 'room.delete', room: String(a.key), floor }]]);
    return kind?.del ? dropping([[{ op: kind.del, [kind.target]: ref }]]) : [];
  }
  // it is new there
  const id = (at: string): Op[] => (STAMPED.includes(list) || b.id !== undefined ? [{ op: 'id.set', id: at, to: b.id ?? null }] : []);
  const n = (l: unknown) => (Array.isArray(l) ? l.length : 0);
  if (list === 'openings') {
    const h = v.here.get(g!.parent!);
    if (!h) return [];
    const at = placeOf(raw, h.path), next = n(raw.floors[h.path[1] as number].walls[h.path[3] as number].openings);
    const add = (o: Obj) => adding('opening.add', { wall: typeof h.value.id === 'string' ? h.value.id : at, from_start: b.offset }, o, { names: { type: 'kind' }, skip: ['offset', 'id'] });
    const door = b.type === 'door' ? { ...b, door: { ...(b.door ?? {}), ...(b.door?.name === undefined ? { name: null } : {}) } } : b;
    return [[add({ type: 'window', ...door }), ...id(`${at}.openings[${next}]`)]];
  }
  const here = fi < 0 ? undefined : raw.floors.findIndex((f: any) => String(f?.id) === floor);
  if (here === -1) return [];
  if (list === 'walls') return [[adding('wall.add', { floor }, b), ...(b.id === undefined ? id(`${floor}.walls[${n(raw.floors[here!].walls)}]`) : [])]];
  if (list === 'rooms') return [[adding('room.add', { floor, ...(b.points ? { points: b.points } : { rects: b.rects }) }, b, { names: { floor: 'material' }, skip: ['id', 'rects', 'points'] }), ...id(`${floor}.rooms[${n(raw.floors[here!].rooms)}]`)]];
  if (!kind?.add) return [];
  const last = `${sec}.${list}[${n(fi < 0 ? raw.site?.[list] : raw.floors[here!][list])}]`;
  const adds: Op[] = [adding(kind.add, SENSOR[list] ? { floor, kind: SENSOR[list] } : list === 'outdoor' ? { site: true } : fi < 0 || list === 'roofs' ? {} : { floor }, b, kind.how)];
  if (list === 'outdoor' && typeof b.kind === 'string') adds.push(adding('device.add', { floor: 'site' }, b));
  if (SENSOR[list] === 'power' && Array.isArray(b.at)) Object.assign(adds[0]!, { at: b.at.slice(0, 2), ...(b.at[2] !== undefined ? { z: b.at[2] } : {}) });
  if (list === 'roofs' && b.posts) adds.push(adding('canopy.add', {}, b));
  return adds.flatMap((o) => (b.id !== undefined && !takes(o.op, 'id') ? [[o, ...id(last)], [o]] : [[o]]));
}

/** A wall's place: as a person moves it, with what is joined to it, and alone; the sum of what differs decides. */
function wallOps(raw: any, goal: any, w: Element, g: Element, wall: string): Op[][] {
  const a = w.value, b = g.value, out: Op[][] = [], pt = (p: unknown): p is number[] => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'number');
  const building = raw.floors[w.path[1] as number].building;
  if (pt(a.from) && pt(a.to) && pt(b.from) && pt(b.to) && (!same(a.from, b.from) || !same(a.to, b.to))) {
    const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0, by = [r3(b.from[0]! - a.from[0]!), r3(b.from[1]! - a.from[1]!)], by2 = [r3(b.to[0]! - a.to[0]!), r3(b.to[1]! - a.to[1]!)];
    const ends = (['from', 'to'] as const).filter((e) => !same(a[e], b[e])), end = (e: 'from' | 'to', more: Obj = {}): Op => ({ op: 'wall.move-end', wall, end: e, at: b[e], ...more });
    if (same(by, by2)) {
      if (typeof building === 'string') out.push([{ op: 'building.move', building, by }]);
      out.push([{ op: 'wall.move', wall, by }], [{ op: 'wall.move', wall, by, detach: true }]);
    }
    for (const e of ends) out.push([end(e)]);
    if (ends.length > 1) out.push(ends.map((e) => end(e)));
    out.push(ends.map((e) => end(e, { detach: true })));
    if (ends.length > 1) for (const e of ends) out.push([end(e, { detach: true })]);
  }
  out.push(...single(setting('wall.set', { wall }, a, b, { merge: ['finish'] })));
  out.push(...inside(a.electrical, b.electrical, {
    del: (i) => ({ op: 'electrical.delete', id: a.electrical[i].id ?? `${placeOf(raw, w.path)}.electrical[${i}]` }),
    set: (i, x, y) => setting('electrical.set', { id: x.id ?? `${placeOf(raw, w.path)}.electrical[${i}]` }, x, y),
    add: (y) => adding('electrical.add', { wall }, y),
  }));
  void goal;
  return out;
}

/** The lists inside one thing. */
function parts(list: string, ref: string, a: Obj, b: Obj): Op[][] {
  if (list === 'stairs') {
    const o: Op = { op: 'stairwell.set', stair: ref };
    if (a.well !== b.well) o.open = b.well !== false;
    if (a.well_rail !== b.well_rail) o.rail = b.well_rail !== false;
    if (a.well_rail_height !== b.well_rail_height) o.height = b.well_rail_height ?? null;
    if (a.well_rail_material !== b.well_rail_material) o.material = b.well_rail_material ?? null;
    return Object.keys(o).length > 2 ? [[o]] : [];
  }
  if (list === 'roofs') return [
    // a lean-to let go keeps its slope, unless told what it has there (#858)
    ...(a.continues && !b.continues ? [[{ op: 'roof.set', roof: ref, continues: null, pitch: b.pitch ?? null, eave: b.eave ?? null, low: b.low ?? null }]] : []),
    ...inside(a.dormers, b.dormers, { del: (i) => ({ op: 'dormer.delete', dormer: `${ref}.dormers[${i}]` }), set: (i, x, y) => setting('dormer.set', { dormer: `${ref}.dormers[${i}]` }, x, y), add: (y) => adding('dormer.add', { roof: ref }, y) }),
    ...inside(a.windows, b.windows, { del: (i) => ({ op: 'roof_window.remove', window: `${ref}.windows[${i}]` }), set: (i, x, y) => setting('roof_window.set', { window: `${ref}.windows[${i}]` }, x, y), add: (y) => adding('roof_window.add', { roof: ref }, y) }),
    ...inside(a.solar, b.solar, { del: (i) => ({ op: 'solar.remove', solar: `${ref}.solar[${i}]` }), set: (i, x, y) => setting('solar.set', { solar: `${ref}.solar[${i}]` }, x, y), add: (y) => adding('solar.add', { roof: ref }, y) }),
    ...single(setting('canopy.set', { roof: ref }, a, b)),
  ];
  if (list === 'features') return inside(a.gates, b.gates, { del: (i) => ({ op: 'gate.delete', gate: `${ref}.gates[${i}]` }), set: (i, x, y) => setting('gate.set', { gate: `${ref}.gates[${i}]` }, x, y), add: (y) => adding('gate.add', { feature: ref }, y) });
  if (list === 'blocks') return inside(a.cuts, b.cuts, { del: (i) => ({ op: 'block.cut.delete', block: ref, cut: i }), set: (i, x, y) => setting('block.cut.set', { block: ref, cut: i }, x, y), add: (y) => adding('block.cut.add', { block: ref }, y) });
  if (list === 'chimneys') return inside(a.openings, b.openings, { del: (i) => ({ op: 'chimney.opening.delete', chimney: ref, opening: i }), set: (i, x, y) => setting('chimney.opening.set', { chimney: ref, opening: i }, x, y), add: (y) => adding('chimney.opening.add', { chimney: ref }, y) });
  if (list === 'plantings') {
    const was: Obj = a.overrides ?? {}, now: Obj = b.overrides ?? {};
    return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => !same(was[k], now[k])).map((k) => [
      ...(was[k] !== undefined ? [{ op: 'planting.override', id: ref, index: Number(k), reset: true }] : []), ...(now[k] !== undefined ? [{ op: 'planting.override', id: ref, index: Number(k), ...now[k] }] : [])]);
  }
  return [];
}

function markOps(kind: CertaintyKind | undefined, id: string, a: Obj, b: Obj): Op[][] {
  if (!kind || (['confirmed', 'guessed', 'provenance'] as const).every((k) => same(a[k], b[k]))) return [];
  try {
    const was = marksOf(a, kind, id), now = marksOf(b, kind, id), from = parseProvenance(a.provenance, kind, id), to = parseProvenance(b.provenance, kind, id);
    const mark = (m: typeof was, q: string) => (m.confirmed.has(q) ? 'confirm' : m.guessed.has(q) ? 'guess' : 'unmark');
    const out: Op[] = [];
    for (const op of ['unmark', 'confirm', 'guess']) {
      const qs = QUANTITIES[kind].filter((q) => mark(now, q) === op && (mark(was, q) !== op));
      if (qs.length) out.push({ op, id, quantities: qs });
    }
    for (const q of QUANTITIES[kind]) if (!same(from[q], to[q])) out.push({ op: mark(now, q), id, quantities: [q], ...(to[q] ? { provenance: to[q]!.kind, ...(to[q]!.source ? { source: to[q]!.source } : {}), ...(to[q]!.date ? { date: to[q]!.date } : {}) } : { provenance: null }) });
    return out.length > 1 ? [out, ...single(out)] : single(out);
  } catch { return []; }
}
function noteOps(at: Obj, a: Obj, b: Obj): Op[][] {
  if (same(a.info, b.info)) return [];
  const o: Op = { op: 'note.set', ...at };
  if (a.info?.notes !== b.info?.notes) o.text = b.info?.notes ?? null;
  if (a.info?.private !== b.info?.private) o.private = b.info?.private === true;
  return o.text !== undefined || o.private !== undefined ? [[o]] : [];
}

function floorOrder(raw: any, goal: any): Op[][] {
  const have: string[] = raw.floors.map((f: any) => String(f?.id)), want: string[] = goal.floors.map((f: any) => String(f?.id)).filter((x: string) => have.includes(x));
  return want.flatMap((floor, to) => (have.indexOf(floor) !== to ? [[{ op: 'floor.move', floor, to }]] : []));
}
function floorOps(raw: any, goal: any, w: Element | undefined, g: Element | undefined): Op[][] {
  if (!g) return [[{ op: 'floor.delete', floor: String(w!.value.id) }], [{ op: 'floor.delete', floor: String(w!.value.id), force: true }]];
  const b = g.value as Obj, id = String(b.id);
  if (!w) {
    const all: string[] = goal.floors.map((f: any) => String(f?.id)), have = new Set(raw.floors?.map((f: any) => String(f?.id))), at = all.indexOf(id);
    const above = all.slice(0, at).reverse().find((x) => have.has(x)), below = all.slice(at + 1).find((x) => have.has(x)), facade = 'facade' in b ? {} : { facade: false };
    // facade: false is written, so the one that is not there is taken away again
    const clean: Op[] = 'facade' in b ? [] : [{ op: 'floor.set', floor: id, facade: null }];
    return [[adding('floor.add', { id, ...facade }, b), ...clean], ...(above ? [[adding('floor.insert', { above, id, ...facade }, b), ...clean]] : []), ...(below ? [[adding('floor.insert', { below, id, ...facade }, b), ...clean]] : [])];
  }
  const a = w.value as Obj, linked = (f: Obj) => f.dimensions?.linked, without = (f: Obj): Obj => { const { linked: _l, ...rest } = f.dimensions ?? {}; return { ...f, dimensions: Object.keys(rest).length ? rest : undefined }; };
  const out = single(setting('floor.set', { floor: id }, without(a), without(b), { skip: ['id'] }));
  if (a.building !== b.building) out.push([{ op: 'building.set', floor: id, building: b.building ?? null }]);
  if (!same(a.underlay, b.underlay)) out.push(...(b.underlay ? single(setting('underlay.set', { floor: id }, a.underlay ?? {}, b.underlay)) : [[{ op: 'underlay.remove', floor: id }]]));
  out.push(...byId(linked(a), linked(b), 'dimension', 'id', 'dimension.remove'), ...markOps('floor', id, a, b), ...noteOps({ id }, a, b));
  return out;
}
/** A list whose entries have ids: X.add, X.set and X.delete. */
function byId(w: unknown, g: unknown, family: string, target: string, del = `${family}.delete`): Op[][] {
  const a: any[] = Array.isArray(w) ? w : [];
  return inside(w, g, {
    del: (i) => ({ op: del, [target]: String(a[i]?.id) }), add: (y) => adding(`${family}.add`, {}, y),
    set: (_i, x, y) => setting(`${family}.set`, { [target]: String(x.id) }, x, y),
  });
}
/** A mapping of named entries: materials, components, styles, models. */
function named(w: unknown, g: unknown, family: string, put: (id: string, was: Obj | undefined, now: Obj) => Op[], del = `${family}.delete`): Op[][] {
  const a: Obj = isObj(w) ? w : {}, b: Obj = isObj(g) ? g : {};
  return [...Object.keys(b).filter((k) => !same(a[k], b[k])).flatMap((k) => single(put(k, a[k], b[k]))), ...Object.keys(a).filter((k) => !(k in b)).map((id) => [{ op: del, id }])];
}

function topOps(k: string, w: any, g: any, v: View): Op[][] {
  void v;
  const a: Obj = isObj(w) ? w : {}, b: Obj = isObj(g) ? g : {};
  const fields = (op: string) => (id: string, was: Obj | undefined, now: Obj): Op[] => (was ? setting(`${op}.set`, { id }, was, now, { names: { id: 'id' } }) : [adding(`${op}.add`, { id }, now)]);
  switch (k) {
    case 'house': return g === undefined ? [] : [[{ op: 'house.set', name: g }]];
    case 'language': return [[{ op: 'house.set', language: g ?? null }]];
    case 'defaults': return [[{ op: 'house.set', defaults: g === undefined ? null : partly(a, b) }]];
    case 'corner_boards': return [[{ op: 'house.set', corner_boards: g ?? null }]];
    case 'materials': return named(w, g, 'material', fields('material'));
    case 'opening_styles': return named(w, g, 'opening_style', fields('opening_style'));
    case 'models': return named(w, g, 'model', (id, was, spec) => [{ op: was ? 'model.set' : 'model.add', id, spec }], 'model.remove');
    case 'components': return named(w, g, 'component', (id, was, now) => {
      const split = (o: Obj) => { const { type, like, ...keys } = o; return { type, like, keys }; };
      return was ? setting('component.set', { id }, split(was), split(now), { merge: ['keys'] }) : [adding('component.add', { id }, split(now))];
    });
    case 'material_favourites': {
      const x = Array.isArray(w) ? w : [], y = Array.isArray(g) ? g : [];
      return [...x.filter((id) => !y.includes(id)).map((id) => [{ op: 'material.favourite', id, on: false }]), ...y.filter((id) => !x.includes(id)).map((id) => [{ op: 'material.favourite', id }])];
    }
    case 'grid': case 'car': return single(setting(`${k}.set`, {}, a, b));
    case 'energy': return single(setting('energy.set', {}, a, b, { merge: ['grid'] }));
    case 'people': return [[{ op: 'people.set', people: g ?? null }]];
    case 'twin': return leavesOf(a, b).map(([path, value]) => [{ op: 'twin.set', path, value }]);
    case 'foundation': return single(setting('foundation.set', {}, a, b));
    case 'views': return byId(w, g, 'view', 'view');
    case 'sections': return byId(w, g, 'section', 'id');
    case 'constraints': return byId(w, g, 'constraint', 'id', 'constraint.remove');
    case 'circuits': return [...byId(w, g, 'circuit', 'id'), ...inside(w, g, {
      set: (_i, x, y) => {
        const out: Op[] = [], less = (p: unknown, q: unknown) => (Array.isArray(p) ? p : []).filter((s) => !(Array.isArray(q) ? q : []).includes(s));
        if (!same(x.points, y.points) || !same(x.lamps, y.lamps)) out.push({ op: 'circuit.assign', circuit: String(x.id), ...(less(y.points, x.points).length ? { points: less(y.points, x.points) } : {}), ...(less(y.lamps, x.lamps).length ? { lamps: less(y.lamps, x.lamps) } : {}) });
        for (const s of new Set([...Object.keys(x.switches ?? {}), ...Object.keys(y.switches ?? {})])) {
          const p = x.switches?.[s], q = y.switches?.[s];
          if (less(q, p).length) out.push({ op: 'circuit.link', switch: s, lamps: less(q, p), circuit: String(x.id) });
          if (less(p, q).length) out.push({ op: 'circuit.unlink', switch: s, lamps: less(p, q), circuit: String(x.id) });
        }
        return out;
      },
    })];
    case 'sheets': return [...byId(w, g, 'sheet', 'id'), ...inside(w, g, {
      set: (_i, x, y) => inside(x.views, y.views, {
        del: (i) => ({ op: 'sheet.view.delete', sheet: String(x.id), index: i }), add: (o) => adding('sheet.view.add', { sheet: String(x.id) }, o),
        set: (i, p, q) => setting('sheet.view.set', { sheet: String(x.id), index: i }, p, q),
      }).flat(),
    })];
    case 'inspect': {
      const x: Obj = a.rules ?? {}, y: Obj = b.rules ?? {}, p: unknown[] = a.ignore ?? [], q: unknown[] = b.ignore ?? [];
      return [...[...new Set([...Object.keys(x), ...Object.keys(y)])].filter((r) => !same(x[r], y[r])).map((rule) => [{ op: 'rule.set', rule, level: y[rule]?.level ?? null, limit: y[rule]?.limit ?? null }]),
        ...p.filter((s) => !q.includes(s)).map((key) => [{ op: 'inspect.ignore', key, on: false }]), ...q.filter((s) => !p.includes(s)).map((key) => [{ op: 'inspect.ignore', key }])];
    }
    case 'site': return siteOps(a, b);
    case 'house_parts': {   // #843: by id; members, replaces, name and built whole
      const x: Obj[] = (Array.isArray(w) ? w : []).filter(isObj), y: Obj[] = (Array.isArray(g) ? g : []).filter(isObj), at = (l: Obj[], id: unknown) => l.find((p) => p.id === id);
      const put = (p: Obj) => ({ name: p.name ?? p.id, members: p.members ?? [], ...(p.replaces !== undefined || at(x, p.id)?.replaces !== undefined ? { replaces: p.replaces ?? [] } : {}), built: p.built !== false });
      return [...x.filter((p) => !at(y, p.id)).map((p) => [{ op: 'part.remove', id: String(p.id) }]),
        ...y.filter((p) => at(x, p.id) && !same(at(x, p.id), p)).map((p) => [{ op: 'part.set', id: String(p.id), ...put(p) }]),
        ...y.filter((p) => !at(x, p.id)).map((p) => [{ op: 'part.add', id: String(p.id), ...put(p) }])];
    }
    default: return [];
  }
}
/** The smallest parts that differ, as dotted paths; null: gone. */
function leavesOf(a: Obj, b: Obj, at = ''): [string, unknown][] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k])).flatMap((k): [string, unknown][] => (isObj(a[k]) && isObj(b[k]) ? leavesOf(a[k], b[k], `${at}${k}.`) : [[`${at}${k}`, b[k] ?? null]]));
}
function siteOps(a: Obj, b: Obj): Op[][] {
  const some = (o: Obj) => Object.fromEntries(Object.entries(o).filter(([k]) => (SITE_FIELDS as readonly string[]).includes(k)));
  const out = single(setting('site.set', {}, some(a), some(b), { merge: ['geo', 'within', 'climate'].filter((k) => isObj(a[k]) && isObj(b[k])) }));
  const t: Obj = a.terrain ?? {}, u: Obj = b.terrain ?? {};
  if (!same(t, u)) {
    out.push(...single(setting('terrain.set', {}, t, u)));
    for (const [list, one] of [['points', 'point'], ['lines', 'line']] as const) {
      const at = (i: number) => t[list]?.[i]?.id ?? `site.terrain.${list}[${i}]`;
      out.push(...inside(t[list], u[list], { del: (i) => ({ op: `terrain.${one}.delete`, [one]: at(i) }), set: (i, x, y) => setting(`terrain.${one}.set`, { [one]: at(i) }, x, y), add: (y) => adding(`terrain.${one}.add`, {}, y) }));
    }
  }
  if (!same(a.parcel, b.parcel)) {
    if (!b.parcel) out.push([{ op: 'parcel.delete' }]);
    else {
      const set = (p: Obj | undefined) => { const s = p?.setbacks; return isObj(s) ? { default: s.default ?? 0, edges: s.edges ?? {}, eaves: s.count_eaves === true } : { default: s ?? 0, edges: {} as Obj, eaves: false }; };
      const x = set(a.parcel), y = set(b.parcel), o: Op = { op: 'parcel.set' };
      if (!same(a.parcel?.outline, b.parcel.outline)) o.outline = b.parcel.outline;
      if (x.default !== y.default) o.setback = y.default || null;
      if (x.eaves !== y.eaves) o.count_eaves = y.eaves;
      const sides: Op[] = [...new Set([...Object.keys(x.edges), ...Object.keys(y.edges)])].filter((s) => x.edges[s] !== y.edges[s]).map((s) => ({ op: 'parcel.side.set', side: Number(s), setback: y.edges[s] ?? null }));
      if (Object.keys(o).length > 1) out.push([o, ...sides], [o]);
      out.push(...single(sides), ...markOps('parcel', 'parcel', a.parcel ?? {}, b.parcel));
    }
  }
  return out;
}

// ---- the search ---------------------------------------------------------------------------------------------------

const LATE = ['views', 'sections', 'sheets', 'circuits', 'constraints'];
const LISTS_IN_ORDER = ['walls', 'openings', 'rooms', 'roofs', 'stairs', 'voids', 'blocks', 'chimneys', 'balconies', 'hidden', 'features', 'ramps', 'plantings', 'furniture', 'devices', 'lamps', 'outdoor'];
/** Within one list: what goes, from the end, so that the places before it stay; what changes; what is new, in the order it has there. */
const turn = (el: string, v: View): number => {
  const w = v.here.get(el), g = v.there.get(el), nth = (e: Element) => Number(e.path[e.path.length - 1]) || 0;
  return !g ? (w ? -1 - nth(w) : 0) : w ? 1e6 + nth(w) : 2e6 + nth(g);
};
const movedWhole = (a: any, b: any): boolean => [a?.from, a?.to, b?.from, b?.to].every((p) => Array.isArray(p) && p.length === 2) && !same(a.from, b.from)
  && [0, 1].every((i) => Math.abs(b.from[i] - a.from[i] - (b.to[i] - a.to[i])) < 1e-6);
/** What has to be there before what: materials and the like, floors, walls, what is in and on them, and what names those. */
function rank(g: Gap, v: View): number {
  const el = g.el, step = g.what === 'extra' && g.key === el ? 0 : g.what === 'missing' && g.key === el ? 0.6 : 0.3;
  if (el.startsWith('top/')) return LATE.includes(el.slice(4)) ? 90 : el === 'top/site' ? 12 : 1;
  if (el === 'floors' + ORDER) return 11;
  if (el.startsWith('@buildings')) return 13;
  if (el.endsWith('/floor') && el.split('/').length === 2) return 10 + step;
  const list = wallOfKey(el) ? 'openings' : el.split('/')[1]!.replace(ORDER, ''), i = LISTS_IN_ORDER.indexOf(list);
  // a wall that moved as a whole goes first: its neighbours and its rooms follow it, as they did there
  return 20 + (i < 0 ? LISTS_IN_ORDER.length : i) + (list === 'walls' && movedWhole(v.here.get(el)?.value, v.there.get(el)?.value) ? 0.2 : step);
}

const at = (v: { id: string; quantity: string }) => `${v.id}:${v.quantity}`;
/** The confirmed measurements that differ, and whether they are confirmed in the other house too. */
function locksOf(from: any, to: any): Locked[] {
  let r: CertaintyResult;
  try { r = certaintyCheck(from, to); } catch { return []; }
  return r.violations.map((x) => ({ id: x.id, quantity: x.quantity, from: x.from, to: x.why === 'changed' ? x.to : 'not confirmed', reconfirm: x.why === 'changed' && (x.kind === 'hidden' ? hiddenConfirmed(to, x.id, x.quantity) : !!findMarked(to, x.id)?.confirmed.has(x.quantity)) }));
}
const hiddenConfirmed = (raw: any, id: string, q: string) => (raw?.floors ?? []).some((f: any) => (Array.isArray(f?.hidden) ? f.hidden : []).some((h: any) => h?.id === id && (h.confirmed === 'all' || (Array.isArray(h.confirmed) && h.confirmed.includes(q)))));
/** What a person adds to a batch to allow them. */
export function unlockOps(locked: readonly Locked[]): Op[] {
  return [false, true].flatMap((re) => { const qs = locked.filter((l) => l.reconfirm === re).map(at); return qs.length ? [{ op: 'unlock', quantities: qs, ...(re ? { reconfirm: true } : {}) }] : []; });
}
const present = (raw: any, l: Locked) => !!findMarked(raw, l.id) || hiddenIds(raw).includes(l.id);

const NO_OP = 'no edit operation changes this', NO_ORDER = 'no edit operation changes the order of this list';
const wordsOf = (e: unknown) => (e as Error).message.replace(/\s+/g, ' ').slice(0, 300);

/** The operations that make `text` the house of `other`, as far as there are operations for it. Throws when either cannot be
 *  read. `giveUp` is asked between operations; true ends the search with what there is. */
export function houseToBatch(text: string, other: string, giveUp: () => boolean = () => false): HouseBatch {
  const first = HouseDocument.parse(text), goalRaw = parse(other);
  first.house(); HouseDocument.parse(other).house();
  const goal = asData(goalRaw), locks = locksOf(first.raw(), goalRaw), why = new Map<string, string>(), found: Op[] = [];
  let work = first, now = look(work.raw(), goal);

  const trial = (ops: Op[]): { doc: HouseDocument; view: View } | string => {
    const doc = work.clone();
    try {
      const names = locks.filter((l) => present(work.raw(), l) || ops.some((o) => o.to === l.id || o.id === l.id));
      applyWithConstraints(doc, [...ops, ...unlockOps(names)] as any);
      return { doc, view: look(doc.raw(), goal) };
    } catch (e) { return wordsOf(e); }
  };
  /** Tries what there is for one thing; the operation that leaves least is kept. */
  const attempt = (el: string): boolean => {
    let best: { doc: HouseDocument; view: View; ops: Op[] } | undefined, refused: string | undefined, ran = false;
    const place = el.split('/')[1] === 'walls' && !wallOfKey(el) || el.endsWith('/floor') || el === 'floors' + ORDER;
    const seen = new Set<string>();
    for (const ops of candidates(el, work.raw(), goal, now)) {
      const k = JSON.stringify(ops);
      if (seen.has(k)) continue;
      seen.add(k);
      const t = trial(ops);
      if (typeof t === 'string') { refused ??= t; continue; }
      ran = true;
      if (t.view.cost >= (best?.view.cost ?? now.cost) - 1e-6) continue;
      best = { ...t, ops };
      // nothing new differs: good enough, except where another way may bring the neighbours along
      if (!t.view.cost || (!place && [...t.view.gaps.keys()].every((x) => now.gaps.has(x)))) break;
    }
    if (!best) { why.set(el, refused ?? (ran ? 'the edit operations for it give something else' : NO_OP)); return false; }
    found.push(...best.ops); work = best.doc; now = best.view; why.delete(el);
    return true;
  };

  /** Many things of one kind at a time, as long as each comes out: a hundred new chairs are not a hundred trials. */
  const together = (els: string[]): void => {
    if (els.length < 2 || giveUp()) return;
    const ops = els.flatMap((el) => candidates(el, work.raw(), goal, now)[0] ?? []), t = ops.length ? trial(ops) : '';
    if (typeof t !== 'string' && t.view.cost < now.cost && [...t.view.gaps].every(([k, g]) => now.gaps.has(k) && !els.includes(g.el))) { found.push(...ops); work = t.doc; now = t.view; return; }
    const half = Math.ceil(els.length / 2);
    if (half > 1) { together(els.slice(0, half)); together(els.slice(half)); }
  };

  // ids first: the operations after them can then name the things by ids that stay
  for (const g of [...now.gaps.values()]) if (g.key.endsWith('.id') && g.key === `${g.el}.id` && g.there !== undefined) {
    const w = now.here.get(g.el);
    if (!w || w.path.length < 3) continue;
    const t = trial([{ op: 'id.set', id: placeOf(work.raw(), w.path), to: g.there }]);
    if (typeof t !== 'string' && t.view.cost < now.cost) { found.push({ op: 'id.set', id: placeOf(work.raw(), w.path), to: g.there }); work = t.doc; now = t.view; }
  }
  // moved and given an id in one edit (the panel does both): no match by place or by id, until the thing here has the id.
  // And the same thing under another id: renamed, not deleted and drawn again at the end of its list
  const renamed = (a: Obj, b: Obj) => same({ ...a, id: null }, { ...b, id: null });
  const listOf = (el: string) => el.slice(0, el.lastIndexOf('/')), nth = (e: Element) => Number(e.path[e.path.length - 1]);
  for (const g of [...now.gaps.values()]) {
    const to = g.what === 'missing' && g.key === g.el ? now.there.get(g.el) : undefined;
    if (!to || to.path.length < 3 || typeof to.value?.id !== 'string') continue;
    const from = [...now.gaps.values()].flatMap((x) => { const e = x.what === 'extra' && x.key === x.el && listOf(x.el) === listOf(g.el) ? now.here.get(x.el) : undefined; return e && e.path.length >= 3 && isObj(e.value) && (e.value.id === undefined || renamed(e.value, to.value)) ? [e] : []; })
      .sort((x, y) => Number(renamed(y.value, to.value)) - Number(renamed(x.value, to.value)) || Math.abs(nth(x) - nth(to)) - Math.abs(nth(y) - nth(to)));
    for (const e of from.slice(0, 3)) {
      const op: Op = { op: 'id.set', id: typeof e.value.id === 'string' ? e.value.id : placeOf(work.raw(), e.path), to: to.value.id }, t = trial([op]);
      if (typeof t !== 'string' && t.view.cost < now.cost) { found.push(op); work = t.doc; now = t.view; break; }
    }
  }
  // round after round, as long as one brings something: what needs another thing first has its turn again
  for (let moved = true; moved && now.cost && !giveUp();) {
    moved = false;
    const tried = new Set<string>(), lists = new Map<string, string[]>();
    for (const g of now.gaps.values()) { const l = listOf(g.el); if (LISTS_IN_ORDER.indexOf(l.split('/')[1] ?? '') > 2 && g.what !== 'order') lists.set(l, [...new Set([...(lists.get(l) ?? []), g.el])]); }
    const many = [...lists].filter(([, els]) => els.length >= 4), seen = new Set<string>();
    while (now.cost && !giveUp()) {
      const next = [...now.gaps.values()].filter((g) => !tried.has(g.el)).sort((x, y) => rank(x, now) - rank(y, now) || turn(x.el, now) - turn(y.el, now))[0];
      if (!next) break;
      const l = listOf(next.el), els = many.find(([k]) => k === l)?.[1];
      if (els && !seen.has(l)) {
        seen.add(l);
        const was = now.cost, left = new Set([...now.gaps.values()].map((g) => g.el));
        for (let i = 0, still = els.filter((el) => left.has(el)).sort((x, y) => turn(x, now) - turn(y, now)); i < still.length; i += 40) together(still.slice(i, i + 40));
        if (now.cost < was) { moved = true; continue; }
      }
      if (attempt(next.el)) moved = true; else tried.add(next.el);
    }
  }

  const late = !!now.cost && giveUp();

  // the proof: the batches as they will be given, on the first text, through what `home-studio edit` runs
  const batches = split(found), locked: Locked[][] = [];
  let replayed = text, stopped: string | undefined;
  for (const b of batches) {
    try {
      const before = parse(replayed), tried = stageWithConstraints(replayed, [...b, ...unlockOps(locks.filter((l) => present(before, l) || b.some((o) => o.to === l.id || o.id === l.id)))] as any).document;
      const needs = certaintyCheck(before, tried.raw()).violations.map(at), these = locks.filter((l) => needs.includes(at(l)) || needs.some((n) => sameLock(before, tried.raw(), n, l)));
      replayed = these.length ? stageWithConstraints(replayed, [...b, ...unlockOps(these)] as any).document.toString() : stageWithConstraints(replayed, b as any).document.toString();
      locked.push(these);
    } catch (e) { stopped = wordsOf(e); break; }
  }
  const result = parse(replayed), whole = stopped === undefined && canon(asData(result)) === canon(goal), left = look(result, goal);
  const uncovered: Uncovered[] = whole ? [] : outermost([...left.gaps.values()]).map(({ cost: _c, el, ...g }) => ({ ...g, thing: g.what === 'order' ? g.key : el, why: stopped ?? (g.what === 'order' ? NO_ORDER : why.get(el) ?? (late ? 'the search was stopped before this' : NO_OP)) }));
  if (!whole && !uncovered.length) uncovered.push({ key: 'house', thing: 'house', what: 'different', why: 'the replay gives another house, in a way that the comparison of things does not show' });
  const deleted = (() => { try { return certaintyCheck(first.raw(), goalRaw).deleted.filter((d) => d.confirmed.length).map(({ id, confirmed }) => ({ id, confirmed })); } catch { return []; } })();
  return { batches: batches.slice(0, locked.length), whole, uncovered, locked, deleted };   // none after one that is refused
}
/** What lies inside something that is missing as a whole is not said again. */
function outermost(gaps: Gap[]): Gap[] {
  const gone = gaps.filter((g) => g.what === 'missing' || g.what === 'extra');
  return gaps.filter((g) => !gone.some(({ el, key: k }) => el === g.el && k !== g.key && (g.key.startsWith(`${k}.`) || g.key.startsWith(`${k}[`))));
}
/** A thing that got its id in the batch: the check names it as it was or as it is. */
const sameLock = (before: any, after: any, n: string, l: Locked) => n.endsWith(`:${l.quantity}`) && [before, after].some((r) => { const el = findMarked(r, n.slice(0, n.lastIndexOf(':'))); return !!el && el.refs.includes(l.id); });

function split(ops: Op[]): Op[][] {
  const out: Op[][] = [];
  let size = 0;
  for (const o of ops) {
    const n = Buffer.byteLength(JSON.stringify(o)) + 4, last = out[out.length - 1];
    if (!last || last.length >= BATCH_LIMIT.ops || size + n > BATCH_LIMIT.bytes) { out.push([o]); size = n; } else { last.push(o); size += n; }
  }
  return out;
}
