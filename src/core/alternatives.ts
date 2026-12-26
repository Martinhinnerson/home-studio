// H1 (#260) · Design alternatives. An alternative is a named change set against one recorded base revision of the
// house, kept in a sidecar `<house>.alts/<name>.yaml` (never in the house file): the base revision hash and text,
// plus either edit `ops` (replayed on the base) or a full `text` (a snapshot, used for the saved original).
// Adopting one three-way merges base -> alternative into the current house per element (wall, opening, room, item,
// floor's own keys, top-level keys), keyed by stable id (`id:`, rooms by `key`), else by position. An element
// changed on both sides to different results is a conflict and nothing is written. Pure: text in, text out.
import { parse, stringify } from 'yaml';
import { HouseDocument } from './document.ts';
import { LISTS, uidKey, uids } from './normalize.ts';
import { ensureStableId, fingerprint } from './stable-ids.ts';
import { openProject } from '../io/project.ts';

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
export const ALT_NAME = /^[A-Za-z0-9][\w.-]{0,60}$/;
export class AltError extends Error { constructor(message: string, readonly code: 'invalid_input' | 'not_found' | 'exists' | 'stale' | 'conflict') { super(message); } }

/** `<house>.alts/` beside a loose house; alts/ in a project folder (#398). */
export const altDir = (house: string) => openProject(house).paths.alts;
export const parseAlt = (text: string): Alternative => {
  const a = parse(text);
  if (!a || typeof a.name !== 'string' || typeof a.base?.revision !== 'string' || typeof a.base?.text !== 'string') throw new AltError('not an alternative file', 'invalid_input');
  if (a.building !== undefined && (typeof a.building !== 'string' || !a.building)) throw new AltError('building: is a detached building\'s name', 'invalid_input');
  return a;
};
export const stringifyAlt = (a: Alternative) => stringify(a, { lineWidth: 0 });

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

const SITE = '@site', BUILDINGS = '@buildings';
export interface Element { value: any; path: (string | number)[]; parent?: string; list?: (string | number)[] }
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
/** Stable identity of each item of one list (#606): key (a room's key outlives the id an edit stamps on it), id, uid, then a
 *  name that is unique in the list; the place in the list only when an item has none (old files without ids). */
export function idsOf(list: unknown[]): string[] {
  const names = new Map<string, number>();
  for (const o of list) { const n = isObj(o) ? str(o.name) : undefined; if (n) names.set(n, (names.get(n) ?? 0) + 1); }
  return list.map((o, i) => {
    if (!isObj(o)) return `#${i}`;
    const n = str(o.name);
    return str(o.key) ?? str(o.id) ?? str(o.uid) ?? (n && names.get(n) === 1 ? `name:${n}` : `#${i}`);
  });
}

/** Every element of a house, by key. Walls drop their openings (those are elements of their own). */
export function elements(raw: any): Map<string, Element> {
  const out = new Map<string, Element>();
  for (const [k, v] of Object.entries(isObj(raw) ? raw : {})) {
    // each detached building (`buildings: [{name, at, rot}]`) is an element of its own (#621)
    if (k === 'buildings' && Array.isArray(v) && v.some(isObj)) {
      const ids = idsOf(v);
      v.forEach((o, i) => isObj(o) && out.set(`${BUILDINGS}/${ids[i]}`, { value: o, path: ['buildings', i], list: ['buildings'] }));
      continue;
    }
    if (k !== 'site' || !isObj(v)) { if (k !== 'floors') out.set(`top/${k}`, { value: v, path: [k] }); continue; }
    // the site's lists of mappings (roofs, features, outdoor ...) are elements of their own, so two changes to different items merge
    const meta: Obj = {};
    for (const [sk, sv] of Object.entries(v)) {
      if (Array.isArray(sv) && sv.some(isObj)) {
        const ids = idsOf(sv);
        sv.forEach((o, i) => isObj(o) && out.set(`${SITE}/${sk}/${ids[i]}`, { value: o, path: ['site', sk, i], list: ['site', sk] }));
      } else meta[sk] = sv;
    }
    out.set('top/site', { value: meta, path: ['site'] });
  }
  (raw?.floors ?? []).forEach((f: Obj, fi: number) => {
    if (!isObj(f)) return;
    const fid = String(f.id ?? `#${fi}`), meta: Obj = {};
    for (const [k, v] of Object.entries(f)) {
      if (Array.isArray(v) && v.some(isObj)) {
        const ids = idsOf(v);
        v.forEach((o, i) => {
          if (!isObj(o)) return;
          const wk = `${fid}/${k}/${ids[i]}`, { openings, ...rest } = o;
          out.set(wk, { value: k === 'walls' ? rest : o, path: ['floors', fi, k, i], list: ['floors', fi, k] });
          const oids = k === 'walls' && Array.isArray(openings) ? idsOf(openings) : [];
          if (k === 'walls' && Array.isArray(openings)) openings.forEach((p, j) => isObj(p) && out.set(`${wk}/o/${oids[j]}`, { value: p, path: ['floors', fi, k, i, 'openings', j], list: ['floors', fi, k, i, 'openings'], parent: wk }));
        });
      } else meta[k] = v;
    }
    out.set(`${fid}/floor`, { value: meta, path: ['floors', fi] });
  });
  return out;
}

export interface Change { key: string; op: 'add' | 'change' | 'remove' }
export interface Conflict { key: string; base: unknown; alternative: unknown; current: unknown }
export interface MergeResult { mode: 'direct' | 'rebased' | 'partial' | 'conflict'; changes: Change[]; conflicts: Conflict[]; text?: string; skipped?: Change[] }

/** Which elements `to` changes against `from`. */
export function diffElements(from: any, to: any): Change[] {
  const a = elements(from), b = elements(to), out: Change[] = [];
  for (const [k, e] of b) { const o = a.get(k); if (!o) out.push({ key: k, op: 'add' }); else if (!same(o.value, e.value)) out.push({ key: k, op: 'change' }); }
  for (const k of a.keys()) if (!b.has(k)) out.push({ key: k, op: 'remove' });
  return out;
}

/** The changes an `--only` list names (by element id, room key, or full element key), plus what they depend on: an
 *  opening's new wall, a new floor for what stands on it. The rest is `skipped`. */
export function selectChanges(changes: Change[], only: string[]): { chosen: Change[]; skipped: Change[] } {
  const byKey = new Map(changes.map((c) => [c.key, c]));
  const want = new Set<string>();
  for (const id of only) {
    const hits = changes.filter((c) => c.key === id || c.key.split('/').pop() === id);
    if (!hits.length) throw new AltError(`--only ${id}: the alternative changes no element with that id (see apply-preview for the changed elements)`, 'invalid_input');
    for (const h of hits) want.add(h.key);
  }
  for (const k of [...want]) {
    const wall = k.includes('/o/') ? k.slice(0, k.indexOf('/o/')) : null;
    if (wall && byKey.get(wall)?.op === 'add') want.add(wall);
    const floor = k.startsWith('top/') ? null : k.split('/')[0] + '/floor';
    if (floor && byKey.get(floor)?.op === 'add') want.add(floor);
  }
  return { chosen: changes.filter((c) => want.has(c.key)), skipped: changes.filter((c) => !want.has(c.key)) };
}

/** Take the changes base -> alt onto `currentText`. `baseText`, `altText` and `currentText` are house files. */
export function mergeAlt(baseText: string, altText: string, currentText: string, opts: { only?: string[] } = {}): MergeResult {
  const B = parse(baseText), A = parse(altText), C = parse(currentText);
  const changes = diffElements(B, A);
  let chosen = changes, skipped: Change[] | undefined;
  if (opts.only?.length) { const sel = selectChanges(changes, opts.only); chosen = sel.chosen; skipped = sel.skipped; }
  else if (currentText === baseText) return { mode: 'direct', changes, conflicts: [], text: altText };
  const eb = elements(B), ea = elements(A), ec = elements(C), conflicts: Conflict[] = [];
  const todo: Change[] = [];
  for (const ch of chosen) {
    const b = eb.get(ch.key)?.value, a = ea.get(ch.key)?.value, c = ec.get(ch.key)?.value;
    if (same(b, c)) todo.push(ch);                  // current did not touch it
    else if (same(a, c)) continue;                  // both made the same change
    else conflicts.push({ key: ch.key, base: b ?? null, alternative: a ?? null, current: c ?? null });
  }
  if (conflicts.length) return { mode: 'conflict', changes, conflicts };
  const doc = HouseDocument.parse(currentText), fresh = () => elements(parse(doc.toString()));
  const added = new Set<string>();
  const order = (c: Change) => (c.op === 'remove' ? 0 : c.op === 'change' ? 1 : c.key.endsWith('/floor') || c.key.startsWith('top/') ? 2 : 3);
  const idx = (k: string) => { const m = /#(\d+)$/.exec(k); return m ? +m[1] : -1; };
  // removals last index first, so positions of the earlier ones hold
  todo.sort((x, y) => order(x) - order(y) || (x.op === 'remove' ? idx(y.key) - idx(x.key) : 0));
  for (const ch of todo) {
    const now = fresh(), tgt = now.get(ch.key), want = ea.get(ch.key);
    if (ch.op === 'remove') { if (tgt) doc.remove(tgt.path); continue; }
    if (!want) continue;
    if (ch.op === 'change') {
      if (!tgt) continue;
      const cur = tgt.value, wv = want.value;
      if (!isObj(wv)) { doc.set(tgt.path, wv); continue; }
      for (const [k, v] of Object.entries(wv)) if (!same(cur?.[k], v)) doc.set([...tgt.path, k], v);
      for (const k of Object.keys(cur ?? {})) if (!(k in wv)) doc.remove([...tgt.path, k]);
      continue;
    }
    // add
    if (added.has(ch.key) || (want.parent && added.has(want.parent))) continue;      // came with its new wall
    const listFor = (key: string, e: Element): (string | number)[] | null => {
      if (e.parent) { const w = now.get(e.parent); return w ? [...w.path, 'openings'] : null; }
      if (key.startsWith('top/')) return null;
      if (key.startsWith(`${SITE}/`) || key.startsWith(`${BUILDINGS}/`)) return e.list!;
      const fid = key.split('/')[0], floor = [...now.entries()].find(([k]) => k === `${fid}/floor`);
      return floor ? [...floor[1].path, e.list![2] as string] : null;
    };
    if (ch.key.startsWith('top/')) { doc.set(want.path, want.value); continue; }
    if (ch.key.endsWith('/floor')) {
      const floors: Obj[] = parse(altText).floors ?? [], n = want.path[1] as number, fl = floors[n];
      // at its place among the floors both have: the list runs from the lowest up, and the views read it so
      const have: Obj[] = (doc.raw() as any).floors ?? [], at = (f: Obj) => have.findIndex((x) => x?.id !== undefined && x.id === f?.id);
      const under = floors.slice(0, n).map(at).filter((i) => i >= 0).pop(), over = floors.slice(n + 1).map(at).find((i) => i >= 0);
      doc.insert(['floors'], under !== undefined ? under + 1 : over ?? Infinity, fl);
      for (const k of ea.keys()) if (k.startsWith(ch.key.split('/')[0] + '/') && k !== ch.key) added.add(k);   // the whole floor came with it
      continue;
    }
    const list = listFor(ch.key, want);
    if (!list) continue;
    let value = want.value;
    if (ch.key.split('/')[1] === 'walls' && !want.parent) {
      const full = parse(altText).floors[want.path[1] as number].walls[want.path[3] as number];
      value = full; added.add(ch.key);
    }
    if (Array.isArray(doc.get(list))) doc.insert(list, Infinity, value); else doc.set(list, [value]);
  }
  return { mode: skipped ? 'partial' : 'rebased', changes, conflicts: [], text: doc.toString(), ...(skipped ? { skipped } : {}) };
}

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
