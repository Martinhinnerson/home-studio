// Floor, house and site settings as validated ops (task #119): floor.set, house.set, site.set, and the
// seed (language, defaults) of house.init. Each takes a HouseDocument, changes it through the document
// (comments and order stay) and throws OpError with the field; `null` removes a key. Lengths may be
// metres or text like "90 cm".
import type { HouseDocument } from '../document.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { DEFAULTS } from '../normalize.ts';
import { limitProblem, RULE_LEVELS, ruleDef, RULES, type RuleLevel } from '../rules.ts';
import { CLIMATE_KEYS, climateProblem } from '../climate.ts';
import { bearing, geoProblem } from '../geo.ts';
import { parseLength } from '../units.ts';
import { buildupRaw, zonesRaw } from '../buildup.ts';
import { dimensionsRaw } from '../dims-settings.ts';
import { cornerBoardsRaw } from '../corner-boards.ts';
import { parseWithin, WITHIN_KEYS } from '../within.ts';
import { levelGapOf, watchCeilings } from './floor-height.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

function len(v: unknown, field: string, o: { signed?: boolean; min?: number; max?: number } = {}): number {
  let n: number;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new OpError(`${field} must be a length in metres`, field);
    n = v;
  } else if (typeof v === 'string') {
    const r = parseLength(v, { signed: true });
    if (!r.ok) throw new OpError(`${field}: ${r.message}`, field);
    n = r.metres;
  } else throw new OpError(`${field} must be a length: metres or text like "90 cm"`, field);
  if (!o.signed && n < 0) throw new OpError(`${field} cannot be negative`, field);
  if (o.min !== undefined && n < o.min) throw new OpError(`${field} must be at least ${o.min} m`, field);
  if (o.max !== undefined && n > o.max) throw new OpError(`${field} must be at most ${o.max} m`, field);
  return r3(n);
}

const material = (v: unknown, field: string, allowFalse: boolean): string | false => {
  if (v === false && allowFalse) return false;
  if (typeof v === 'string' && v.trim()) {
    const s = v.trim();
    if (s.startsWith('#') && !/^#[0-9a-fA-F]{6}$/.test(s)) throw new OpError(`${field}: a colour is #rrggbb`, field);
    return s;
  }
  throw new OpError(`${field} is a material id or #rrggbb${allowFalse ? ', or false for none' : ''}`, field);
};

function point(v: unknown, field: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) throw new OpError(`${field} must be [x, y] in metres`, field);
  return [len(v[0], field, { signed: true }), len(v[1], field, { signed: true })];
}

/** Put `value` at `path` (null removes the key) and report what the file now holds. */
function put(doc: HouseDocument, path: (string | number)[], value: unknown) {
  let cur: any = doc.raw();
  for (const k of path.slice(0, -1)) cur = cur?.[k];
  const key = path[path.length - 1];
  if (value === null) { if (cur && cur[key] !== undefined) doc.remove(path); return; }
  doc.set(path, value);
}

// ---- floors ---------------------------------------------------------------------------------------

/** The scalar keys a floor takes besides its lists: [key, kind]. */
export const FLOOR_FIELDS: Record<string, 'text' | 'z' | 'height' | 'len' | 'facade' | 'facade_from' | 'ceiling' | 'cut' | 'buildup' | 'zones' | 'dims' | 'corners'> = {
  name: 'text', z: 'z', height: 'height', facade: 'facade', facade_from: 'facade_from', corner_boards: 'corners', ceiling: 'ceiling', cut: 'cut',
  buildup: 'buildup', buildup_zones: 'zones', dimensions: 'dims',
  wall: 'len', outer_wall: 'len', sill: 'len', head: 'len', door_height: 'len', door_width: 'len', window_width: 'len',
};

const CEILING_KEYS = ['knee', 'slope', 'across', 'from', 'to', 'flat'];

function ceiling(v: unknown, height: number | undefined): number | Record<string, unknown> {
  if (typeof v === 'number' || typeof v === 'string') return len(v, 'ceiling', { min: 0.1 });
  if (!isObj(v)) throw new OpError('ceiling is a knee height or {knee, slope, across, from, to, flat}', 'ceiling');
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!CEILING_KEYS.includes(k)) throw new OpError(`ceiling.${k}: use ${CEILING_KEYS.join(', ')}`, 'ceiling');
    if (k === 'across') { if (x !== 'x' && x !== 'y') throw new OpError('ceiling.across is "x" or "y"', 'ceiling'); out[k] = x; }
    else if (k === 'flat') {
      if (!Array.isArray(x) || !x.every((r) => Array.isArray(r) && r.length === 4)) throw new OpError('ceiling.flat is a list of [x0, y0, x1, y1]', 'ceiling');
      out[k] = x.map((r: unknown[]) => r.map((n) => len(n, 'ceiling.flat', { signed: true })));
    } else if (k === 'slope') {
      if (typeof x !== 'number' || !(x > 0)) throw new OpError('ceiling.slope is metres of rise per metre, above 0', 'ceiling');
      out[k] = x;
    } else out[k] = len(x, `ceiling.${k}`, { signed: k !== 'knee' });
  }
  if (out.knee === undefined) throw new OpError('ceiling needs a knee height', 'ceiling');
  if (height !== undefined && (out.knee as number) > height) throw new OpError(`ceiling.knee ${out.knee} m is above the floor's height ${height} m`, 'ceiling');
  return out;
}

/** floor.set: change a floor's own settings. `null` removes a key (the house default applies again). */
export function setFloor(doc: HouseDocument, floorId: string, fields: Record<string, unknown>) {
  const raw = doc.raw();
  const fi = floorIndex(raw, floorId);
  const f = raw.floors[fi];
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) throw new OpError(`give a setting to change: ${Object.keys(FLOOR_FIELDS).join(', ')}`, 'floor');
  const heightNow = fields.height !== undefined && fields.height !== null ? len(fields.height, 'height')
    : typeof f.height === 'number' ? f.height : (typeof raw.defaults?.height === 'number' ? raw.defaults.height : DEFAULTS.height);
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const kind = FLOOR_FIELDS[k];
    if (!kind) throw new OpError(`floor.set has no setting '${k}'; use ${Object.keys(FLOOR_FIELDS).join(', ')}`, k);
    const v = fields[k];
    let next: unknown;
    if (v === null) {
      if (k === 'z') throw new OpError('a floor needs its z (level)', k);
      next = null;
    } else switch (kind) {
      case 'text': if (typeof v !== 'string' || !v.trim()) throw new OpError('name is text', k); next = v.trim(); break;
      case 'z': next = len(v, k, { signed: true }); break;
      case 'height': next = len(v, k, { min: 0.5, max: 20 }); break;
      case 'facade': next = material(v, k, true); break;
      case 'facade_from': next = len(v, k, { max: 20 }); break;
      case 'cut': next = len(v, k, { min: 0.1, max: 20 }); break;
      case 'ceiling': next = ceiling(v, heightNow); break;
      case 'buildup': next = buildupRaw(v, 'buildup', (m) => { throw new OpError(m, k); }); break;   // #37
      case 'corners': next = cornerBoardsRaw(v, (m) => { throw new OpError(m, k); }); break;   // #885
      case 'dims': next = dimensionsRaw(v, (m) => { throw new OpError(m, k); }); break;   // #229
      case 'zones': next = zonesRaw(v, String(f.id), (m) => { throw new OpError(m, k); }); break;
      default: next = len(v, k, { min: 0.01, max: 20 });
    }
    out[k] = next;
  }
  const follow = watchCeilings(doc);   // #775: walls written at the old ceiling follow
  for (const k of keys) put(doc, ['floors', fi, k], out[k]);
  const walls = follow(), id = String(doc.raw().floors[fi].id);
  const keep = keys.includes('height') ? walls?.floors.find((x) => x.floor === id)?.before?.gap : undefined;
  const level = keys.includes('height') || keys.includes('z') ? levelGapOf(doc, id, keep) : null;
  return { id, fields: out, ...(walls ? { walls } : {}), ...(level ? { level } : {}) };
}

// ---- house ----------------------------------------------------------------------------------------

const DEFAULT_LEN: Record<string, [number, number]> = {
  wall: [0.01, 2], outer_wall: [0.01, 2], sill: [0, 5], head: [0.5, 10], door_height: [0.5, 10], door_width: [0.3, 5], window_width: [0.2, 10], height: [0.5, 20], cut: [0.1, 20],
};
export const DEFAULT_KEYS = ['furniture', ...Object.keys(DEFAULT_LEN)];

function checkDefaults(v: unknown): Record<string, unknown> {
  if (!isObj(v)) throw new OpError('defaults is a mapping: ' + DEFAULT_KEYS.join(', '), 'defaults');
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'furniture') {
      if (x !== null && x !== 'library' && x !== 'simple') throw new OpError('defaults.furniture is "library" or "simple"', 'defaults');
      out[k] = x;
    } else if (DEFAULT_LEN[k]) {
      out[k] = x === null ? null : len(x, `defaults.${k}`, { min: DEFAULT_LEN[k][0], max: DEFAULT_LEN[k][1] });
    } else throw new OpError(`defaults.${k}: use ${DEFAULT_KEYS.join(', ')}`, 'defaults');
  }
  return out;
}

/** The warning when house.set changes the language (the panel shows it before applying). */
export const LANGUAGE_WARNING = 'the language changed: element ids made from names (windows, floors, doors) are renamed, so references by id may need updating';

export interface HouseSeed { language?: unknown; defaults?: unknown; corner_boards?: unknown }

/** Language, defaults and corner boards (#885) written by house.init and house.set. Returns what was written. */
export function seedHouse(doc: HouseDocument, s: HouseSeed) {
  const out: Record<string, unknown> = {};
  if (s.language !== undefined) {
    if (s.language !== null && s.language !== 'en' && s.language !== 'sv') throw new OpError('language is "en" or "sv"', 'language');
    put(doc, ['language'], s.language);
    out.language = s.language;
  }
  if (s.defaults !== undefined) {
    if (s.defaults === null) { put(doc, ['defaults'], null); out.defaults = null; }
    else {
      const d = checkDefaults(s.defaults);
      const cur = doc.raw().defaults;
      if (!isObj(cur)) { const clean = Object.fromEntries(Object.entries(d).filter(([, x]) => x !== null)); if (Object.keys(clean).length) doc.set(['defaults'], clean); }
      else for (const [k, x] of Object.entries(d)) put(doc, ['defaults', k], x);
      out.defaults = d;
    }
  }
  if (s.corner_boards !== undefined) {
    out.corner_boards = cornerBoardsRaw(s.corner_boards, (m) => { throw new OpError(m, 'corner_boards'); });
    put(doc, ['corner_boards'], out.corner_boards);
  }
  return out;
}

/** house.set: the name, the language (renames element ids: warns) and the defaults (merged key by key, null removes). */
export function setHouse(doc: HouseDocument, f: { name?: unknown } & HouseSeed) {
  const raw = doc.raw();
  const keys = ['name', 'language', 'defaults', 'corner_boards'].filter((k) => (f as any)[k] !== undefined);
  if (!keys.length) throw new OpError('give name, language, defaults or corner_boards', 'house');
  const out: Record<string, unknown> = {};
  const warnings: string[] = [];
  if (f.name !== undefined) {
    if (typeof f.name !== 'string' || !f.name.trim()) throw new OpError('name is text', 'name');
    doc.set(['house'], f.name.trim());
    out.name = f.name.trim();
  }
  const before = raw.language ?? 'en';
  const follow = watchCeilings(doc);   // #775
  Object.assign(out, seedHouse(doc, f));
  const walls = follow();
  const after = doc.raw().language ?? 'en';
  if (after !== before) warnings.push(LANGUAGE_WARNING);
  return { fields: out, ...(warnings.length ? { warnings } : {}), ...(walls ? { walls } : {}) };
}

/** Put one entry on the tour's ignore list (`inspect: {ignore: [...]}`), or take it off. */
export function setIgnore(doc: HouseDocument, key: unknown, on: unknown = true) {
  if (typeof key !== 'string' || !key.trim()) throw new OpError('key is a finding\'s key, ref, place or detector', 'key');
  if (typeof on !== 'boolean') throw new OpError('on is true or false', 'on');
  const inspect = (doc.raw() as { inspect?: { ignore?: unknown } }).inspect, was = Array.isArray(inspect?.ignore) ? inspect.ignore as unknown[] : [];
  const at = was.indexOf(key.trim());
  if (on && at < 0) { if (was.length) doc.insert(['inspect', 'ignore'], was.length, key.trim()); else doc.set(['inspect', 'ignore'], [key.trim()]); }
  else if (!on && at >= 0) { if (was.length > 1) doc.remove(['inspect', 'ignore', at]); else doc.remove(['inspect', 'ignore']); }
  dropEmptyInspect(doc);
  return { ignore: ((doc.raw() as any).inspect?.ignore ?? []) as string[] };
}

/** Back to nothing said about the inspection: the key goes too, so the file is as it was. */
function dropEmptyInspect(doc: HouseDocument): void {
  const v = (doc.raw() as { inspect?: unknown }).inspect;
  if (isObj(v) && !Object.keys(v).length) doc.remove(['inspect']);
}

/** Change a design rule for this house (`inspect: {rules: ...}`, #827): its level, the number it goes by, or null for the usual. */
export function setRule(doc: HouseDocument, c: { rule?: unknown; level?: unknown; limit?: unknown }) {
  const def = typeof c.rule === 'string' ? ruleDef(c.rule) : undefined;
  if (!def) throw new OpError(`rule is one of ${RULES.map((r) => r.id).join(', ')}`, 'rule');
  if (c.level === undefined && c.limit === undefined) throw new OpError('give level or limit (null: as usual)', 'level');
  if (c.level !== undefined && c.level !== null && !RULE_LEVELS.includes(c.level as RuleLevel)) throw new OpError(`level is ${RULE_LEVELS.join(', ')}`, 'level');
  let limit = c.limit;
  if (limit !== undefined && limit !== null) {
    if (def.limit?.unit === 'm') limit = len(limit, 'limit');
    const why = limitProblem(def, limit);
    if (why) throw new OpError(why, 'limit');
  }
  const at = ['inspect', 'rules', def.id], now = () => (doc.raw() as any).inspect?.rules?.[def.id];
  for (const [k, v] of [['level', c.level], ['limit', limit]] as const) {
    if (v === undefined) continue;
    if (v !== null) doc.set([...at, k], v);
    else if (now()?.[k] !== undefined) doc.remove(Object.keys(now()).length > 1 ? [...at, k] : Object.keys((doc.raw() as any).inspect.rules).length > 1 ? at : ['inspect', 'rules']);
  }
  dropEmptyInspect(doc);
  return { rule: def.id, ...(now() ?? {}) };
}

// ---- site -----------------------------------------------------------------------------------------

export const SITE_FIELDS = ['grade', 'plot', 'ground', 'geo', 'datum', 'latitude', 'longitude', 'center', 'outdoor_center', 'lift', 'context', 'within', 'climate'] as const;

const GEO_KEYS = ['lat', 'lon', 'north_deg', 'anchor'] as const;

/** site.set geo (#406): the keys given, checked; a null north_deg or anchor goes back to its default. */
function geoChange(v: unknown): Record<string, unknown> {
  if (!isObj(v)) throw new OpError('geo is {lat, lon, north_deg, anchor}, or null to remove the position', 'geo');
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === undefined) continue;
    if (!(GEO_KEYS as readonly string[]).includes(k)) throw new OpError(`geo has no key '${k}'; use ${GEO_KEYS.join(', ')}`, 'geo');
    if (x === null) {
      if (k === 'lat' || k === 'lon') throw new OpError(`geo.${k} cannot be removed alone; geo: null removes the position`, `geo.${k}`);
      out[k] = null;
    } else if (k === 'anchor') out[k] = point(x, 'geo.anchor');
    else {
      if (typeof x !== 'number' || !Number.isFinite(x)) throw new OpError(`geo.${k} is a number in degrees`, `geo.${k}`);
      out[k] = k === 'north_deg' ? bearing(x) : x;
    }
  }
  if (!Object.keys(out).length) throw new OpError(`give geo a key: ${GEO_KEYS.join(', ')}`, 'geo');
  return out;
}

/** What site.geo becomes: the change merged into what is there (site.geo, else the old latitude/longitude). Returns
 *  null to remove the position. */
function mergeGeo(site: Record<string, any>, change: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!change) return null;
  const cur: Record<string, unknown> = isObj(site.geo) ? { ...site.geo }
    : { ...(site.latitude != null && { lat: site.latitude }), ...(site.longitude != null && { lon: site.longitude }) };
  for (const [k, v] of Object.entries(change)) { if (v === null) delete cur[k]; else cur[k] = v; }
  if (cur.lat === undefined || cur.lon === undefined) throw new OpError('a position needs both geo.lat and geo.lon', 'geo');
  const why = geoProblem(Number(cur.lat), Number(cur.lon), Number(cur.north_deg ?? 0));
  if (why) throw new OpError(`geo: ${why}`, 'geo');
  return cur;
}

const withoutNulls = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
const WITHIN_LENGTHS: Record<string, readonly string[]> = { '': ['floor_height', 'ground_height', 'plinth'], roof: ['height', 'overhang'], windows: ['spacing', 'width', 'height', 'sill'] };

/** What site.within becomes (#917): the keys given merged into what is there (null goes back to the usual), lengths as
 *  metres or text, and a guess no longer one once its key is set. `change` is what to write key by key. */
function mergeWithin(site: Record<string, any>, v: unknown): Record<string, unknown> {
  if (!isObj(v)) throw new OpError(`within is {${WITHIN_KEYS.join(', ')}}: the building the home is in, or null to remove it`, 'within');
  const cur = isObj(site.within) ? site.within : {}, change: Record<string, unknown> = {};
  const lengths = (o: Record<string, any>, of: string) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined).map(([k, x]) => [k, x !== null && WITHIN_LENGTHS[of]!.includes(k) ? len(x, `within.${of ? `${of}.` : ''}${k}`, { signed: true }) : x]));
  for (const [k, x] of Object.entries(lengths(v, ''))) {
    if (k === 'outline' && Array.isArray(x)) change[k] = x.map((p) => point(p, 'within.outline'));
    else if ((k === 'roof' || k === 'windows') && isObj(x)) {
      const had = isObj(cur[k]) ? cur[k] : {};
      change[k] = Object.fromEntries(Object.entries({ ...had, ...lengths(x, k) }).filter(([, y]) => y !== null));
    } else change[k] = x;
  }
  if (change.guessed === undefined && Array.isArray(cur.guessed)) {
    const left = cur.guessed.filter((k: unknown) => !(String(k) in change));
    if (left.length !== cur.guessed.length) change.guessed = left.length ? left : null;
  }
  // an outline with fewer corners: what was said of a side that is gone goes with it
  const corners = Array.isArray(change.outline) ? change.outline.length : Infinity, windows = (change.windows ?? cur.windows) as Record<string, any> | undefined;
  if (!(isObj(v.windows) && v.windows.sides !== undefined) && isObj(windows) && isObj(windows.sides) && Object.keys(windows.sides).some((k) => Number(k) >= corners)) {
    const { sides, ...other } = windows, left = Object.fromEntries(Object.entries(sides).filter(([k]) => Number(k) < corners));
    change.windows = Object.keys(left).length ? { ...other, sides: left } : other;
  }
  const next = Object.fromEntries(Object.entries({ ...cur, ...change }).filter(([, x]) => x !== null));
  parseWithin(next, (m) => { throw new OpError(m.replace(/^site\./, ''), 'within'); });
  return change;
}

/** site.set climate (#1015): the keys given, checked; null takes one away. */
function climateChange(v: unknown): Record<string, unknown> {
  if (!isObj(v)) throw new OpError(`climate is {${CLIMATE_KEYS.join(', ')}}, or null to remove it`, 'climate');
  const out = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  if (!Object.keys(out).length) throw new OpError(`give climate a key: ${CLIMATE_KEYS.join(', ')}`, 'climate');
  for (const [k, x] of Object.entries(out)) {
    const why = x === null && (CLIMATE_KEYS as readonly string[]).includes(k) ? null : climateProblem(k, x);
    if (why) throw new OpError(`climate: ${why}`, `climate.${k}`);
  }
  return out;
}

/** site.set: the site's scalar settings. Roofs, features and outdoor things have their own commands. */
export function setSite(doc: HouseDocument, fields: Record<string, unknown>) {
  const raw = doc.raw();
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) throw new OpError(`give a setting to change: ${SITE_FIELDS.join(', ')}`, 'site');
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = fields[k];
    let next: unknown;
    if (!(SITE_FIELDS as readonly string[]).includes(k)) throw new OpError(`site.set has no setting '${k}'; use ${SITE_FIELDS.join(', ')}`, k);
    if (v === null) next = null;
    else if (k === 'geo') next = geoChange(v);
    else if (k === 'climate') next = climateChange(v);
    else if (k === 'within') next = mergeWithin(isObj(raw.site) ? raw.site : {}, v);
    else if (k === 'grade') next = len(v, k, { signed: true, min: -20, max: 20 });
    else if (k === 'datum') next = len(v, k, { signed: true, min: -500, max: 9000 });
    else if (k === 'lift') next = len(v, k, { signed: true, min: -50, max: 200 });
    else if (k === 'ground') next = material(v, k, true);
    else if (k === 'center' || k === 'outdoor_center') next = point(v, k);
    else if (k === 'context') {      // neighbouring buildings (#406): a GeoJSON file beside the house, as geo fetch-context writes
      if (typeof v !== 'string' || !/\.(geo)?json$/i.test(v) || v.startsWith('/') || v.split(/[\\/]/).includes('..') || /^[a-z][\w+.-]*:/i.test(v))
        throw new OpError('context is a .geojson file beside the house (a relative path, no ..), or null to remove it', k);
      next = v;
    }
    else if (k === 'plot') {
      if (!Array.isArray(v) || v.length !== 4) throw new OpError('plot is [x0, y0, x1, y1] in metres', k);
      const p = v.map((n) => len(n, k, { signed: true }));
      if (!(p[2] > p[0] && p[3] > p[1])) throw new OpError('plot must run from its south-west corner [x0, y0] to a larger north-east corner [x1, y1]', k);
      next = p;
    } else {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new OpError(`${k} is a number in degrees`, k);
      if (Math.abs(v) > (k === 'latitude' ? 90 : 180)) throw new OpError(`${k} must be within ±${k === 'latitude' ? 90 : 180}°`, k);
      next = v;
    }
    out[k] = next;
  }
  if (raw.site !== undefined && !isObj(raw.site)) throw new OpError('site is not a mapping', 'site');
  const site: Record<string, any> = raw.site ?? {};
  // the ground's level follows from the building the home is in (#917): one of the two, never both
  if (out.grade !== undefined && out.grade !== null && (out.within === undefined ? isObj(site.within) : out.within !== null)) throw new OpError('the ground\'s level follows from the building the home is in: change within (on_floor, floor_height, plinth), not grade', 'grade');
  if (out.within && site.grade !== undefined) put(doc, ['site', 'grade'], null);
  // The position has one home, site.geo (#406): latitude/longitude from old callers change it there once it exists.
  const old = keys.filter((k) => k === 'latitude' || k === 'longitude');
  let change = out.geo as Record<string, unknown> | null | undefined;
  if (old.length && change !== undefined) throw new OpError('give geo or latitude/longitude, not both', 'geo');
  if (old.length && isObj(site.geo)) {
    if (old.every((k) => out[k] === null)) {
      if (old.length < 2) throw new OpError(`${old[0]} cannot be removed alone; geo: null removes the position`, old[0]!);
      change = null;
    } else {
      if (old.some((k) => out[k] === null)) throw new OpError('give both latitude and longitude, or remove both', 'latitude');
      change = Object.fromEntries(old.map((k) => [k === 'latitude' ? 'lat' : 'lon', out[k]]));
    }
  }
  const geo = change === undefined ? undefined : mergeGeo(site, change);
  const rest = keys.filter((k) => k !== 'geo' && !((k === 'within' || k === 'climate') && out[k]) && !(change !== undefined && (old as string[]).includes(k)));
  if (raw.site === undefined) {
    const set = Object.fromEntries(rest.filter((k) => out[k] !== null).map((k) => [k, out[k]]));
    if (geo) set.geo = geo;
    if (out.within) set.within = withoutNulls(out.within as Record<string, unknown>);
    const climate = withoutNulls((out.climate ?? {}) as Record<string, unknown>);
    if (Object.keys(climate).length) set.climate = climate;
    if (Object.keys(set).length) doc.set(['site'], set);
    return { fields: out };
  }
  for (const k of rest) put(doc, ['site', k], out[k]);
  if (out.within) {
    if (!isObj(site.within)) doc.set(['site', 'within'], withoutNulls(out.within as Record<string, unknown>));
    else for (const [k, v] of Object.entries(out.within)) if (JSON.stringify(site.within[k]) !== JSON.stringify(v)) put(doc, ['site', 'within', k], v);   // key by key: its comments stay
  }
  if (out.climate) {
    const next = withoutNulls({ ...(isObj(site.climate) ? site.climate : {}), ...(out.climate as Record<string, unknown>) });
    if (!Object.keys(next).length) put(doc, ['site', 'climate'], null);
    else if (!isObj(site.climate)) doc.set(['site', 'climate'], next);
    else for (const [k, v] of Object.entries(out.climate)) if (site.climate[k] !== v) put(doc, ['site', 'climate', k], v);   // key by key: its comments stay
  }
  if (geo === null) put(doc, ['site', 'geo'], null);
  else if (geo) {
    if (!isObj(site.geo)) doc.set(['site', 'geo'], geo);
    else for (const [k, v] of Object.entries(change!)) put(doc, ['site', 'geo', k], v);   // key by key: its comments stay
  }
  if (change !== undefined) for (const k of ['latitude', 'longitude']) put(doc, ['site', k], null);   // folded into site.geo
  return { fields: out };
}

// ---- viewer data: grid, car, twin (#126) ---------------------------------------------------------
// The top-level `grid` (the fuse box), `car` and `twin` keys the viewer reads. Each op sets keys of the
// mapping (null removes one; the mapping goes when it is empty). `twin.set` takes a dotted path.

export const GRID_KEYS = ['sensor', 'at', 'floor', 'street', 'entry'] as const;
export const CAR_KEYS = ['name', 'charger_mode', 'presence', 'windows', 'doors', 'label', 'cable', 'floor'] as const;
const ENTITY_RE = /^[a-z_]+\.[a-z0-9_]+$/;

function xyz(v: unknown, field: string): number[] {
  if (!Array.isArray(v) || ![2, 3].includes(v.length) || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) throw new OpError(`${field} is [x, y] or [x, y, z] in metres`, field);
  return v.map(r3);
}

export function setViewerData(doc: HouseDocument, which: 'grid' | 'car' | 'twin', fields: Record<string, unknown>) {
  const raw = doc.raw();
  if (which === 'twin') {
    const path = fields.path;
    if (typeof path !== 'string' || !/^[A-Za-z_][\w-]*(\.[A-Za-z_][\w-]*)*$/.test(path)) throw new OpError('path is a dotted key like mower.zones', 'path');
    if (!('value' in fields)) throw new OpError('give a value (null removes the key)', 'value');
    const keys = path.split('.');
    const root = raw.twin !== undefined ? 'twin' : raw.extra !== undefined ? 'extra' : 'twin';
    if (raw[root] !== undefined && !isObj(raw[root])) throw new OpError(`${root} is not a mapping`, 'path');
    // d: how many keys of the path are mappings already
    let d = 0, node: any = raw[root];
    while (d < keys.length - 1 && isObj(node?.[keys[d]])) { node = node[keys[d]]; d++; }
    if (d < keys.length - 1 && node?.[keys[d]] !== undefined) throw new OpError(`${[root, ...keys.slice(0, d + 1)].join('.')} is not a mapping`, 'path');
    if (fields.value === null) {
      if (d === keys.length - 1 && node?.[keys[d]] !== undefined) doc.remove([root, ...keys]);
      return { path, removed: true };
    }
    let value: unknown = fields.value;
    for (let i = keys.length - 1; i > d; i--) value = { [keys[i]]: value };
    if (raw[root] === undefined) doc.set([root], { [keys[0]]: value });
    else doc.set([root, ...keys.slice(0, d + 1)], value);
    return { path, value: fields.value };
  }
  const allowed: readonly string[] = which === 'grid' ? GRID_KEYS : CAR_KEYS;
  const given = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!given.length) throw new OpError(`give a key to set: ${allowed.join(', ')}`, which);
  const out: Record<string, unknown> = {};
  for (const k of given) {
    const v = fields[k];
    if (!allowed.includes(k)) throw new OpError(`${which}.set has no key '${k}'; use ${allowed.join(', ')}`, k);
    if (v === null) { out[k] = null; continue; }
    if (k === 'sensor' || k === 'presence') {
      if (typeof v !== 'string' || !ENTITY_RE.test(v)) throw new OpError(`${k} is an HA entity id like sensor.grid_power`, k);
      out[k] = v;
    } else if (k === 'at' || k === 'street' || k === 'entry' || (which === 'car' && k === 'label')) out[k] = xyz(v, k);
    else if (k === 'cable') {
      if (!Array.isArray(v) || !v.length) throw new OpError('cable is a list of [x, y, z] points', k);
      out[k] = v.map((p) => xyz(p, k));
    } else if (k === 'doors' || k === 'windows') {
      if (typeof v !== 'object') throw new OpError(`${k} is a mapping or list of entities`, k);
      out[k] = v;
    } else if (typeof v !== 'string' || !v.trim()) throw new OpError(`${k} is a text`, k);
    else out[k] = v;
  }
  if (raw[which] !== undefined && !isObj(raw[which])) throw new OpError(`${which} is not a mapping`, which);
  if (raw[which] === undefined) {
    const set = Object.fromEntries(given.filter((k) => out[k] !== null).map((k) => [k, out[k]]));
    if (Object.keys(set).length) doc.set([which], set);
  } else {
    for (const k of given) put(doc, [which, k], out[k]);
    if (!Object.keys(doc.raw()[which]).length) doc.remove([which]);
  }
  return { fields: out };
}
