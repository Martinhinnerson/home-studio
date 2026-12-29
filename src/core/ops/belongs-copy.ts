// The garden things that belong to a building (#857), written into a house as another building's: a copy
// (building.copy), a building from another file (building.import, "Try a house here") and My houses (core/tryout.ts).
// They get ids of their own where the house has theirs, `building:` names the new one, and what they name (the floor
// they are held at, the deck a railing stands on, the stair it follows) follows. No Home Assistant bindings.
import type { HouseDocument } from '../document.ts';
import { slug, uids } from '../normalize.ts';
import { heightOverGarden, movedThing, type BelongList, type Belonging, type SiteMove } from '../belongs.ts';
import { strip, takenIds, type Stripped } from './building-rename.ts';
import type { House } from '../spec.ts';

type Obj = Record<string, any>;
/** One thing ready to be written. `was`: its uid where it came from; `deck`: of the deck a railing stands on there. */
export interface Carried { list: BelongList; value: Obj; was: string; deck?: string }

export interface CarryInput {
  /** the house the things come from, raw and as the normalizer reads it */
  raw: any; house: House; own: Belonging[];
  /** what `building:` says on them now */
  to: string;
  move: SiteMove;
  /** the building's floors: old id -> new */
  floorId: Map<string, string>;
  ref: (v: unknown) => unknown;
  dropped: Stripped;
  /** the house they go into, as it was; every new id gets `prefix` when given */
  into: any; prefix?: string;
  /** drop Home Assistant bindings (default) */
  keep?: boolean; marks?: boolean;
}

export function carried(o: CarryInput): Carried[] {
  const ids = uids(o.raw), taken = takenIds(o.into);
  const fresh = (base: string) => {
    let out = base;
    for (let n = 2; taken.has(out); n++) out = `${base}_${n}`;
    taken.add(out);
    return out;
  };
  return o.own.map(({ list, i, value }) => {
    const norm = list === 'features' ? o.house.site.features![i] : undefined;
    const e: Obj = strip(movedThing(value, list, o.move, norm), o.dropped, { marks: o.marks ?? false, entities: !o.keep });
    const was = ids.get(`site|${list}|${i}`) ?? '';
    e.building = o.to;
    if (e.level !== undefined) {
      const level = o.floorId.get(String(e.level));
      if (level !== undefined) e.level = level;
      else {                                       // the floor does not come: the height over the garden instead
        const z = heightOverGarden(e, o.house, list === 'outdoor' ? i : undefined);
        delete e.level;
        if (z !== null) e.z = z;
      }
    }
    if (e.stair !== undefined) e.stair = o.ref(e.stair);
    const own = typeof e.id === 'string' && e.id ? e.id : null;
    if (o.prefix) e.id = fresh(o.prefix + (own ?? (slug(String(e.name ?? e.type)).replace(/[^\w-]/g, '_') || 'thing')));
    else if (own) e.id = fresh(own);
    return { list, value: e, was, ...(norm?.type === 'railing' && norm.on ? { deck: norm.on } : {}) };
  });
}

/** Writes them into the house's site, and names each copied railing's copied deck. */
export function writeCarried(doc: HouseDocument, things: Carried[]): void {
  if (!things.length) return;
  if (!doc.raw().site) doc.set(['site'], {});
  const at = new Map<Carried, number>(), now = new Map<string, Carried>();
  for (const t of things) {
    if (!Array.isArray(doc.raw().site[t.list])) doc.set(['site', t.list], []);
    const n = doc.raw().site[t.list].length;
    doc.insert(['site', t.list], n, t.value);
    at.set(t, n);
    now.set(t.was, t);
  }
  const ids = uids(doc.raw());
  for (const t of things) {
    const deck = t.deck === undefined ? undefined : now.get(t.deck);
    if (deck) doc.set(['site', 'features', at.get(t)!, 'on'], ids.get(`site|features|${at.get(deck)!}`)!);
  }
}

/** building.copy's: everything that belongs to the original, moved and written as the copy's. */
export function copyBelonging(doc: HouseDocument, o: Omit<CarryInput, 'into' | 'keep' | 'marks' | 'prefix'>): void {
  writeCarried(doc, carried({ ...o, into: doc.raw(), marks: true }));
}
