// O7 (#322) · Saved dynamic collections: `collections:` in the house file. A collection is a saved spatial filter (O6,
// spatial-filter.ts) plus `members`, the snapshot of what it matched when the owner last confirmed it. Membership is
// computed now; it is never stored as a promise. An `authorized` collection is one an action may target (scenes,
// automations): its effective target is members ∩ current matches, so a new lamp that happens to match is listed as
// pending and does nothing until `confirm`. Pure: no files, no Home Assistant.
import type { House } from './spec.ts';
import { checkFilter, describe, FilterError, houseElements, parseQuery, runFilter, type Filter, type Match } from './spatial-filter.ts';

export interface Collection { id: string; name?: string; filter: Filter; text?: string; members?: string[]; authorized?: boolean }
export interface Change { id: string; why: string[] }
export interface Preview {
  id: string; means: string; authorized: boolean; confirmed: boolean;
  members: string[];            // saved
  current: Match[];             // matches now
  added: Change[];              // match now, not in members: pending when authorized
  removed: Change[];            // in members, no longer matching
  effective: string[];          // what an action would target
  notes: string[];
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One entry of `collections:`; throws FilterError naming the field. `at` is `collections[i]`. */
export function collectionOf(v: unknown, at: string): Collection {
  if (!isObj(v)) throw new FilterError(`${at} must be a mapping`);
  for (const k of Object.keys(v)) if (!['id', 'name', 'filter', 'text', 'members', 'authorized'].includes(k)) throw new FilterError(`${at}.${k.slice(0, 40)}: unknown. Keys: id, name, filter, text, members, authorized`);
  if (typeof v.id !== 'string' || !ID.test(v.id)) throw new FilterError(`${at}.id is a short id of letters, digits, _ - .`);
  if (v.name !== undefined && typeof v.name !== 'string') throw new FilterError(`${at}.name must be text`);
  if (v.text !== undefined && typeof v.text !== 'string') throw new FilterError(`${at}.text must be text`);
  if (v.filter === undefined) throw new FilterError(`${at}.filter is required (or save it from a phrase: collection save)`);
  if (v.members !== undefined && (!Array.isArray(v.members) || v.members.some((m: unknown) => typeof m !== 'string'))) throw new FilterError(`${at}.members must be a list of element ids`);
  if (v.authorized !== undefined && typeof v.authorized !== 'boolean') throw new FilterError(`${at}.authorized must be true or false`);
  return { id: v.id, ...(v.name !== undefined ? { name: v.name } : {}), filter: checkFilter(v.filter, `${at}.filter`), ...(v.text !== undefined ? { text: v.text } : {}),
    ...(v.members !== undefined ? { members: [...v.members] } : {}), ...(v.authorized !== undefined ? { authorized: v.authorized } : {}) };
}

/** All collections of a raw house file; a duplicate id is an error. */
export function collectionsOf(raw: any): Collection[] {
  const l = raw?.collections;
  if (l === undefined || l === null) return [];
  if (!Array.isArray(l)) throw new FilterError('collections must be a list');
  const out = l.map((v, i) => collectionOf(v, `collections[${i}]`));
  const seen = new Set<string>();
  for (const c of out) { if (seen.has(c.id)) throw new FilterError(`collections: id '${c.id}' twice`); seen.add(c.id); }
  return out;
}

export function findCollection(raw: any, id: string): Collection {
  const list = collectionsOf(raw), c = list.find((x) => x.id === id);
  if (!c) throw new FilterError(`no collection '${id.slice(0, 60)}' (collections: ${list.map((x) => x.id).join(', ') || 'none'})`, 4);
  return c;
}

/** Reads the phrase into a filter for saving; anything unsettled is an error (rephrase, or save a filter). */
export function filterFromText(text: string, house: House, raw: any): Filter {
  const p = parseQuery(text, house, raw);
  if (p.questions.length || p.unknown.length)
    throw new FilterError(`cannot save "${text.slice(0, 80)}": ${[...p.questions.map((q) => `${q.term}: ${q.message}`), ...(p.unknown.length ? ['unknown: ' + p.unknown.join(', ')] : [])].join('; ')}`, 2, p.questions.flatMap((q) => q.options));
  return p.filter;
}

/** Membership now against the saved members, with why each change. */
export function previewCollection(c: Collection, house: House, raw: any, states?: Map<string, string>): Preview {
  const els = houseElements(house, raw), r = runFilter(c.filter, house, raw, states, els);
  const now = new Map(r.rows.map((m) => [m.id, m] as const)), saved = c.members ?? [], savedSet = new Set(saved);
  const added = r.rows.filter((m) => !savedSet.has(m.id)).map((m) => ({ id: m.id, why: [`new match: ${m.why.join(', ')}`] }));
  const byId = new Map(els.map((e) => [e.id, e] as const));
  const removed = saved.filter((id) => !now.has(id)).map((id) => {
    const e = byId.get(id);
    return { id, why: [e ? `still in the house (${e.kind}${e.room ? ' in ' + e.room : ' on ' + e.floor}) but no longer matches: ${describe(c.filter)}` : 'no longer in the house'] };
  });
  const authorized = c.authorized === true;
  const effective = authorized ? saved.filter((id) => now.has(id)) : r.rows.map((m) => m.id);
  const notes = [...r.notes];
  if (authorized && added.length) notes.push(`${added.length} pending, confirm to include: ${added.map((a) => a.id).join(', ')}`);
  if (authorized && c.members === undefined) notes.push('authorized but never confirmed: nothing is targeted until `collection confirm`');
  return { id: c.id, means: describe(c.filter), authorized, confirmed: c.members !== undefined, members: saved, current: r.rows, added, removed, effective, notes };
}

/** What an action targets: the one place a collection becomes a list of ids to act on. */
export const effectiveTargets = (c: Collection, house: House, raw: any, states?: Map<string, string>): string[] => previewCollection(c, house, raw, states).effective;
