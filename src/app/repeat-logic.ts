// Repeating anything that can be copied along a line (#854), without DOM: which selected things can be repeated,
// where the copies go, what they are named, and the commands that make them (item.copy, and component.add and
// component.use for "Keep them alike"). The panel and the canvas part are in tool-repeat.ts. Tested in
// test/repeat-logic.test.ts.
import { FEATURE_TYPES } from '../core/site-features.ts';
import { uidKey, uids } from '../core/normalize.ts';
import { lampPairs } from '../core/ops/rest.ts';
import { unbound } from '../core/ops/unbound.ts';
import { CATALOGUE } from './catalogue.ts';
import type { EditCommand } from './commands.ts';
import { componentId, makeComponentCommands } from './component-logic.ts';
import { itemSize } from './edits.ts';
import { footprintCorners, r3, type P } from './snap.ts';

type Obj = Record<string, any>;
export type Path = (string | number)[];
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isPoint = (p: unknown): p is number[] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** The most new things one repeat makes. */
export const MAX_COPIES = 200;

export interface RepeatThing {
  uid: string;
  path: Path;
  item: Obj;
  /** what a copy is moved from: its `at`, the middle of its rect, or the mean of its points (as item.copy takes it) */
  anchor: P;
  /** the outline on the plan, for the preview */
  shape: { points: P[]; closed: boolean };
  /** in the garden (site.outdoor, site.features), not on a floor */
  site: boolean;
}

function shapeOf(path: Path, item: Obj): RepeatThing['shape'] | null {
  if (Array.isArray(item.points) && !Array.isArray(item.at)) {
    if (!item.points.length || !item.points.every(isPoint)) return null;
    const points: P[] = item.points.map((p: number[]) => [+p[0]!, +p[1]!]);
    const area = path[1] === 'features' && (FEATURE_TYPES as Record<string, { shape: string }>)[item.type]?.shape === 'area';
    if (points.length === 1) return box([points[0]![0], points[0]![1]], [0.2, 0.2], 0);
    return { points, closed: area || item.closed === true };
  }
  const at = anchorOf(item);
  if (!at) return null;
  const nominal = item.kind === 'listening' ? undefined : CATALOGUE.find((c) => c.type === item.type)?.size;
  const own = item.rect || item.size || item.r !== undefined;
  const size: [number, number] = path[2] === 'lamps' || path[2] === 'devices' ? (own ? itemSize(item) : [0.3, 0.3])
    : nominal && !own ? [nominal[0], nominal[1]] : itemSize(item);
  return box(at, size, +(item.rot ?? 0));
}
const box = (at: P, size: [number, number], rot: number) => ({ points: footprintCorners({ id: '', at, size, rot }) as P[], closed: true });

function anchorOf(item: Obj): P | null {
  if (isPoint(item.at)) return [+item.at[0]!, +item.at[1]!];
  const r = item.rect;
  if (Array.isArray(r) && r.length === 4 && r.every(Number.isFinite)) return [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
  const ps = item.points;
  if (Array.isArray(ps) && ps.length && ps.every(isPoint)) return [0, 1].map((k) => ps.reduce((s: number, p: number[]) => s + +p[k]!, 0) / ps.length) as P;
  return null;
}

/** Whether the path is in a list whose entries item.copy copies. */
const copyableList = (p: Path): boolean => (p[0] === 'floors' && p.length === 4 && ['furniture', 'devices', 'lamps'].includes(String(p[2])))
  || (p[0] === 'site' && p.length === 3 && (p[1] === 'outdoor' || p[1] === 'features'));

/** The things at `paths` as they are repeated together; null when there are none or one of them cannot be
 *  copied (a wall, a room, an opening, a roof, a stair, a building, a railing that stands on a deck or a stair).
 *  A lamp drawn as a model brings its light by itself (item.copy), so a selected light of one is left out. */
export function repeatThings(raw: any, paths: readonly Path[]): RepeatThing[] | null {
  if (!paths.length) return null;
  let ids: Map<string, string>;
  try { ids = uids(raw); } catch { return null; }
  const out: RepeatThing[] = [];
  for (const path of paths) {
    if (!copyableList(path)) return null;
    const item = path.reduce((o: any, k) => o?.[k], raw);
    if (!isObj(item) || (item.type === 'railing' && path[1] === 'features' && (item.on !== undefined || item.stair !== undefined))) return null;
    const sec = path[0] === 'site' ? 'site' : String(raw.floors[path[1] as number]?.id);
    const uid = ids.get(uidKey(sec, String(path[path.length - 2]), path[path.length - 1] as number));
    const anchor = anchorOf(item), shape = shapeOf(path, item);
    if (!uid || !anchor || !shape) return null;
    out.push({ uid, path: [...path], item, anchor, shape, site: path[0] === 'site' });
  }
  const pairs = lampPairs(raw, ids);
  const lights = new Set(out.filter((x) => x.path[2] === 'furniture').map((x) => pairs.get(x.uid)?.lampId).filter(Boolean));
  return out.filter((x) => !lights.has(x.uid));
}

/** Where the row is measured from: one thing's own place, else the middle of the box round them all. */
export function originOf(things: readonly RepeatThing[]): P {
  if (things.length === 1) return things[0]!.anchor;
  const all = things.flatMap((x) => x.shape.points), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** A first spacing that does not put copies on top of the first: 60 cm (as for a piece of furniture), or for
 *  wider things their width along x, rounded up to 10 cm. */
export function firstSpacing(things: readonly RepeatThing[]): number {
  if (things.length === 1 && things[0]!.path[2] === 'furniture') return 0.6;
  const xs = things.flatMap((x) => x.shape.points.map((p) => p[0]));
  return Math.max(0.6, Math.ceil((Math.max(...xs) - Math.min(...xs)) * 10 - 1e-6) / 10);
}

/** Why a row can't be made: 'count' (not a whole number of at least 1), 'spacing', 'many' (over MAX_COPIES new
 *  things), 'short' (the end point is nearer than one spacing). */
export type RowProblem = 'count' | 'spacing' | 'many' | 'short';
export type Row = { offsets: P[] } | { problem: RowProblem };

function steps(count: number, each: P, things: number): Row {
  if (!Number.isInteger(count) || count < 1) return { problem: 'count' };
  if (count * things > MAX_COPIES) return { problem: 'many' };
  return { offsets: Array.from({ length: count }, (_, i): P => [r3(each[0] * (i + 1)), r3(each[1] * (i + 1))]) };
}

/** `count` copies, `spacing` metres apart, towards `angle` degrees (0: +X, 90: +Y). */
export function rowOffsets(count: number, spacing: number, angle: number, things: number): Row {
  if (!(spacing > 0)) return { problem: 'spacing' };
  const a = (angle * Math.PI) / 180, clean = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v);
  return steps(count, [clean(Math.cos(a)) * spacing, clean(Math.sin(a)) * spacing], things);
}

/** Copies from `from` towards `to`: `count` of them with the last one at `to`, or one every `spacing` metres as
 *  far as they fit. */
export function fillOffsets(from: P, to: P, by: { count: number } | { spacing: number }, things: number): Row {
  const dx = to[0] - from[0], dy = to[1] - from[1], d = Math.hypot(dx, dy);
  if ('count' in by) {
    if (d < 0.001) return { problem: 'short' };
    return steps(by.count, [dx / by.count, dy / by.count], things);
  }
  if (!(by.spacing > 0)) return { problem: 'spacing' };
  const count = Math.floor(d / by.spacing + 1e-6);
  if (count < 1) return { problem: 'short' };
  return steps(count, [(dx / d) * by.spacing, (dy / d) * by.spacing], things);
}

/** Every name of a thing that item.copy copies. */
function namesOf(raw: any): Set<string> {
  const out = new Set<string>();
  const add = (list: unknown) => { for (const e of Array.isArray(list) ? list : []) if (isObj(e) && typeof e.name === 'string') out.add(e.name); };
  for (const f of raw?.floors ?? []) for (const k of ['furniture', 'devices', 'lamps']) add(f?.[k]);
  add(raw?.site?.outdoor); add(raw?.site?.features);
  return out;
}

/** The copies as one batch of item.copy, row by row. A named thing's copies are numbered on ("Deck 2", "Deck 3",
 *  skipping taken names); no Home Assistant binding goes along. */
export function copyCommands(raw: any, things: readonly RepeatThing[], offsets: readonly P[]): EditCommand[] {
  const taken = namesOf(raw), next = new Map<string, number>(), out: EditCommand[] = [];
  const numbered = (name: unknown): string | undefined => {
    if (typeof name !== 'string' || !name) return undefined;
    const base = name.replace(/ \d+$/, '');
    let n = next.get(base) ?? 2;
    while (taken.has(`${base} ${n}`)) n++;
    next.set(base, n + 1);
    return `${base} ${n}`;
  };
  for (const by of offsets) for (const thing of things) {
    const name = numbered(thing.item.name);
    out.push({ op: 'item.copy', id: thing.uid, by, drop_refs: true, ...(name ? { name } : {}) });
  }
  return out;
}

/** Keys that are positions along one thing, or that bind it: never shared. */
const NEVER_SHARED = ['profile', 'widths', 'installs', 'on'];

/** component.add for one source thing (without its items): what its copies would share. Null when a component
 *  cannot hold this thing. */
function definition(raw: any, thing: RepeatThing, id: string): { add: Obj; keys: string[] } | null {
  if (thing.item.profile !== undefined || thing.item.widths !== undefined) return null;
  const made = makeComponentCommands(raw, [thing.path], id) as Obj[] | null;
  const type = thing.path[2] === 'lamps' ? 'lamp' : typeof thing.item.type === 'string' ? thing.item.type : undefined;
  const keys: Obj = {};
  for (const [k, v] of Object.entries((made?.[0]?.keys ?? {}) as Obj)) {
    const bound: string[] = [];
    unbound(v, bound);
    if (!NEVER_SHARED.includes(k) && !bound.length) keys[k] = v;
  }
  if (!Object.keys(keys).length && !type) return null;
  return { add: { op: 'component.add', id, ...(type ? { type } : {}), keys }, keys: Object.keys(keys) };
}

/** Whether "Keep them alike" can be offered: some source does not follow a component yet, every such source can
 *  have one, and none has confirmed measurements (making the component rewrites the source too). A thing that
 *  already follows a component needs nothing: its copies follow it as well. */
export function canKeepAlike(raw: any, things: readonly RepeatThing[]): boolean {
  const open = things.filter((x) => typeof x.item.component !== 'string');
  return !!open.length && open.every((x) => x.item.confirmed === undefined && !!definition(raw, x, 'alike'));
}

/** After the copies are made (`raw` with them in it): one component for each source without one, used by the
 *  source and its copies. `copies[i]` are the ids of thing i's copies. */
export function alikeCommands(raw: any, things: readonly RepeatThing[], copies: readonly (readonly string[])[]): EditCommand[] {
  const taken = Object.keys(isObj(raw?.components) ? raw.components : {}), out: Obj[] = [];
  things.forEach((thing, i) => {
    if (typeof thing.item.component === 'string') return;
    const id = componentId(String(thing.item.name ?? '').replace(/ \d+$/, '') || String(thing.item.type ?? thing.item.kind ?? 'lamp'), taken);
    const def = definition(raw, thing, id);
    if (!def) return;
    taken.push(id);
    const sec = thing.site ? 'site' : String(raw.floors[thing.path[1] as number].id);
    const source = uids(raw).get(uidKey(sec, String(thing.path[thing.path.length - 2]), thing.path[thing.path.length - 1] as number))!;
    out.push(def.add, { op: 'component.use', id, items: [source, ...copies[i]!], reset: def.keys });
  });
  return out as unknown as EditCommand[];
}
