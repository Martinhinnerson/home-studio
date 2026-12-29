// H1 (#260) · Design alternatives. An alternative is a named change set against one recorded base revision of the
// house, kept in a sidecar `<house>.alts/<name>.yaml` (never in the house file): the base revision hash and text,
// plus either edit `ops` (replayed on the base) or a full `text` (a snapshot, used for the saved original).
// Adopting one three-way merges base -> alternative into the current house per element (wall, opening, room, item,
// floor's own keys, top-level keys), matched by what they are (`pairList`), by place only when nothing else could be meant. An element
// changed on both sides to different results is a conflict and nothing is written. Pure: text in, text out.
import { parse, stringify } from 'yaml';
import { HouseDocument } from './document.ts';
import { LISTS, uidKey, uids } from './normalize.ts';
import { ensureStableId, fingerprint } from './stable-ids.ts';
import { openProject } from '../io/project.ts';
import type { LookLeft } from './look.ts';

export interface Alternative {
  name: string; created: string;
  title?: string;              // what the person called it, when that cannot be a file name (`name` is one)
  /** A whole copy of the house (`base.text`), not a change set: taking it onto a house gives that house back, whatever
   *  was edited since (core/adopt.ts). Made in the editor. */
  copy?: true;
  /** A design of one detached building (#607): it may change only that building (core/designs.ts). */
  building?: string;
  /** A building's kept present state (`<building>-before-<date>`): taken back onto its own base, it gives `text` exactly. */
  restore?: true;
  /** Only a look (#855): what it changes of colours, materials and furniture pieces, by stable ids, and nothing else of
   *  the house. Put on the house as it is (core/look.ts), so it outlives changes to walls and ground. */
  look?: LookChange[];
  base: { revision: string; text: string };
  ops?: unknown[];
  text?: string;               // the alternative's full file text when it is a snapshot instead of ops
  costs?: Record<string, unknown>;
  adopted?: { at: string; revision: string };
  partial?: { at: string; revision: string; adopted: string[] };   // some elements adopted (--only); the rest remain, rebased on that revision
  trial?: { set: string; layout: string };   // one layout of a trial set (P3, #312): adopted only onto its own base revision
  // Q6 (#328) · its place on the physical timeline: `done` (built on `date`, already in the house file), or a future
  // phase `scheduled`, `approved` or `proposed` for `planned`. Without `status` it is a design idea, not on the timeline.
  status?: 'done' | 'scheduled' | 'approved' | 'proposed';
  date?: string;               // YYYY, YYYY-MM or YYYY-MM-DD: when it was built (status done)
  planned?: string;            // the same: when it is planned (a future phase)
}
/** One change of a look-only alternative (#855, core/look.ts). */
export interface LookChange {
  /** the thing: its key among the house's elements, or materials/<id> (components/, models/, opening_styles/) */
  id: string;
  /** what it is called, to say when it is not there any more */
  name?: string;
  /** what the piece was when it was painted (its type and model): paint for a sofa is not put on the bed that replaced it */
  of?: string;
  /** colours and materials by key, `finish.n` for one inside another; `unset`: keys back to their default */
  set?: Record<string, unknown>;
  unset?: string[];
  /** another piece of furniture in its place, whole: type, model, size, colours and options */
  piece?: Obj;
  /** a piece, or a material or other definition, that only this look has */
  add?: Obj;
  /** a piece that is left out */
  remove?: true;
}
export const ALT_NAME = /^[A-Za-z0-9][\w.-]{0,60}$/;
export class AltError extends Error { constructor(message: string, readonly code: 'invalid_input' | 'not_found' | 'exists' | 'stale' | 'conflict') { super(message); } }

/** `<house>.alts/` beside a loose house; alts/ in a project folder (#398). */
export const altDir = (house: string) => openProject(house).paths.alts;
export const parseAlt = (text: string): Alternative => {
  const a = parse(text);
  if (!a || typeof a.name !== 'string' || typeof a.base?.revision !== 'string' || typeof a.base?.text !== 'string') throw new AltError('not an alternative file', 'invalid_input');
  if (a.building !== undefined && (typeof a.building !== 'string' || !a.building)) throw new AltError('building: is a detached building\'s name', 'invalid_input');
  if (a.look !== undefined) checkLook(a);
  return a;
};
/** A look-only file's shape; what a change may do is checked where it is put on a house (core/look.ts). */
function checkLook(a: Obj): void {
  const bad = (what: string): never => { throw new AltError(`look: ${what}`, 'invalid_input'); };
  if (['building', 'ops', 'text', 'copy'].some((k) => a[k] !== undefined)) return bad('a look-only alternative has no building, ops, text or copy');
  if (!Array.isArray(a.look)) return bad('is a list of changes');
  for (const c of a.look) {
    if (!isObj(c) || typeof c.id !== 'string' || !c.id) return bad('each change has the id of its thing');
    if ([c.set, c.piece, c.add].some((x) => x !== undefined && !isObj(x)) || (c.unset !== undefined && !(Array.isArray(c.unset) && c.unset.every((k: unknown) => typeof k === 'string')))) return bad(`${c.id}: set, piece and add are mappings, and unset is a list of keys`);
    if ([c.set ?? c.unset, c.piece, c.add, c.remove].filter((x) => x !== undefined).length !== 1) return bad(`${c.id}: give one of set/unset, piece, add and remove`);
  }
}
export const stringifyAlt = (a: Alternative) => stringify(a, { lineWidth: 0 });

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

const SITE = '@site', BUILDINGS = '@buildings';
/** The first part of the keys of a floor and what is on it: its id, or `floor:<id>` when that would read as something
 *  else: the house's own keys (`top/`), the site's (`@site/`), or two parts where there is a / in it. */
export const floorKey = (id: string): string =>
  (id === 'top' || /^@|^floor:|\//.test(id) ? `floor:${id.replace(/%/g, '%25').replace(/\//g, '%2F')}` : id);
/** The key of the wall an opening's key is in; null for anything else, also a wall or a thing called `o`. */
export const wallOfKey = (key: string): string | null => /^([^/]+\/walls\/[^/]+)\/o\//.exec(key)?.[1] ?? null;
/** The id of the floor an element's key is on; null for the house's own keys, the site's and the buildings'. */
export function floorOfKey(key: string): string | null {
  const head = key.split('/')[0]!;
  if (head === 'top' || head.startsWith('@')) return null;
  return head.startsWith('floor:') ? head.slice(6).replace(/%2F/g, '/').replace(/%25/g, '%') : head;
}
/** One thing of the house. `own`: what it is called in its own file, when that is not the last part of its key (it was
 *  matched with a thing of the other house). `sure`: matched by what it is, not by its place in the list. */
export interface Element { value: any; path: (string | number)[]; parent?: string; list?: (string | number)[]; own?: string; sure?: boolean }
type Path = (string | number)[];
const str = (v: unknown) => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : undefined);
/** A wall written as [x0, y0, x1, y1] is the same thing as one with `from` and `to`. */
const long = (v: unknown, list: string): unknown => (list === 'walls' && Array.isArray(v) && v.length >= 4 ? { from: [v[0], v[1]], to: [v[2], v[3]] } : v);
const labelOf = (o: Obj) => str(o.key) ?? str(o.id) ?? str(o.uid);
/** Stable identity of each item of one list (#606): key (a room's key outlives the id an edit stamps on it), id, uid, then a
 *  name that is unique in the list; the place in the list only when an item has none (old files without ids), or shares it. */
export function idsOf(list: unknown[]): string[] {
  const names = new Map<string, number>(), labels = new Map<string, number>();
  const count = (m: Map<string, number>, k: string | undefined) => { if (k) m.set(k, (m.get(k) ?? 0) + 1); };
  for (const o of list) if (isObj(o)) { count(names, str(o.name)); count(labels, labelOf(o)); }
  return list.map((o, i) => {
    if (!isObj(o)) return `#${i}`;
    const n = str(o.name), label = labelOf(o);
    if (label) return labels.get(label) === 1 ? label : `#${i}`;
    return n && names.get(n) === 1 ? `name:${n}` : `#${i}`;
  });
}

// ---- which thing is which (#808) ---------------------------------------------------------------------------------
// Two versions of a list are matched by uid, then key, id, the same content apart from an id, and a name only one thing
// has. What is left is matched by its place only when it is alike and no other thing could be meant. When in doubt
// nothing is matched: a thing then reads as removed and another as added, which is never wrong, only longer.

/** A thing without what only says which one it is; a wall without its openings, which are things of their own. */
const content = (o: Obj): string => { const { id: _i, uid: _u, openings: _o, ...rest } = o; return canon(rest); };
const kindOf = (o: Obj) => `${o.type ?? ''}|${o.kind ?? ''}`;
/** Enough in common to be one thing that was changed. 2: half of what is written, or a shared wall end; 1: a wall as long
 *  and in the same direction (moved); 0: no. */
function alike(a: Obj, b: Obj): 0 | 1 | 2 {
  if (kindOf(a) !== kindOf(b)) return 0;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== 'id' && k !== 'uid' && k !== 'openings');
  if (keys.length && keys.filter((k) => same(a[k], b[k])).length * 2 >= keys.length) return 2;
  const ends = (w: Obj) => (Array.isArray(w.from) && Array.isArray(w.to) ? [w.from.map(Number), w.to.map(Number)] : null), x = ends(a), y = ends(b);
  if (!x || !y) return 0;
  if (x.some((p) => y.some((q) => same(p, q)))) return 2;
  const run = (e: number[][]) => [e[1]![0]! - e[0]![0]!, e[1]![1]! - e[0]![1]!], r = run(x), s = run(y);
  return Math.abs(r[0]! - s[0]!) < 1e-6 && Math.abs(r[1]! - s[1]!) < 1e-6 ? 1 : 0;
}

/** For each thing of `now`, the thing of `was` it is; undefined: a new one. */
export function pairList(was: unknown[], now: unknown[]): ({ at: number; sure: boolean } | undefined)[] {
  const out: ({ at: number; sure: boolean } | undefined)[] = now.map(() => undefined);
  const left = new Set(was.flatMap((o, i) => (isObj(o) ? [i] : []))), right = new Set(now.flatMap((o, i) => (isObj(o) ? [i] : [])));
  const A = was as Obj[], B = now as Obj[];
  const take = (i: number, j: number, sure: boolean) => { out[j] = { at: i, sure }; left.delete(i); right.delete(j); };
  /** pairs what has the same text of this kind, when only one thing on each side has it */
  const by = (of: (o: Obj) => string | undefined, may: (a: Obj, b: Obj) => boolean = () => true, among?: 'all') => {
    const index = (list: Obj[], open: Set<number>) => {
      const m = new Map<string, number | null>();
      for (const i of among ? list.keys() : open) { const k = isObj(list[i]) ? of(list[i]!) : undefined; if (k !== undefined) m.set(k, m.has(k) ? null : i); }
      return m;
    };
    const a = index(A, left), b = index(B, right);
    for (const [k, j] of b) { const i = a.get(k); if (i != null && j !== null && left.has(i) && right.has(j) && may(A[i]!, B[j]!)) take(i, j, true); }
  };
  by((o) => str(o.uid));
  by((o) => str(o.key));
  by((o) => str(o.id));
  by(labelOf, (a, b) => !(str(a.id) && str(b.id)) && !(str(a.key) && str(b.key)));     // its uid became its id
  // the same thing apart from an id only one of them has; of several that are quite the same, one is as good as another
  const twins = new Map<string, [number[], number[]]>();
  const put = (o: Obj, side: 0 | 1, i: number) => { const k = content(o), t = twins.get(k) ?? [[], []]; t[side].push(i); twins.set(k, t); };
  for (const i of left) put(A[i]!, 0, i);
  for (const j of right) put(B[j]!, 1, j);
  for (const [a, b] of twins.values()) {
    const sure = a.length === b.length;
    const fits = (i: number, j: number) => !(labelOf(A[i]!) && labelOf(B[j]!));
    for (const j of b) if (a.includes(j) && left.has(j) && right.has(j) && fits(j, j)) take(j, j, sure);
    for (const j of b) { const i = right.has(j) ? a.find((x) => left.has(x) && fits(x, j)) : undefined; if (i !== undefined) take(i, j, sure); }
  }
  // a name only one thing has, counted over the whole list; with an id on one side it must be the same kind of thing too
  // (a thing taken away and another of that kind made under its name is the same thing here, as it always was: #606)
  by((o) => str(o.name), (a, b) => (!labelOf(a) && !labelOf(b)) || (!(labelOf(a) && labelOf(b)) && kindOf(a) === kindOf(b)), 'all');
  // a wall that holds a door or window with the same id
  const inside = (o: Obj) => (Array.isArray(o.openings) ? o.openings.map((x: unknown) => (isObj(x) ? str(x.id) : undefined)).find((x: unknown) => x) : undefined);
  by(inside, (a, b) => !(labelOf(a) && labelOf(b)));
  // what is left between the same two matched neighbours
  const partner = new Map(out.flatMap((p, j) => (p ? [[p.at, j] as const] : [])));
  const near = (i: number, side: 0 | 1, step: 1 | -1): number => {
    for (let k = i + step; k >= 0 && k < (side ? now : was).length; k += step) { const m = side ? k : partner.get(k); if (m !== undefined && out[m]) return m; }
    return -1;
  };
  const gaps = new Map<string, [number[], number[]]>();
  for (const [side, open] of [[0, left], [1, right]] as const) for (const i of open) {
    const k = `${near(i, side, -1)}|${near(i, side, 1)}`, g = gaps.get(k) ?? [[], []];
    g[side].push(i); gaps.set(k, g);
  }
  for (const [a, b] of gaps.values()) {
    const how = (i: number, j: number) => (labelOf(A[i]!) && labelOf(B[j]!) ? 0 : alike(A[i]!, B[j]!));
    if (a.length === b.length) { a.forEach((i, n) => { if (how(i, b[n]!)) take(i, b[n]!, false); }); continue; }
    for (const least of [2, 1]) {
      const open = a.filter((i) => left.has(i)), fits = b.map((j) => (right.has(j) ? open.filter((i) => how(i, j) >= least) : []));
      b.forEach((j, n) => { const i = fits[n]![0]; if (fits[n]!.length === 1 && fits.filter((f) => f.includes(i!)).length === 1) take(i!, j, false); });
    }
  }
  return out;
}

/** The key of each thing of a list: its own, or that of the thing of `was` it is. */
function keysOf(list: unknown[], was: unknown[] | undefined): { key: string; own?: string; sure?: boolean; at?: number }[] {
  const own = idsOf(list);
  if (!was) return own.map((key) => ({ key }));
  const theirs = idsOf(was), used = new Set(theirs);
  return pairList(was, list).map((p, i) => {
    let key = p ? theirs[p.at]! : own[i]!;
    if (!p) { while (used.has(key)) key += '+'; used.add(key); }           // another thing had that name or place
    return { key, ...(key !== own[i] ? { own: own[i]! } : {}), ...(p ? { sure: p.sure, at: p.at } : {}) };
  });
}

/** Every element of a house, by key. Walls drop their openings (those are elements of their own). With `ref`, another
 *  version of the same house, a thing that is in both has the key it has there, whatever ids it got or lost since. */
export function elements(raw: any, ref?: any): Map<string, Element> {
  const out = new Map<string, Element>();
  const things = (v: unknown, k: string): v is unknown[] => Array.isArray(v) && v.some((o) => isObj(long(o, k)));
  const longs = (v: unknown, k: string) => (Array.isArray(v) ? v.map((o) => long(o, k)) : undefined);
  /** a mapping's own keys, without its lists of things. A list emptied or first filled is told by its things, not here. */
  const split = (v: Obj, was: any, each: (k: string, list: unknown[]) => void): Obj => {
    const meta: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      if (things(x, k)) { each(k, longs(x, k)!); if (Array.isArray(was?.[k]) && !was[k].length) meta[k] = []; }
      else if (!(Array.isArray(x) && !x.length && things(was?.[k], k))) meta[k] = x;
    }
    return meta;
  };
  const add = (prefix: string, list: unknown[], was: unknown, path: Path, each?: (key: string, o: Obj, i: number, at?: number) => void) => {
    const keys = keysOf(list, ref === undefined ? undefined : Array.isArray(was) ? was : []);
    list.forEach((o, i) => {
      if (!isObj(o)) return;
      const { key, own, sure, at } = keys[i]!;
      out.set(`${prefix}/${key}`, { value: o, path: [...path, i], list: path, ...(own ? { own } : {}), ...(sure !== undefined ? { sure } : {}) });
      each?.(`${prefix}/${key}`, o, i, at);
    });
  };
  for (const [k, v] of Object.entries(isObj(raw) ? raw : {})) {
    // each detached building (`buildings: [{name, at, rot}]`) is an element of its own (#621)
    if (k === 'buildings' && things(v, k)) { add(BUILDINGS, v, ref?.[k], [k]); continue; }
    if (k !== 'site' || !isObj(v)) { if (k !== 'floors') out.set(`top/${k}`, { value: v, path: [k] }); continue; }
    // the site's lists of mappings (roofs, features, outdoor ...) are elements of their own, so two changes to different items merge
    const meta = split(v, ref?.site, (sk, list) => add(`${SITE}/${sk}`, list, ref?.site?.[sk], ['site', sk]));
    out.set('top/site', { value: meta, path: ['site'] });
  }
  const before: unknown[] = Array.isArray(ref?.floors) ? ref.floors : [];
  (Array.isArray(raw?.floors) ? raw.floors : []).forEach((f: Obj, fi: number) => {
    if (!isObj(f)) return;
    const fid = String(f.id ?? `#${fi}`), was = before.find((x, i) => isObj(x) && String(x.id ?? `#${i}`) === fid) as Obj | undefined;
    const head = floorKey(fid), meta = split(f, was, (k, list) => add(`${head}/${k}`, list, longs(was?.[k], k), ['floors', fi, k], k !== 'walls' ? undefined : (wk, w, i, at) => {
      const { openings, ...rest } = w;
      out.get(wk)!.value = rest;
      if (!Array.isArray(openings)) return;
      const old = at === undefined ? undefined : (longs(was?.[k], k)![at] as Obj).openings;
      add(`${wk}/o`, openings, old, ['floors', fi, k, i, 'openings']);
      for (const [ok, e] of out) if (ok.startsWith(`${wk}/o/`)) e.parent = wk;
    }));
    out.set(`${head}/floor`, { value: meta, path: ['floors', fi] });
  });
  return out;
}

/** `ids`: the thing only got an id, nothing of it changed. `own`: what the changed house calls it, when the key does not say. */
export interface Change { key: string; op: 'add' | 'change' | 'remove'; ids?: true; own?: string }
/** `whole`: one side took away the thing itself (a wall, a floor) and the other changed something in it: what is in it
 *  goes the same way, whichever side is taken. */
export interface Conflict { key: string; base: unknown; alternative: unknown; current: unknown; whole?: true }
export interface MergeResult { mode: 'direct' | 'rebased' | 'partial' | 'conflict'; changes: Change[]; conflicts: Conflict[]; text?: string; skipped?: Change[]; /** what of a look could not be put on the house (#855) */ left?: LookLeft[] }

/** Whether `to` is `from` with an id it did not have, and nothing else. */
const gotId = (from: unknown, to: unknown): boolean => isObj(from) && isObj(to) && !same(from, to) && content(from) === content(to)
  && (['id', 'uid'] as const).every((k) => from[k] === undefined || same(from[k], to[k]));

/** Which elements `to` changes against `from`; `was`: the elements of `from`, when they are known. */
export function diffElements(from: any, to: any, was = elements(from)): Change[] {
  return changesOf(was, elements(to, from ?? {}));
}
function changesOf(a: Map<string, Element>, b: Map<string, Element>): Change[] {
  const out: Change[] = [];
  for (const [key, e] of b) {
    const o = a.get(key), own = e.own ? { own: e.own } : {};
    if (!o) out.push({ key, op: 'add', ...own });
    else if (!same(o.value, e.value)) out.push({ key, op: 'change', ...(gotId(o.value, e.value) ? { ids: true as const } : {}), ...own });
  }
  for (const key of a.keys()) if (!b.has(key)) out.push({ key, op: 'remove' });
  return out;
}

/** The changes an `--only` list names (by element id, room key, or full element key), plus what they depend on: an
 *  opening's new wall, a new floor for what stands on it. The rest is `skipped`. */
export function selectChanges(changes: Change[], only: string[]): { chosen: Change[]; skipped: Change[] } {
  const byKey = new Map(changes.map((c) => [c.key, c]));
  const want = new Set<string>();
  for (const id of only) {
    const hits = changes.filter((c) => c.key === id || c.key.split('/').pop() === id || c.own === id);
    if (!hits.length) throw new AltError(`--only ${id}: the alternative changes no element with that id (see apply-preview for the changed elements)`, 'invalid_input');
    for (const h of hits) want.add(h.key);
  }
  for (const k of [...want]) {
    const wall = wallOfKey(k);
    if (wall && byKey.get(wall)?.op === 'add') want.add(wall);
    const floor = k.startsWith('top/') ? null : k.split('/')[0] + '/floor';
    if (floor && byKey.get(floor)?.op === 'add') want.add(floor);
  }
  return { chosen: changes.filter((c) => want.has(c.key)), skipped: changes.filter((c) => !want.has(c.key)) };
}

/** The thing another one is in: a wall for its openings, a floor for what is on it, the site for its things. */
function holderOf(key: string): string | null {
  const wall = wallOfKey(key);
  if (wall) return wall;
  if (key.startsWith(`${SITE}/`)) return 'top/site';
  if (key.startsWith('top/') || key.startsWith(`${BUILDINGS}/`) || key.endsWith('/floor')) return null;
  return `${key.split('/')[0]}/floor`;
}
/** Whether `key` is in the holder `of`, at any depth. */
export const isIn = (key: string, of: string): boolean =>
  key !== of && (of === 'top/site' ? key.startsWith(`${SITE}/`) : of.endsWith('/floor') && of.split('/').length === 2 ? key.startsWith(`${of.split('/')[0]}/`) : key.startsWith(`${of}/o/`));

/** Which side a thing both changed is taken from. */
export type Side = 'alternative' | 'current';
export interface MergeOptions { only?: string[]; /** settles a conflict by its key; undefined: it stays one */ settle?: (key: string) => Side | undefined }

/** A thing and what is in it, as text. */
const family = (m: Map<string, Element>, key: string) => canon([...m].filter(([k]) => k === key || isIn(k, key)).map(([k, e]) => [k, e.value]).sort(([a], [b]) => (a! < b! ? -1 : 1)));
/** A thing one side has no more, while it has a new one like it: most likely it was changed, too much or too many at once
 *  to be sure. When the other side changed it too (or has it no more), the new one gets its key: so it is asked, and not
 *  kept unasked beside the other. */
function findLost(eb: Map<string, Element>, ea: Map<string, Element>, ec: Map<string, Element>) {
  const rename = (m: Map<string, Element>, from: string, to: string) => {
    for (const [k, e] of [...m]) if (k === from || isIn(k, from)) {
      m.delete(k);
      m.set(to + k.slice(from.length), k === from ? { ...e, own: e.own ?? from.split('/').pop()!, sure: false } : { ...e, parent: to });
    }
  };
  for (const [key, e] of eb) {
    if (!e.list || !isObj(e.value) || (ea.has(key) && ec.has(key))) continue;
    const was = family(eb, key), touched = (m: Map<string, Element>) => family(m, key) !== was;
    const list = key.slice(0, key.lastIndexOf('/') + 1);
    const like = (m: Map<string, Element>) => {
      const all = [...m].filter(([k, x]) => !eb.has(k) && k.startsWith(list) && !k.slice(list.length).includes('/') && isObj(x.value) && !(labelOf(e.value) && labelOf(x.value)));
      return (all.find(([, x]) => alike(e.value, x.value) === 2) ?? all.find(([, x]) => alike(e.value, x.value)))?.[0];
    };
    const a = ea.has(key) || !touched(ec) ? undefined : like(ea), c = ec.has(key) || !touched(ea) ? undefined : like(ec);
    if (a) rename(ea, a, key);
    if (c) rename(ec, c, key);
  }
}

/** Take the changes base -> alt onto `currentText`. `baseText`, `altText` and `currentText` are house files. */
export function mergeAlt(baseText: string, altText: string, currentText: string, opts: MergeOptions = {}): MergeResult {
  const B = parse(baseText) ?? {}, A = parse(altText), C = parse(currentText);
  const eb = elements(B), ea = elements(A, B), ec = elements(C, B);
  findLost(eb, ea, ec);
  const changes = changesOf(eb, ea);
  let chosen = changes, skipped: Change[] | undefined;
  if (opts.only?.length) { const sel = selectChanges(changes, opts.only); chosen = sel.chosen; skipped = sel.skipped; }
  else if (currentText === baseText) return { mode: 'direct', changes, conflicts: [], text: altText };
  const val = (m: Map<string, Element>, k: string) => m.get(k)?.value;
  const clash = new Map<string, Conflict>();
  const conflict = (key: string, whole = false) => { if (!clash.get(key)?.whole) clash.set(key, { key, base: val(eb, key) ?? null, alternative: val(ea, key) ?? null, current: val(ec, key) ?? null, ...(whole ? { whole: true as const } : {}) }); };
  // a wall matched only by its place, with something changed in or on it on both sides: its doors could be another wall's
  for (const [k, w] of eb) {
    if (w.parent || k.split('/')[1] !== 'walls' || !ea.has(k) || !ec.has(k) || (ea.get(k)!.sure !== false && ec.get(k)!.sure !== false)) continue;
    const [b, a, c] = [family(eb, k), family(ea, k), family(ec, k)];
    if (a !== b && c !== b && a !== c) conflict(k, true);
  }
  const todo: (Change & { keep?: string[]; graft?: true })[] = [];
  for (const ch of chosen) {
    const b = val(eb, ch.key), a = val(ea, ch.key), c = val(ec, ch.key), holder = holderOf(ch.key);
    // the wall or floor it is in is gone from the current house
    const gone = [holder, holder && holderOf(holder)].find((h) => h && eb.has(h) && !ec.has(h));
    if (gone && a !== undefined && !gotId(b, a)) { conflict(gone, true); continue; }
    if (ch.op === 'remove' && c !== undefined) {
      // taking it away takes what is in it: nothing the current house changed or added there may go unasked
      const lost = [...ec.keys()].some((k) => isIn(k, ch.key) && !same(val(eb, k), val(ec, k)) && !gotId(val(eb, k), val(ec, k)));
      if (lost) { conflict(ch.key, true); continue; }
    }
    if (same(b, c) || (a === undefined && gotId(b, c))) todo.push(ch);   // current did not touch it, or only gave it an id
    else if (same(a, c)) continue;                  // both made the same change
    else if (c === undefined && gotId(b, a)) continue;      // it only got an id here, and is gone there
    // one side only gave it an id: that and the other side's change go together, when it is surely the same thing
    else if (gotId(b, a) && c !== undefined && ea.get(ch.key)!.sure && ec.get(ch.key)!.sure && idsAgree(a, c)) todo.push({ ...ch, graft: true });
    else if (gotId(b, c) && a !== undefined && ea.get(ch.key)!.sure && ec.get(ch.key)!.sure && idsAgree(a, c)) todo.push({ ...ch, keep: ['id', 'uid'] });
    else conflict(ch.key, b === undefined && [...ea.keys(), ...ec.keys()].some((k) => isIn(k, ch.key)));
  }
  for (const w of [...clash.values()].filter((x) => x.whole)) for (const k of [...clash.keys()]) if (isIn(k, w.key)) clash.delete(k);
  const settled = new Map([...clash.keys()].map((k) => [k, opts.settle?.(k)]));
  if ([...settled.values()].some((v) => !v)) return { mode: 'conflict', changes, conflicts: [...clash.values()].filter((c) => !settled.get(c.key)) };
  const wholes = [...clash.values()].filter((x) => x.whole).map((x) => x.key);
  const work = todo.filter((c) => !wholes.some((w) => isIn(c.key, w)));
  for (const [key, side] of settled) {
    if (side === 'current') continue;
    if (clash.get(key)!.whole) { if (ec.has(key)) work.push({ key, op: 'remove' }); if (ea.has(key)) work.push({ key, op: 'add' }); if (key === 'top/site') for (const k of ea.keys()) if (isIn(k, key)) work.push({ key: k, op: 'add' }); }
    else work.push({ key, op: !ea.has(key) ? 'remove' : ec.has(key) ? 'change' : 'add' });
  }

  const doc = HouseDocument.parse(currentText);
  // where each thing is now; an entry put in or taken out moves the later ones of its list
  const at = new Map([...ec].map(([k, e]) => [k, [...e.path] as Path]));
  const shift = (list: Path, from: number, by: 1 | -1) => {
    for (const p of at.values()) if (p.length > list.length && list.every((x, i) => x === p[i]) && (p[list.length] as number) >= from) p[list.length] = (p[list.length] as number) + by;
  };
  const isWall = (k: string) => k.split('/')[1] === 'walls' && !wallOfKey(k);
  const rawOf = (e: Element): any => e.path.reduce<any>((o, k) => o?.[k], A);
  const added = new Set<string>();
  const order = (c: Change) => (c.op === 'remove' ? 0 : c.op === 'change' ? 1 : c.key.endsWith('/floor') || c.key.startsWith('top/') ? 2 : 3);
  work.sort((x, y) => order(x) - order(y));
  for (const ch of work) {
    const want = ea.get(ch.key), p = at.get(ch.key);
    if (ch.op === 'remove') {
      if (!p) continue;                                                              // went with its wall or floor
      doc.remove(p);
      const n = p[p.length - 1];
      for (const [k, q] of at) if (k === ch.key || isIn(k, ch.key)) at.delete(k);
      if (typeof n === 'number') shift(p.slice(0, -1), n + 1, -1);
      continue;
    }
    if (!want) continue;
    if (ch.op === 'change') {
      if (!p) continue;
      const cur = val(ec, ch.key), wv = want.value;
      if (ch.graft) {
        if (Array.isArray(doc.get(p))) doc.set(p, cur);
        for (const k of ['id', 'uid']) if (wv[k] !== undefined && cur[k] === undefined) doc.set([...p, k], wv[k]);
        continue;
      }
      if (!isObj(wv) || !isObj(cur)) { doc.set(p, wv); continue; }
      if (Array.isArray(doc.get(p))) doc.set(p, cur);                                // a short wall: written out first
      for (const [k, v] of Object.entries(wv)) {
        if (same(cur[k], v)) continue;
        // an emptied list: its things were taken out one by one above, what the current house added stays
        if (Array.isArray(v) && !v.length) { const now = doc.get([...p, k]); if (Array.isArray(now) && now.length && !Array.isArray(cur[k])) continue; }
        doc.set([...p, k], v);
      }
      for (const k of Object.keys(cur)) if (!(k in wv) && !ch.keep?.includes(k)) doc.remove([...p, k]);
      continue;
    }
    // add
    if (added.has(ch.key) || (want.parent && added.has(want.parent))) continue;      // came with its new wall
    if (ch.key.startsWith('top/')) { doc.set(want.path, want.value); at.set(ch.key, [...want.path]); continue; }
    if (ch.key.endsWith('/floor') && ch.key.split('/').length === 2) {
      const floors: Obj[] = A.floors ?? [], n = want.path[1] as number, fl = floors[n];
      // at its place among the floors both have: the list runs from the lowest up, and the views read it so
      const have: Obj[] = (doc.raw() as any).floors ?? [], find = (f: Obj) => have.findIndex((x) => x?.id !== undefined && x.id === f?.id);
      const under = floors.slice(0, n).map(find).filter((i) => i >= 0).pop(), over = floors.slice(n + 1).map(find).find((i) => i >= 0);
      const to = under !== undefined ? under + 1 : over ?? have.length;
      doc.insert(['floors'], to, fl);
      shift(['floors'], to, 1);
      for (const k of ea.keys()) if (isIn(k, ch.key)) added.add(k);                  // the whole floor came with it
      at.set(ch.key, ['floors', to]);
      continue;
    }
    const holder = holderOf(ch.key), hp = holder ? at.get(holder) : undefined;
    let list: Path;
    if (ch.key.startsWith(`${SITE}/`) || ch.key.startsWith(`${BUILDINGS}/`)) list = want.list!;
    else if (!hp) throw new AltError(`${ch.key}: what it belongs to is not in the house`, 'conflict');
    else if (want.parent) { if (Array.isArray(doc.get(hp))) doc.set(hp, val(ec, holder!)); list = [...hp, 'openings']; }
    else list = [...hp, want.list![2]!];
    if (isWall(ch.key)) added.add(ch.key);                                           // with its openings
    const value = rawOf(want), have = doc.get(list);
    if (Array.isArray(have)) { doc.insert(list, Infinity, value); at.set(ch.key, [...list, have.length]); }
    else { doc.set(list, [value]); at.set(ch.key, [...list, 0]); }
  }
  return { mode: skipped ? 'partial' : 'rebased', changes, conflicts: [], text: doc.toString(), ...(skipped ? { skipped } : {}) };
}
/** No id of one contradicts the other's. */
function idsAgree(a: Obj, c: Obj): boolean { return (['id', 'uid'] as const).every((k) => a[k] === undefined || c[k] === undefined || same(a[k], c[k])); }

// ---- stable ids (#388) -------------------------------------------------------------------------------------------

/** Gives every wall, opening, room (without a key) and floor item that lacks an `id:` one, so a later merge matches them
 *  by id and not by position. An item gets the id it already answers to (its uid), so nothing it is bound to changes.
 *  Short-form walls and everything else stay as they are. Returns the text unchanged when nothing needed one. */
export function stampIds(text: string, only?: (floor: Obj) => boolean): string {
  const doc = HouseDocument.parse(text);
  const raw: any = doc.raw();
  const ids = uids(raw);
  (raw.floors ?? []).forEach((f: Obj, fi: number) => {
    if (!isObj(f) || (only && !only(f))) return;
    const bare = (v: unknown) => isObj(v) && !(typeof v.id === 'string' && v.id);
    (Array.isArray(f.walls) ? f.walls : []).forEach((w: unknown, wi: number) => {
      if (!isObj(w)) return;
      if (bare(w)) ensureStableId(doc, 'wall', ['floors', fi, 'walls', wi]);
      (Array.isArray(w.openings) ? w.openings : []).forEach((o: unknown, j: number) => { if (bare(o)) ensureStableId(doc, 'opening', ['floors', fi, 'walls', wi, 'openings', j]); });
    });
    (Array.isArray(f.rooms) ? f.rooms : []).forEach((r: unknown, ri: number) => { if (bare(r) && !(isObj(r) && typeof r.key === 'string' && r.key)) ensureStableId(doc, 'room', ['floors', fi, 'rooms', ri]); });
    for (const l of LISTS) (Array.isArray(f[l]) ? f[l] : []).forEach((it: unknown, i: number) => {
      const uid = ids.get(uidKey(String(f.id), l, i));
      if (bare(it) && uid) doc.set(['floors', fi, l, i, 'id'], uid);
    });
  });
  const out = doc.toString();
  return out === text ? text : out;
}

/** Copies ids from `from` (a stamped house) onto the same elements of `text` (an alternative's snapshot, derived from the
 *  unstamped `original`): by identical content first, then by position among what is left; then stamps what remains. */
export function carryIds(text: string, original: string, from: string): string {
  const doc = HouseDocument.parse(text), raw: any = doc.raw(), O: any = parse(original), F: any = parse(from);
  const pair = (mine: Obj[], theirs: Obj[], theirsStamped: Obj[], put: (i: number, id: string) => void) => {
    const used = new Set<number>(), done = new Set<number>();
    mine.forEach((m, i) => {
      if (!isObj(m) || m.id) return;
      const k = theirs.findIndex((t, j) => !used.has(j) && isObj(t) && fingerprint(t) === fingerprint(m));
      if (k >= 0 && isObj(theirsStamped[k]) && theirsStamped[k].id) { used.add(k); done.add(i); put(i, String(theirsStamped[k].id)); }
    });
    mine.forEach((m, i) => {
      if (!isObj(m) || m.id || done.has(i) || used.has(i) || !isObj(theirs[i]) || !isObj(theirsStamped[i]) || !theirsStamped[i].id) return;
      used.add(i); put(i, String(theirsStamped[i].id));
    });
  };
  (raw.floors ?? []).forEach((f: Obj, fi: number) => {
    const of = (O.floors ?? []).find((x: Obj) => x?.id === f?.id), ff = (F.floors ?? []).find((x: Obj) => x?.id === f?.id);
    if (!isObj(f) || !of || !ff) return;
    const walls = (Array.isArray(f.walls) ? f.walls : []) as Obj[];
    pair(walls, of.walls ?? [], ff.walls ?? [], (i, id) => doc.set(['floors', fi, 'walls', i, 'id'], id));
    walls.forEach((w, wi) => {
      const j = (of.walls ?? []).findIndex((t: Obj, x: number) => isObj(t) && (ff.walls?.[x]?.id) === (doc.get(['floors', fi, 'walls', wi, 'id']) as unknown));
      if (j < 0 || !isObj(w) || !Array.isArray(w.openings)) return;
      pair(w.openings, of.walls[j].openings ?? [], ff.walls[j].openings ?? [], (i, id) => doc.set(['floors', fi, 'walls', wi, 'openings', i, 'id'], id));
    });
  });
  return stampIds(doc.toString());
}
