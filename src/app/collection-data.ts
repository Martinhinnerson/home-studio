// Saved collections in the editor (#427), without DOM: who is in one, and the edits of `collections:` in the house
// file. The file format is the core's (core/collections.ts, the `collection` command); every function that changes
// the document is meant to run inside one `ed.edit`, so it is one undo step. Tested in test/collection-data.test.ts.
//
// Two kinds. A saved find keeps its filter and follows the house: effectiveTargets() says who is in it now. A fixed
// set (a saved selection) is exactly its listed members: `filter: {ids: [...]}`, with the same list in `members`.
import type { House } from '../core/spec.ts';
import { effectiveTargets, previewCollection, type Collection } from '../core/collections.ts';
import { houseElements, type Element, type Filter } from '../core/spatial-filter.ts';
import type { HouseDocument } from './document.ts';

export const isFixed = (c: Collection): boolean => Object.keys(c.filter).join() === 'ids';

export interface Membership {
  fixed: boolean;
  members: string[];    // in the collection now, and in the house
  gone: string[];       // saved, but no longer in the house
  left: string[];       // a saved find: saved, still in the house, no longer matching
  pending: string[];    // an authorized find: new matches waiting for `collection confirm`
}

export function membership(c: Collection, house: House, raw: any, states?: Map<string, string>, els = houseElements(house, raw)): Membership {
  const there = new Set(els.map((e) => e.id)), saved = isFixed(c) ? c.filter.ids! : c.members ?? [];
  const gone = saved.filter((id) => !there.has(id));
  if (isFixed(c)) return { fixed: true, members: saved.filter((id) => there.has(id)), gone, left: [], pending: [] };
  const p = previewCollection(c, house, raw, states);
  return { fixed: false, members: effectiveTargets(c, house, raw, states), gone, left: p.removed.map((r) => r.id).filter((id) => there.has(id)),
    pending: p.authorized ? p.added.map((a) => a.id) : [] };
}

/** The key a selection has for an element: refOf() of selection-set.ts. Undefined for a room's own sensor
 *  bindings, which are not things of their own on screen. */
export const elementRef = (doc: HouseDocument, e: Element): string | undefined =>
  doc.findItem(e.id) ? e.id : /\.rooms\[\d+\]\./.test(e.src ?? '') ? undefined : e.src;

/** An id for a new collection, from the name the person typed. */
export function newId(name: string, taken: string[]): string {
  const base = name.trim().toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_.-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '').slice(0, 50) || 'collection';
  let id = base;
  for (let k = 2; taken.includes(id); k++) id = `${base}-${k}`;
  return id;
}

const list = (doc: HouseDocument): any[] => (Array.isArray(doc.raw()?.collections) ? doc.raw().collections : []);
const indexOf = (doc: HouseDocument, id: string): number => {
  const i = list(doc).findIndex((c) => c?.id === id);
  if (i < 0) throw new Error(`no collection '${id}'`);
  return i;
};

export function addCollection(doc: HouseDocument, c: Collection): void {
  if (list(doc).length) doc.insert(['collections'], list(doc).length, c);
  else doc.set(['collections'], [c]);
}

/** A fixed set of these element ids. */
export function fixedCollection(id: string, name: string, members: string[]): Collection {
  return { id, name, filter: { ids: [...members] }, members: [...members] };
}

export function savedFind(id: string, name: string, filter: Filter, text: string, members: string[]): Collection {
  return { id, name, filter, text, members: [...members] };
}

export function renameCollection(doc: HouseDocument, id: string, name: string): void {
  doc.set(['collections', indexOf(doc, id), 'name'], name);
}

export function deleteCollection(doc: HouseDocument, id: string): void {
  const i = indexOf(doc, id);
  doc.remove(list(doc).length === 1 ? ['collections'] : ['collections', i]);
}

/** The members of a fixed set, replaced. */
export function setMembers(doc: HouseDocument, id: string, members: string[]): void {
  const i = indexOf(doc, id);
  doc.set(['collections', i, 'filter'], { ids: [...members] });
  doc.set(['collections', i, 'members'], [...members]);
}

/** A saved find's snapshot, replaced by what it matches now. */
export function confirmMembers(doc: HouseDocument, id: string, members: string[]): void {
  doc.set(['collections', indexOf(doc, id), 'members'], [...members]);
}
