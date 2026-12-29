// Giving a building's floors and roofs ids of their own in a house (#601, #602): building.copy (the copy of a
// building in the same file) and building.import (a building from a template or another house file) both bring
// floors whose ids may already be used here. An id is renamed only where it clashes with one the house uses (in a
// copy every id clashes, since the original stays); with `prefix` every id gets it. References inside the floors
// and roofs ("cottage.walls[2]", "cottage/hall", an item's room, a roof's floor) follow.
import { slug, uids } from '../normalize.ts';
import { unbound } from './group.ts';
import { rawRoofs } from '../roof-level.ts';
import { floorIdProblem } from '../stable-ids.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** What a strip took out, for the result's `dropped`. */
export interface Stripped { entities: string[]; areas: string[]; marks: number; installs: number }
export const stripped = (): Stripped => ({ entities: [], areas: [], marks: 0, installs: 0 });

/** Drops what binds an entry to the house it came from: Home Assistant entities, areas and `ha` always; with
 *  `marks` also certainty marks, provenance and install histories (a copy is a new thing; an import keeps them). */
export function strip(value: any, dropped: Stripped, o: { marks?: boolean; entities?: boolean } = { marks: true, entities: true }): any {
  const walk = (v: any, room: boolean): void => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, room));
    if (!isObj(v)) return;
    if (o.marks) {
      if (v.confirmed !== undefined || v.guessed !== undefined) dropped.marks++;
      for (const k of ['confirmed', 'guessed', 'provenance']) delete v[k];
      if (v.installs !== undefined) { dropped.installs++; delete v.installs; }
    }
    if (o.entities) {
      delete v.ha;
      if (room && typeof v.area === 'string') { dropped.areas.push(v.area); delete v.area; }
    }
    for (const [k, x] of Object.entries(v)) walk(x, k === 'rooms');
  };
  const out = o.entities ? unbound(value, dropped.entities) : value;
  walk(out, false);
  return out;
}

/** Every id, room key and pair a raw house uses, derived uids included. */
export function takenIds(raw: any): Set<string> {
  const taken = new Set<string>(uids(raw).values());
  const gather = (v: any) => {
    if (Array.isArray(v)) return v.forEach(gather);
    if (!isObj(v)) return;
    for (const k of ['id', 'key', 'pair'] as const) if (typeof v[k] === 'string') taken.add(v[k]);
    Object.values(v).forEach(gather);
  };
  gather(raw);
  return taken;
}

/** A floor-id stem for a building's name: `Guest house` -> guest-house. */
export const stemOf = (name: string) => (slug(name).replace(/[^\w-]/g, '_') || 'building').replace(/^([^A-Za-z])/, 'b$1').slice(0, 36);

export interface RenameInput {
  /** the house the floors go into, as it is now */
  raw: any;
  /** the floors (raw entries, already cloned) and their ids as written */
  floors: any[];
  /** the roofs that rest on them (raw entries, cloned) */
  roofs: any[];
  /** the building's new name; floors get `building: to` */
  to: string;
  /** the building's old name, where it had one: names with it in take the new one */
  from?: string;
  /** every new id gets it */
  prefix?: string;
  /** the floor's new display name, from its old one (default: the old name with `from` swapped for `to`) */
  floorName?: (old: unknown, id: string, count: number) => unknown;
  /** the floor a roof without `floor:` rests on (the source's main house top floor), as written */
  roofFloor?: string;
  /** old id -> the new id it had before (building.refresh, #641): used again when it is free */
  pin?: Record<string, string>;
}

export interface Renamed {
  floors: any[];
  roofs: any[];
  /** old id or key -> new, only those that changed */
  ids: Map<string, string>;
  /** old floor id -> new */
  floorId: Map<string, string>;
  /** every old id, key and floor id -> its new one, kept ones too (a linked building's `source.ids`, #641) */
  all: Map<string, string>;
  /** a reference written as an id or a place ("cottage.walls[2]", "cottage/hall"), renamed */
  ref: (v: unknown) => unknown;
}

/** Renames ids, keys, floor ids, door and roof names where they clash with the house's (or every one, with a prefix),
 *  and the references between them. Changes the entries in place and returns them. */
export function renameBuilding(o: RenameInput): Renamed {
  const { raw, to: name, from, prefix = '', pin = {} } = o;
  const pinned = (id: string): string | undefined => (Object.hasOwn(pin, id) && typeof pin[id] === 'string' ? pin[id] : undefined);
  const all = new Map<string, string>();
  const taken = takenIds(raw);
  const fresh = (base: string, sep = '_') => {
    const b = base.replace(/[ _]\d+$/, '') || base;
    let out = `${b}${sep}2`;
    for (let n = 3; taken.has(out); n++) out = `${b}${sep}${n}`;
    taken.add(out);
    return out;
  };
  const ids = new Map<string, string>();
  const seen = new Set<string>();                  // ids already given their new name (kept ones too)
  const newId = (id: string) => {
    if (ids.has(id)) return ids.get(id)!;
    if (seen.has(id)) return id;
    seen.add(id);
    const was = pinned(id);
    const want = was !== undefined && !taken.has(was) ? was : prefix ? prefix + id : id;
    const out = taken.has(want) ? fresh(want) : want;
    taken.add(out);
    if (out !== id) ids.set(id, out);
    all.set(id, out);
    return out;
  };
  const renew = (e: any, key = 'id') => {
    if (!isObj(e) || typeof e[key] !== 'string' || !e[key]) return;
    e[key] = newId(e[key]);
  };
  const stem = stemOf(name);
  const oldStem = from ? slug(from).replace(/[^\w-]/g, '_') : '';
  const oldIds = o.floors.map((f) => String(f.id));
  const floorIds = new Set(list(raw.floors).map((x) => String(x?.id)));
  const floorId = new Map<string, string>();
  for (const id of oldIds) {
    const was = pinned(id);
    if (was !== undefined && !floorIds.has(was)) { floorIds.add(was); floorId.set(id, was); all.set(id, was); continue; }
    let want = prefix ? prefix + id : id;
    if (floorIdProblem(want)) want = `${stem}_${want.replace(/^@+/, '')}`;   // #903: an id no new floor may have
    else if (floorIds.has(want)) want = oldStem && id.startsWith(oldStem) ? stem + id.slice(oldStem.length) : oldIds.length === 1 ? stem : `${stem}_${id}`;
    let out = want;
    for (let n = 2; floorIds.has(out); n++) out = `${want}_${n}`;
    floorIds.add(out); floorId.set(id, out); all.set(id, out);
  }
  const ref = (v: unknown) => {
    if (typeof v !== 'string') return v;
    const m = /^([^./]+)([./])(.*)$/.exec(v);
    if (m && floorId.has(m[1]!)) return `${floorId.get(m[1]!)}${m[2]}${m[2] === '/' ? ids.get(m[3]!) ?? m[3] : m[3]}`;
    return ids.get(v) ?? v;
  };
  const renamed = (t: unknown) => (typeof t === 'string' && from ? t.split(from).join(name) : t);

  const doorNames = new Set<string>();
  for (const fl of list(raw.floors)) for (const w of list(fl?.walls)) for (const op of list(w?.openings)) for (const h of [op, op?.door]) if (typeof h?.name === 'string') doorNames.add(h.name);
  o.floors.forEach((e, i) => {
    const oldId = oldIds[i]!;
    for (const w of list(e.walls)) {
      renew(w);
      for (const op of list(w?.openings)) {
        renew(op);
        for (const h of [op, op?.door]) if (isObj(h) && typeof h.name === 'string') {
          if (from && h.name.includes(from) && !doorNames.has(renamed(h.name) as string)) h.name = renamed(h.name);
          else if (doorNames.has(h.name)) { let n = 2; while (doorNames.has(`${h.name} ${n}`)) n++; h.name = `${h.name} ${n}`; }
          doorNames.add(h.name);
        }
      }
      for (const p of list(w?.electrical)) renew(p);
    }
    for (const r of list(e.rooms)) {
      renew(r, 'key'); renew(r, 'id');
      if (r.name !== undefined) r.name = renamed(r.name);
    }
    for (const k of ['furniture', 'devices', 'lamps', 'voids', 'stairs', 'hidden', 'chimneys'] as const) for (const it of list(e[k])) { renew(it); renew(it, 'pair'); }
    for (const d of list(e.dimensions?.linked)) renew(d);
    for (const k of ['furniture', 'devices', 'motion'] as const) for (const it of list(e[k])) if (it?.room !== undefined) it.room = ref(it.room);
    for (const c of list(e.chimneys)) { if (c?.to != null) c.to = floorId.get(String(c.to)) ?? c.to; for (const x of list(c?.openings)) if (x?.floor != null) x.floor = floorId.get(String(x.floor)) ?? x.floor; }
    for (const h of list(e.hidden)) if (h?.in_wall) h.in_wall.wall = ref(h.in_wall.wall);
    for (const d of list(e.dimensions?.linked)) for (const end of [d.a, d.b]) for (const k of ['wall', 'opening', 'room']) if (end?.[k] !== undefined) end[k] = ref(end[k]);
    const key = (k: string) => k.replace(/^(open:|room:)(.+?)(:[wd])?$/, (_, a, id, b) => `${a}${ids.get(id) ?? id}${b ?? ''}`);
    if (Array.isArray(e.dimensions?.hide)) e.dimensions.hide = e.dimensions.hide.map(key);
    if (isObj(e.dimensions?.adjust)) e.dimensions.adjust = Object.fromEntries(Object.entries(e.dimensions.adjust).map(([k, v]) => [key(k), v]));
    const oldName = e.name;
    e.id = floorId.get(oldId);
    const nm = o.floorName ? o.floorName(oldName, oldId, oldIds.length) : renamed(oldName);
    if (nm !== undefined) e.name = nm; else delete e.name;
    e.building = name;
  });

  const roofNames = new Set(rawRoofs(raw).map((r) => String(r?.name ?? '')));
  const roofName = new Map<string, string>();
  for (const r of o.roofs) {
    const n = r.name;
    if (typeof n !== 'string' || !n) continue;
    let out = (prefix ? prefix + n : renamed(n)) as string;
    if (!from && !prefix && roofNames.has(out)) out = `${name} ${n.toLowerCase()}`;
    const base = out;
    for (let k = 2; roofNames.has(out); k++) out = `${from ? n : base} ${k}`;
    roofNames.add(out); roofName.set(n, out);
  }
  for (const e of o.roofs) {
    if (e.floor === undefined || e.floor === null) { if (o.roofFloor !== undefined) e.floor = floorId.get(o.roofFloor) ?? o.roofFloor; }
    else e.floor = ref(e.floor) === e.floor ? floorId.get(String(e.floor)) ?? e.floor : ref(e.floor);
    if (e.wall !== undefined) e.wall = ref(e.wall);
    if (e.name !== undefined) e.name = roofName.get(e.name) ?? e.name;
    for (const k of ['joins', 'continues']) if (e[k] !== undefined) { const j = roofName.get(String(e[k])); if (j) e[k] = j; }
  }
  return { floors: o.floors, roofs: o.roofs, ids, floorId, ref, all };
}
