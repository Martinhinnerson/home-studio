// Parts of the house (#843): named sets of things, e.g. "Extension", to try a change with. In the house file:
//
//   house_parts:
//     - {id: extension, name: Extension, members: [w-3k9x2a, r-8d0q1c, ground:sofa:sofa], built: false}
//
// A member is how the file already names a thing: an item's uid (furniture, devices, lamps, garden things), the durable
// id of a wall, opening or room (D5, stable-ids.ts), a room's "<floor>/<key>", the `id` of a stair, void, block, balcony
// or ramp, else its place ("ground.stairs[0]", "roof.roofs[1]"). A thing may be in several parts. Nothing joins a part by itself.
//
// `built: false` marks a planned part: the editor shows it, but everything made for the twin and for others leaves it out
// (build() and the files sent to Home Assistant call builtOnly). Hiding a part in the editor's view is no part of the
// file: that is editor state (object-states.ts). Pure: no DOM, no files.
import type { House, Wall } from './spec.ts';
import type { Path } from './document.ts';
import { uidKey, uids } from './normalize.ts';
import { stableIds } from './stable-ids.ts';

export const PARTS_KEY = 'house_parts';

export interface HousePart { id: string; name: string; members: string[]; built?: false }
/** A part as the normalized house holds it: its members' places ("ground.walls[2]") and uids, and what names nothing. */
export interface ResolvedPart extends HousePart { refs: string[]; missing: string[] }

export class PartError extends Error { constructor(message: string, readonly field?: string) { super(message); } }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const ID = /^[A-Za-z0-9][\w.-]{0,59}$/;
/** The lists of a floor a member can be in, and of the site. */
const FLOOR_LISTS = ['walls', 'rooms', 'stairs', 'voids', 'blocks', 'chimneys', 'balconies', 'furniture', 'devices', 'lamps', 'roofs'] as const;
const SITE_LISTS = ['outdoor', 'features', 'ramps', 'roofs'] as const;
/** Lists whose entries may carry an `id:` of their own besides walls and rooms. */
const OWN_ID_LISTS = ['stairs', 'voids', 'blocks', 'chimneys', 'balconies'] as const;
const ITEM_LISTS = new Set(['furniture', 'devices', 'lamps', 'outdoor', 'features']);

/** `house_parts:` of a raw house file. Throws PartError naming the entry. */
export function partsOf(raw: any): HousePart[] {
  const l = raw?.[PARTS_KEY];
  if (l === undefined || l === null) return [];
  if (!Array.isArray(l)) throw new PartError(`${PARTS_KEY} must be a list of {id, name, members, built}`);
  const seen = new Set<string>();
  return l.map((v: unknown, i: number) => {
    const at = `${PARTS_KEY}[${i}]`;
    if (!isObj(v)) throw new PartError(`${at} must be a mapping {id, name, members, built}`);
    for (const k of Object.keys(v)) if (!['id', 'name', 'members', 'built'].includes(k)) throw new PartError(`${at}.${k.slice(0, 40)}: unknown. Keys: id, name, members, built`);
    if (typeof v.id !== 'string' || !ID.test(v.id)) throw new PartError(`${at}.id is a short id of letters, digits, _ - .`);
    if (seen.has(v.id)) throw new PartError(`${PARTS_KEY}: id '${v.id}' twice`);
    seen.add(v.id);
    if (v.name !== undefined && typeof v.name !== 'string') throw new PartError(`${at}.name must be text`);
    if (v.members !== undefined && v.members !== null && (!Array.isArray(v.members) || v.members.some((m: unknown) => typeof m !== 'string' || !m))) throw new PartError(`${at}.members must be a list of ids or places`);
    if (v.built !== undefined && typeof v.built !== 'boolean') throw new PartError(`${at}.built is true or false`);
    return { id: v.id, name: typeof v.name === 'string' && v.name.trim() ? v.name : v.id, members: [...new Set<string>(v.members ?? [])], ...(v.built === false ? { built: false as const } : {}) };
  });
}

/** Where things are, by every name a member can have. Made once per house. */
export class MemberIndex {
  private byName = new Map<string, Path>();
  private twice = new Set<string>();
  constructor(readonly raw: any) {
    const add = (name: unknown, path: Path) => {
      if (typeof name !== 'string' || !name) return;
      if (this.byName.has(name)) this.twice.add(name); else this.byName.set(name, path);
    };
    const fi = new Map<string, number>();
    (raw?.floors ?? []).forEach((f: any, i: number) => { if (isObj(f)) fi.set(String(f.id), i); });
    for (const [key, uid] of uids(raw)) {
      const [sec, lst, i] = key.split('|');
      add(uid, sec === 'site' ? ['site', lst!, Number(i)] : ['floors', fi.get(sec!)!, lst!, Number(i)]);
    }
    for (const [id, hits] of stableIds(raw)) for (const h of hits) add(id, h.path);
    (raw?.floors ?? []).forEach((f: any, i: number) => {
      if (!isObj(f)) return;
      for (const l of OWN_ID_LISTS) (Array.isArray(f[l]) ? f[l] : []).forEach((e: any, j: number) => { if (isObj(e) && typeof e.id === 'string') add(e.id, ['floors', i, l, j]); });
    });
    // a room by its floor and key, "ground/kitchen", as the checks name it
    (raw?.floors ?? []).forEach((f: any, i: number) => {
      if (isObj(f)) (Array.isArray(f.rooms) ? f.rooms : []).forEach((r: any, j: number) => { if (isObj(r) && r.key !== undefined && r.key !== null) add(`${String(f.id)}/${String(r.key)}`, ['floors', i, 'rooms', j]); });
    });
    (Array.isArray(raw?.site?.ramps) ? raw.site.ramps : []).forEach((e: any, j: number) => { if (isObj(e) && typeof e.id === 'string') add(e.id, ['site', 'ramps', j]); });
    for (const n of this.twice) this.byName.delete(n);     // an id on two things names neither
  }

  /** Where the member is now; null when it names nothing (or two things). */
  path(member: string): Path | null {
    const own = this.byName.get(member);
    if (own) return own;
    const m = /^([^.\s[\]]+)\.(\w+)\[(\d+)\](?:\.openings\[(\d+)\])?$/.exec(member);
    if (!m) return null;
    const [, sec, list, i, j] = m;
    const head: Path = sec === 'site' ? ['site'] : (() => { const k = (this.raw?.floors ?? []).findIndex((f: any) => isObj(f) && String(f.id) === sec); return k < 0 ? [] : ['floors', k]; })();
    if (!head.length) return null;
    const path: Path = [...head, list!, Number(i), ...(j !== undefined ? ['openings', Number(j)] : [])];
    return at(this.raw, path) === undefined ? null : path;
  }
}

const at = (raw: any, path: Path): any => path.reduce<any>((o, k) => (o == null ? undefined : o[k]), raw);

/** The place of a path as the normalized house's `src` says it: "ground.walls[2]", "site.outdoor[0]". */
export function srcOfPath(raw: any, path: Path): string | null {
  if (path[0] === 'site' && path.length === 3) return `site.${path[1]}[${path[2]}]`;
  if (path[0] !== 'floors' || path.length < 4) return null;
  const f = raw?.floors?.[path[1] as number];
  if (!isObj(f)) return null;
  return `${String(f.id)}.${path[2]}[${path[3]}]${path[4] === 'openings' ? `.openings[${path[5]}]` : ''}`;
}

/** How a part names the thing at `path`: its uid, its own durable id, else its place. */
export function memberOf(raw: any, path: Path, ids = uids(raw)): string | null {
  const v = at(raw, path);
  if (v === undefined) return null;
  const list = String(path[0] === 'site' ? path[1] : path[2]);
  if (path.length === (path[0] === 'site' ? 3 : 4) && ITEM_LISTS.has(list)) {
    const sec = path[0] === 'site' ? 'site' : String(raw.floors[path[1] as number].id);
    const uid = ids.get(uidKey(sec, list, Number(path.at(-1))));
    if (uid) return uid;
  }
  if (isObj(v) && typeof v.id === 'string' && v.id && !ITEM_LISTS.has(list)) return v.id;
  if (list === 'rooms' && path.length === 4 && isObj(v) && v.key !== undefined && v.key !== null) return `${String(raw.floors[path[1] as number].id)}/${String(v.key)}`;
  return srcOfPath(raw, path);
}

/** Every part with its members' places and uids now. */
export function resolveParts(raw: any, parts = partsOf(raw)): ResolvedPart[] {
  if (!parts.length) return [];
  const index = new MemberIndex(raw), ids = uids(raw);
  return parts.map((p) => {
    const refs: string[] = [], missing: string[] = [];
    for (const m of p.members) {
      const path = index.path(m);
      if (!path) { missing.push(m); continue; }
      const src = srcOfPath(raw, path);
      if (src) refs.push(src);
      const own = memberOf(raw, path, ids);
      if (own && own !== src) refs.push(own);
    }
    return { ...p, refs, missing };
  });
}

/** The places and uids of what the planned parts (built: false) hold. */
export function plannedRefs(house: Pick<House, 'parts'>): Set<string> {
  return new Set((house.parts ?? []).filter((p) => p.built === false).flatMap((p) => p.refs));
}

/** The option of a drawing or a model file for others: `planned` draws the planned parts too, for drawings of a planned
 *  change (a building permit, #843). Off by default: what is made for others is the house as built. */
export interface PlannedOption { planned?: boolean }

/** The house a drawing or a model file for others is made of: as built, or with `planned` everything, every part
 *  counted as built, so that builtOnly further in leaves it as it is. Never for the twin, publish or the HA files. */
export function forOthers(house: House, planned?: boolean): House {
  if (!planned) return builtOnly(house);
  if (!house.parts?.some((p) => p.built === false)) return house;
  return { ...house, parts: house.parts.map(({ built: _b, ...p }) => p) };
}

/** The house as it is built: without what a planned part holds (a wall with its doors, windows and sockets). The
 *  places in it stay those of the file. Every output for the twin and for others is made of this (build.ts). */
export function builtOnly(house: House): House {
  const gone = plannedRefs(house);
  if (!gone.size) return house;
  const off = (x: { src?: string; uid?: string }) => (!!x.src && gone.has(x.src)) || (!!x.uid && gone.has(x.uid));
  const keep = <T extends { src?: string; uid?: string }>(l: T[]) => l.filter((x) => !off(x));
  const host = (src: string) => src.replace(/\.(openings|electrical)\[\d+\]$/, '');
  const site = house.site;
  const built = (house.parts ?? []).filter((p) => p.built !== false);
  return {
    ...house,
    ...(built.length ? { parts: built } : { parts: undefined }),   // done once: a second call has nothing to leave out
    floors: house.floors.map((f) => ({
      ...f,
      walls: keep(f.walls),
      doors: f.doors.filter((d) => !off(d) && !gone.has(host(d.src))),
      rooms: keep(f.rooms), stairs: keep(f.stairs), furniture: keep(f.furniture), devices: keep(f.devices), lamps: keep(f.lamps),
      ...(f.blocks ? { blocks: keep(f.blocks) } : {}), ...(f.chimneys ? { chimneys: keep(f.chimneys) } : {}), ...(f.balconies ? { balconies: keep(f.balconies) } : {}),
      ...(f.voids ? { voids: keep(f.voids) } : {}), ...(f.wells ? { wells: keep(f.wells) } : {}),
      ...(f.wells_below ? { wells_below: f.wells_below.filter((w) => !gone.has(host(w.spec.src))) } : {}),
      ...(f.electrical ? { electrical: f.electrical.filter((p) => !gone.has(p.wall) && !off(p)) } : {}),
    })),
    site: { ...site, roofs: keep(site.roofs), outdoor: keep(site.outdoor), ...(site.features ? { features: keep(site.features) } : {}), ...(site.ramps ? { ramps: keep(site.ramps) } : {}) },
  };
}

/** Members that name nothing in the house now, by part: for the check. */
export function missingMembers(house: Pick<House, 'parts'>): { part: string; name: string; member: string }[] {
  return (house.parts ?? []).flatMap((p) => p.missing.map((member) => ({ part: p.id, name: p.name, member })));
}

/** The paths of every member of a part that is there now. */
export function memberPaths(raw: any, part: HousePart, index = new MemberIndex(raw)): Path[] {
  return part.members.map((m) => index.path(m)).filter((p): p is Path => !!p);
}

export const PART_LISTS = { floor: FLOOR_LISTS, site: SITE_LISTS };

/** The editor's own build (#844): planned walls are drawn as pale ghosts of their own, since the walls of a floor are one
 *  mesh. The house without them (and their doors and sockets) and, by floor, the walls taken out; null when none is planned. */
export function plannedWalls(house: House): { house: House; walls: Map<string, Wall[]> } | null {
  const gone = plannedRefs(house);
  if (!gone.size || !house.floors.some((f) => f.walls.some((w) => gone.has(w.src)))) return null;
  const walls = new Map<string, Wall[]>();
  const host = (src: string) => src.replace(/\.(openings|electrical)\[\d+\]$/, '');
  return {
    walls,
    house: { ...house, floors: house.floors.map((f) => {
      const out = f.walls.filter((w) => gone.has(w.src));
      if (!out.length) return f;
      walls.set(f.id, out);
      return { ...f, walls: f.walls.filter((w) => !gone.has(w.src)), doors: f.doors.filter((d) => !gone.has(host(d.src))),
        ...(f.electrical ? { electrical: f.electrical.filter((p) => !gone.has(p.wall)) } : {}), ...(f.wells_below ? { wells_below: f.wells_below.filter((w) => !gone.has(host(w.spec.src))) } : {}) };
    }) },
  };
}

/** Is a thing of the 3D model or the plan (its extras or data-*: src, uid) in a planned part? Doors, windows and
 *  sockets go with their wall. */
export function isPlanned(x: { src?: unknown; uid?: unknown; planned?: unknown }, gone: ReadonlySet<string>): boolean {
  if (x.planned) return true;
  if (!gone.size) return false;
  const src = typeof x.src === 'string' ? x.src : '', uid = typeof x.uid === 'string' ? x.uid : '';
  return (!!uid && gone.has(uid)) || (!!src && (gone.has(src) || gone.has(src.replace(/\.(openings|electrical)\[\d+\]$/, ''))));
}
