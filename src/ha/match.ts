import { isOwnEntity } from '../core/own-entities.ts';
import { boundEntity } from '../core/installs.ts';

// Home Assistant entity matching for the editor's entity picker: what fits a field, fuzzy search, ranking,
// which entities the house already uses, and which field a house-file path is. Pure: no DOM, no network.

/** One entity as the dev server serves it (GET /api/ha/entities), trimmed from HA's states and registries. */
export interface HaEntity {
  entity_id: string;
  name: string;
  domain: string;
  device_class: string | null;
  area_id: string | null;
  area: string | null;
  device: string | null;
  state: string;
  unit?: string | null;
  /** one of Home Studio's own sensors (own-entities.ts): never offered */
  own?: boolean;
}
export interface HaArea { area_id: string; name: string }
export interface HaSnapshot { entities: HaEntity[]; areas: HaArea[]; fetchedAt: string }

/** What a field takes. 'area' picks an HA area id, the rest entity ids. */
export type HaKind =
  | 'light' | 'contact' | 'temperature' | 'humidity' | 'motion' | 'moisture' | 'power' | 'media' | 'running'
  | 'co2' | 'pm25' | 'voc' | 'climate' | 'water' | 'sensor' | 'battery' | 'distance' | 'where' | 'person' | 'lift' | 'cover' | 'binary' | 'presence' | 'lock' | 'mower' | 'area' | 'any';

/** 0: fits the field; 1: could fit (shown after); null: does not fit. Home Studio's own sensors fit nothing. */
export function fit(kind: HaKind, e: Pick<HaEntity, 'domain' | 'device_class' | 'own'>): 0 | 1 | null {
  if (isOwnEntity(e)) return null;
  const d = e.domain, c = e.device_class ?? '';
  const bin = (classes: string[]) => d === 'binary_sensor' ? (classes.includes(c) ? 0 : 1) : null;
  const sens = (cls: string) => d === 'sensor' ? (c === cls ? 0 : 1) : null;
  switch (kind) {
    case 'light': return d === 'light' ? 0 : d === 'switch' ? 1 : null;
    case 'contact': return bin(['door', 'window', 'opening', 'garage_door']);
    case 'motion': return bin(['motion', 'occupancy', 'presence']);
    case 'moisture': return bin(['moisture']);
    case 'temperature': return sens('temperature');
    case 'humidity': return sens('humidity');
    case 'co2': return sens('carbon_dioxide');
    case 'pm25': return sens('pm25');
    case 'voc': return d === 'sensor' ? (c === 'volatile_organic_compounds' || c === 'volatile_organic_compounds_parts' ? 0 : 1) : null;
    case 'power': return sens('power');
    case 'battery': return sens('battery');
    case 'distance': return sens('distance');              // where a radar's target is (#967)
    case 'where': return d === 'sensor' ? (c ? 1 : 0) : d === 'device_tracker' || d === 'input_select' || d === 'input_text' || d === 'select' ? 1 : null;   // the room somebody is in
    case 'person': return d === 'person' ? 0 : d === 'device_tracker' ? 1 : null;
    case 'media': return d === 'media_player' ? 0 : null;
    case 'running': return d === 'binary_sensor' || d === 'switch' ? 0 : d === 'input_boolean' ? 1 : null;
    case 'climate': return d === 'climate' ? 0 : d === 'water_heater' ? 1 : null;
    case 'water': return d === 'switch' || d === 'valve' ? 0 : null;
    case 'sensor': return d === 'sensor' ? 0 : d === 'binary_sensor' ? 1 : null;
    case 'lift': return d === 'binary_sensor' ? (c === 'garage_door' || c === 'door' || c === 'opening' ? 0 : 1) : d === 'cover' ? 0 : null;
    case 'binary': return d === 'binary_sensor' ? 0 : d === 'switch' || d === 'input_boolean' ? 1 : null;
    case 'presence': return d === 'device_tracker' || d === 'person' ? 0 : d === 'binary_sensor' && c === 'presence' ? 1 : null;
    case 'lock': return d === 'lock' ? 0 : null;
    case 'cover': return d === 'cover' ? (c === 'garage' || c === 'gate' || c === 'door' ? 1 : 0) : null;
    case 'mower': return d === 'lawn_mower' || d === 'sensor' ? 0 : d === 'vacuum' ? 1 : null;
    case 'area': return null;
    case 'any': return 0;
  }
}

/** The picker kind for a device's `kind` (docs/format.md, Devices). */
export function kindForDevice(kind: unknown): HaKind {
  switch (kind) {
    case 'screen': case 'speaker': case 'turntable': return 'media';
    case 'running': return 'running';
    case 'heat': return 'climate';
    case 'water': return 'water';
    case 'charger': case 'inverter': return 'sensor';
    case 'battery': return 'battery';
    case 'car': return 'battery';
    case 'lift': return 'lift';
    case 'heatpump': return 'binary';
    case 'mower': case 'vacuum': return 'mower';
    default: return 'any';
  }
}

// ---- fuzzy matching ------------------------------------------------------------------------------

const BOUNDARY = /[\s._\-/:]/;

/** A subsequence match of `q` in `text`, scored: higher is better, null when not all letters occur in order.
 *  Rewards a whole substring, consecutive letters and letters at word starts; punishes gaps. */
export function fuzzyScore(q: string, text: string): number | null {
  q = q.toLowerCase().replace(/\s+/g, ' ').trim();
  const t = text.toLowerCase();
  if (!q) return 0;
  const sub = t.indexOf(q);
  if (sub >= 0) return 100 + q.length * 4 - sub * 0.5 + (sub === 0 || BOUNDARY.test(t[sub - 1]) ? 30 : 0) - (t.length - q.length) * 0.05;
  // every word of the query as its own substring, in any order
  const words = q.split(' ');
  if (words.length > 1 && words.every((w) => t.includes(w))) return 60 + q.length * 2;
  let score = 0, ti = 0, run = 0;
  for (const ch of q.replace(/ /g, '')) {
    const at = t.indexOf(ch, ti);
    if (at < 0) return null;
    const gap = at - ti;
    run = gap === 0 && ti > 0 ? run + 1 : 0;
    score += 2 + run * 3 + (at === 0 || BOUNDARY.test(t[at - 1]) ? 6 : 0) - Math.min(gap, 8) * 0.5;
    ti = at + 1;
  }
  return score;
}

export interface Ranked { entity: HaEntity; score: number; tier: 0 | 1; sameArea: boolean }

/** The entities that fit `kind`, best first: by fuzzy match on entity_id, friendly name, area and device;
 *  fitting entities before possible ones; the room's own area boosted. An empty query lists them all. */
export function rankEntities(entities: HaEntity[], query: string, opts: { kind: HaKind; area?: string | null; limit?: number } = { kind: 'any' }): Ranked[] {
  const out: Ranked[] = [];
  const q = query.trim();
  for (const e of entities) {
    const tier = fit(opts.kind, e);
    if (tier === null) continue;
    let score = 0;
    if (q) {
      const s = [fuzzyScore(q, e.entity_id), fuzzyScore(q, e.entity_id.slice(e.domain.length + 1)), fuzzyScore(q, e.name),
        e.area ? fuzzyScore(q, e.area) : null, e.device ? fuzzyScore(q, e.device) : null]
        .map((v, i) => v === null ? null : v * (i >= 3 ? 0.8 : 1)).filter((v): v is number => v !== null);
      if (!s.length) continue;
      score = Math.max(...s);
    }
    const sameArea = !!opts.area && e.area_id === opts.area;
    if (sameArea) score += 25;
    score -= tier * 40;
    out.push({ entity: e, score, tier, sameArea });
  }
  out.sort((a, b) => b.score - a.score || a.tier - b.tier || a.entity.name.localeCompare(b.entity.name) || a.entity.entity_id.localeCompare(b.entity.entity_id));
  return opts.limit ? out.slice(0, opts.limit) : out;
}

/** Areas by fuzzy match on id and name. */
export function rankAreas(areas: HaArea[], query: string): HaArea[] {
  const q = query.trim();
  if (!q) return [...areas].sort((a, b) => a.name.localeCompare(b.name));
  return areas.map((a) => ({ a, s: Math.max(fuzzyScore(q, a.area_id) ?? -1e9, fuzzyScore(q, a.name) ?? -1e9) }))
    .filter((x) => x.s > -1e9).sort((x, y) => y.s - x.s).map((x) => x.a);
}

// ---- entity ids and the house's own references ---------------------------------------------------

export const ENTITY_ID = /^[a-z0-9_]+\.[a-z0-9_]+$/;

/** HA's entity domains, so that a model file name (sofa.glb) is not taken for an entity. */
export const DOMAINS = new Set(['alarm_control_panel', 'automation', 'binary_sensor', 'button', 'calendar', 'camera', 'climate',
  'counter', 'cover', 'device_tracker', 'event', 'fan', 'humidifier', 'image', 'input_boolean', 'input_number', 'input_select',
  'input_text', 'lawn_mower', 'light', 'lock', 'media_player', 'number', 'person', 'remote', 'scene', 'script', 'select', 'sensor',
  'siren', 'sun', 'switch', 'text', 'timer', 'update', 'vacuum', 'valve', 'water_heater', 'weather', 'zone']);

export const isEntityId = (s: unknown): s is string => typeof s === 'string' && ENTITY_ID.test(s) && DOMAINS.has(s.slice(0, s.indexOf('.')));

/** A problem with a typed entity id, or null when it looks right. */
export function entityIdProblem(s: string, kind: HaKind = 'any'): string | null {
  const v = s.trim();
  if (!v) return null;
  if (kind === 'area') return /^[a-z0-9_]+$/.test(v) ? null : 'an area id is lower case letters, digits and _';
  if (!ENTITY_ID.test(v)) return 'an entity id looks like light.kitchen: domain, a dot, then lower case letters, digits and _';
  const d = v.slice(0, v.indexOf('.'));
  if (!DOMAINS.has(d)) return `unknown domain '${d}'`;
  if (fit(kind, { domain: d, device_class: null }) === null) return `a ${kind} field does not take ${d}.*`;
  return null;
}

export type Path = (string | number)[];

/** Every entity id the house refers to, with where (path). Map keys count too (`alert: {entity: text}`).
 *  An element with an installation history (#319) binds only its current confirmed install, at its `entity` path:
 *  past devices and a replacement waiting for confirmation are no bindings (not followed live, not controllable). */
export function usedEntities(raw: unknown): Map<string, Path[]> {
  const out = new Map<string, Path[]>();
  const add = (id: string, p: Path) => { const l = out.get(id); if (l) l.push(p); else out.set(id, [p]); };
  const walk = (v: unknown, p: Path) => {
    if (isEntityId(v)) add(v, p);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...p, i]));
    else if (v && typeof v === 'object') {
      const hist = Array.isArray((v as any).installs) && (v as any).installs.length;
      for (const [k, x] of Object.entries(v)) {
        if (k === 'installs' || (hist && k === 'entity')) continue;
        if (isEntityId(k)) add(k, [...p, k]);
        walk(x, [...p, k]);
      }
      if (hist) { const e = boundEntity(v); if (isEntityId(e)) add(e, [...p, 'entity']); }
    }
  };
  walk(raw, []);
  return out;
}

/** The HA areas the house's rooms use, with the room. */
export function usedAreas(raw: any): Map<string, Path[]> {
  const out = new Map<string, Path[]>();
  (raw?.floors ?? []).forEach((f: any, i: number) => (f?.rooms ?? []).forEach((r: any, j: number) => {
    if (typeof r?.area === 'string' && r.area) {
      const p = ['floors', i, 'rooms', j, 'area'];
      out.set(r.area, [...(out.get(r.area) ?? []), p]);
    }
  }));
  return out;
}

const samePath = (a: Path, b: Path) => a.length === b.length && a.every((x, i) => String(x) === String(b[i]));

/** Where else the house uses `id` (an entity, or an area for kind 'area'), leaving out `self`. */
export function usedElsewhere(raw: unknown, id: string, self?: Path, kind: HaKind = 'any'): Path[] {
  const all = (kind === 'area' ? usedAreas(raw) : usedEntities(raw)).get(id) ?? [];
  return self ? all.filter((p) => !samePath(p, self)) : all;
}

/** A path as people read it: floors[1].lamps[0].entity → "ground.lamps[0].entity" when the floor has an id. */
export function pathLabel(raw: any, p: Path): string {
  let s = '', rest = p;
  if (p[0] === 'floors' && typeof p[1] === 'number' && raw?.floors?.[p[1]]?.id != null) { s = String(raw.floors[p[1]].id); rest = p.slice(2); }
  for (const k of rest) s += typeof k === 'number' ? `[${k}]` : (s ? '.' : '') + k;
  return s;
}

// ---- which field a path is ------------------------------------------------------------------------

type Pt = [number, number];
function inside(pt: Pt, room: any): boolean {
  for (const r of room?.rects ?? []) if (Array.isArray(r) && pt[0] >= Math.min(r[0], r[2]) && pt[0] <= Math.max(r[0], r[2]) && pt[1] >= Math.min(r[1], r[3]) && pt[1] <= Math.max(r[1], r[3])) return true;
  const ps: Pt[] = Array.isArray(room?.points) ? room.points : [];
  let inPoly = false;
  for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) {
    const [xi, yi] = ps[i], [xj, yj] = ps[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inPoly = !inPoly;
  }
  return inPoly;
}

/** The room of a floor that holds a point. */
export function roomAt(floor: any, pt: unknown): any | null {
  if (!Array.isArray(pt) || typeof pt[0] !== 'number' || typeof pt[1] !== 'number') return null;
  return (floor?.rooms ?? []).find((r: any) => inside([pt[0], pt[1]], r)) ?? null;
}

function get(raw: any, p: Path): any { let v = raw; for (const k of p) v = v?.[k]; return v; }

/** Where a thing stands: `at`, else its first point. */
function spot(item: any): unknown { return item?.at ?? (Array.isArray(item?.points) ? item.points[0] : undefined); }

/** The picker settings for a house-file path, or null when it is no Home Assistant field.
 *  `area` is the HA area of the room the thing is in (to boost), when the room has one. */
export function haFieldFor(raw: any, path: Path): { kind: HaKind; area: string | null } | null {
  const key = path.at(-1);
  if (typeof key !== 'string') return null;
  const parent = get(raw, path.slice(0, -1));
  const floor = path[0] === 'floors' && typeof path[1] === 'number' ? raw?.floors?.[path[1]] : null;
  const list = path[2];
  const areaOf = (room: any) => (typeof room?.area === 'string' && room.area ? room.area : null);
  const r = (kind: HaKind, area: string | null = null) => ({ kind, area });

  if (path[0] === 'grid' && key === 'sensor') return r('power');
  if (path[0] === 'car' && path.length === 2) {
    return ({ charger_mode: r('sensor'), presence: r('presence'), windows: r('binary'), doors: r('binary') } as Record<string, any>)[key] ?? null;
  }
  if (floor && list === 'rooms' && path.length === 5) {
    if (key === 'area') return r('area', areaOf(parent));
    if (key === 'temperature' || key === 'humidity' || key === 'co2' || key === 'pm25' || key === 'voc') return r(key, areaOf(parent));
    return null;
  }
  if (floor && list === 'walls' && path.at(-2) === 'covering' && key === 'entity') return r('cover');
  // a door or window contact (an opening has no point of its own to find its room by)
  if (floor && list === 'walls' && path.includes('openings') && key === 'entity') return r('contact');
  if (floor && list === 'walls' && path.includes('openings') && key === 'lock') return r('lock');
  if (path.includes('gates') && key === 'entity') return r('contact');
  // a radar's targets and zones, and who is followed to a room (#967)
  if (floor && list === 'motion' && (path.includes('targets') || path.includes('zones'))) return r(path.includes('zones') ? 'sensor' : 'distance', areaOf((floor.rooms ?? []).find((x: any) => x?.key === raw.floors[path[1] as number].motion?.[path[3] as number]?.room)));
  if (path[0] === 'people') return key === 'where' ? r('where') : key === 'entity' ? r('person') : null;
  if (floor && list === 'motion' && key === 'entity') return r('motion', areaOf((floor.rooms ?? []).find((x: any) => x?.key === parent?.room)));
  const area = floor ? areaOf(roomAt(floor, spot(parent))) : null;
  if (floor && list === 'leaks' && key === 'entity') return r('moisture', area);
  if (floor && list === 'power' && key === 'sensor') return r('power', area);
  if (floor && list === 'lamps' && key === 'entity') return r('light', area);
  // furniture, outdoor things, garden features and any other item
  if (path.includes('alert')) return r('binary', area);
  if (path.includes('tags')) return key === 'entity' ? r('any', area) : null;
  if (path.includes('detect')) return r('motion', area);     // what a camera sees (#969)
  switch (key) {
    case 'entity': return r(kindForDevice(parent?.kind), area);
    case 'sensor': case 'remaining': case 'status': case 'supply': case 'soc': case 'power': case 'progress': return r('sensor', area);
    case 'presence': return r('presence', area);
    case 'lock': return r('lock', area);
    case 'location': return r('any', area);
    case 'tap': case 'boost': case 'hot_water': return r('any', area);
  }
  return null;
}
