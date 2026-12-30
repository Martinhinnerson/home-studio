// The house file -> the normalized house (src/core/spec.ts): every default filled in, walls as
// rectangles with their openings along the wall, door leaves, rooms, stable uids for movable things.
// A port of ha-home-studio's builder/home_studio_ha/spec.py (normalize, _wall, _diagonal_wall, _finish,
// uids, slug): the same uids, the same `src` strings, the same defaults. Runs in Bun and the browser.

import { addChimneys } from './chimneys.ts';
import { solarPanels } from './solar-panels.ts';
import { energySettingsOf } from './energy-model.ts';
import { peopleOf } from './whereabouts.ts';
import { placeCornerBoards } from './corner-boards.ts';
import { cutVolumes } from '../geom/block-solid.ts';
import { lenRaw, lenText } from './display-units.ts';
import { HiddenError, parseHidden } from './hidden.ts';
import { ElectricalError, parseCircuits, parsePoints } from './electrical.ts';
import { checkMarks, MarkError } from './certainty-format.ts';
import { cropProblem, sourceProblem, underlayPathProblem, UNDERLAY_OPACITY, type Crop } from './underlay.ts';
import { dimsSettings } from './dims-settings.ts';
import { resolveLinked } from './linked-dims.ts';
import { lightingProblem } from '../geom/photometry.ts';
import { segmentsProblem } from './strip-segments.ts';
import { addWells, outlineRects } from '../geom/stairwell.ts';
import { soilWarnings } from '../geom/settle.ts';
import { arcOf, arcPoint, arcPolyline, edgeAlongArc, wallEnds } from '../geom/arc.ts';
import { bayOutline, bendsAt, canHip, isBox, wallsOutline } from '../geom/roof-outline.ts';
import type {
  Defaults, Door, FinishBand, Floor, House, Item, Covering, Opening, P2, Rect, Roof, RoofLevel, Room, Side, Site, Stair, Underlay, Wall, WallArc,
} from './spec.ts';
import { paintProblem, type MaterialSpec } from '../geom/materials.ts';
import { HOUSE_MODEL, MODEL_ID, type ModelSpec } from './model-spec.ts';
import { parseModelSpec } from './model-spec-parse.ts';
import { outlineOf, selfCrossing } from '../geom/opening-shapes.ts';
import { tidyOutline } from '../geom/room-geometry.ts';
import { lookupStyle, resolveInlineStyle, resolveStyles, SIDE_LIGHT_BAR, SIDE_LIGHT_LEAF_MIN, SIDE_LIGHT_WIDTH, sideLightNeeds, sideLightTakes, styleProblem, type OpeningStyle, type StyleLib } from '../geom/opening-styles.ts';
import { formOf } from '../geom/door-forms.ts';
import { balconyRailing, features, poolPads } from './site-features.ts';
import { expandComponents } from './components.ts';
import { kitchenProblem } from '../geom/furniture-built-in.ts';
import { kitchenUnitProblem } from '../geom/kitchen-unit.ts';
import { plantings } from './plantings.ts';
import { buildingOf, mainFloors, postsOf, ramps, stackOf } from './outbuild.ts';
import { wellOf, wellProblem } from './window-well.ts';
import { floorWells } from '../geom/well-plan.ts';
import { framesOf, toOwn, toSite } from './frame.ts';
import { stairRailStops, trimRail } from '../geom/stair-railing.ts';
import { SPIRAL_DEGREES, SPIRAL_POLE } from '../geom/stair-wedges.ts';
import { terrain } from './terrain.ts';
import { pathsOf, viewsOf } from './views.ts';
import { sectionsOf } from './sections.ts';
import { sheetsOf } from './sheets.ts';
import { haEntitiesOf } from './derived-entities.ts';
import { haSensorsOf } from './spatial-sensors.ts';
import { outlineProblem } from '../geom/setbacks.ts';
import { closedBy, lowestHomeZ, parseWithin, rawGrade, withinGrade, withinStoreys } from './within.ts';
import { bearing, geoProblem, type SiteGeo } from './geo.ts';
import { parseClimate } from './climate.ts';
import { fitDatum, UNIT_FACTOR } from '../io/registration.ts';
import { parseLimits } from './limits.ts';
import { parseRules } from './rules.ts';
import { PartError, partsOf, resolveParts } from './house-parts.ts';
import { buildupOf, buildupWarnings, zonesOf } from './buildup.ts';
import { heatSettingsOf, thermalOf } from './heat-spec.ts';
import { plantKeysProblem } from './plant-identity.ts';
import { trackProblem } from './robot-track.ts';
import { deviceRadioProblem, radioMaterialOf, radioSettingsOf } from './radio-spec.ts';
import { continueRoofs } from './lean-to.ts';
import { freeLevelId, isRoofLevel, ROOF_LEVEL_KEYS } from './roof-level.ts';
import { installProblems, resolveInstalls } from './installs.ts';
import { assignDoorIds } from './element-ids.ts';
import { LEAST_WALL_HEIGHT } from './wall-top.ts';
import { floorIdProblem } from './stable-ids.ts';

export class HouseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HouseError';
  }
}

export const DEFAULTS: Defaults = {
  wall: 0.12,
  outer_wall: 0.3,
  sill: 0.9,
  head: 2.1,
  door_height: 2.05,
  cut: 1.25,
  height: 2.5,
  door_width: 0.9,
  window_width: 1.2,
  furniture: 'library',
};

/** The sizes a floor may set over the house's `defaults` for what is built on it (an opening without a width takes
 *  its floor's door_width or window_width, then the house's, #534). */
export const FLOOR_OVERRIDES = ['wall', 'outer_wall', 'sill', 'head', 'door_height', 'door_width', 'window_width', 'cut', 'height'] as const;
/** What a floor is built with: the built-in sizes, the house's `defaults` over them, the floor's own over those. */
export function floorDefaults(house: unknown, floor?: unknown): FloorDefaults {
  const h = isObj(house) ? house : {};
  const out: FloorDefaults = { ...DEFAULTS, ...(h.defaults || {}) };
  if (isObj(floor)) for (const x of FLOOR_OVERRIDES) if (has(floor, x)) (out as any)[x] = floor[x];
  return out;
}
/** The default an opening of this kind takes its width from. */
/** The width an opening of the raw house takes when it writes none: its floor's, else the house's. */
export function defaultOpeningWidth(house: unknown, floor: unknown, kind: unknown): number {
  return floorDefaults(house, floor)[openingWidthKey(kind)] as number;
}
export const openingWidthKey = (kind: unknown): 'door_width' | 'window_width' => (kind === 'door' ? 'door_width' : 'window_width');
/** The default a wall takes its thickness from. */
export const thicknessKey = (outer: unknown): 'outer_wall' | 'wall' => (truthy(outer) ? 'outer_wall' : 'wall');
/** The façade of a floor that says nothing of its own: the house's (brick), none below ground. */
export function houseFacade(house: unknown, floor: unknown): unknown {
  const h = isObj(house) ? house : {}, fl = isObj(floor) ? floor : {};
  const z = Number(get(fl, 'z', 0));
  return z >= (buildingOf(fl, String(fl.id)) ? rawGrade(h) - 1e-6 : 0) ? get(h, 'facade', 'brick') : false;
}
/** A wall face and a room floor that name no material. */
export const WALL_MATERIAL = 'wall';
export const ROOM_FLOOR = 'wood_floor';
/** The plain ceiling's look where a room names none (#892). */
export const ROOM_CEILING = 'ceiling';

/** Roof defaults when the house file leaves them out. */
export const ROOF_DEFAULTS = { type: 'gable', pitch: { gable: 35, hip: 35, shed: 10, flat: 0, gambrel: 30, 'half-hip': 35 }, overhang: 0.4, material: 'roof_tiles', gutters: 'roof_metal', chimney: { size: [0.6, 0.6] as P2, material: 'chimney' } } as const;

/** A flat roof's parapet where the file says no more than `true` (#881): a height that suits a roof nobody walks on, and the least and most taken. */
export const PARAPET = { height: 0.4, cap: 'roof_metal', min: 0.1, max: 3 } as const;

const DIRS: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const SIDES: Side[] = ['n', 's', 'e', 'w'];
export const LISTS = ['furniture', 'devices', 'lamps'] as const;   // a floor's movable things; the garden's are site.outdoor

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Record<string, any>, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** Python's `d.get(k, dflt)`: the default only when the key is missing (null stays null). */
const get = (o: Record<string, any>, k: string, dflt: any) => (has(o, k) ? o[k] : dflt);
const truthy = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0));
const pyStr = (v: unknown) => (v === true ? 'True' : v === false ? 'False' : v === null || v === undefined ? 'None' : String(v));
/** Python's str.capitalize(): the first letter upper case, the rest lower case. */
const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

/** Python's round(v, n) (to within ties of exactly representable halves). */
export function round(v: number, n = 4): number {
  const r = Number(v.toFixed(n));
  return Object.is(r, -0) ? 0 : r;
}

function num(v: unknown, where: string): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  throw new HouseError(`${where}: expected a number, got ${JSON.stringify(v)}`);
}

function pt(v: unknown, where: string, n = 2): number[] {
  if (!Array.isArray(v) || v.length !== n || !v.every((c) => typeof c === 'number' && Number.isFinite(c))) {
    throw new HouseError(`${where}: expected ${n} numbers, got ${JSON.stringify(v)}`);
  }
  return v.map(Number);
}

function rect(v: unknown, where: string): Rect {
  const [x0, y0, x1, y1] = pt(v, where, 4);
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

/** site.registration (#255): {units, crs?, rigid?, datum, controls: [{name?, local: [x, y], survey: [E, N], local_z?, survey_z?}]}. */
function foundationOf(v: unknown, at = 'foundation'): import('./spec.ts').Foundation {
  const bad = (m: string) => { throw new HouseError(`${at}: ${m}`); };
  if (!isObj(v)) return bad('must be a mapping {type, level, steps, spacing, crawl, sill, slab, wall}');
  const types = ['slab', 'stepped', 'walkout', 'piers', 'raised'] as const;
  const type = has(v, 'type') ? String(v.type) : 'slab';
  if (!(types as readonly string[]).includes(type)) return bad(`type must be one of ${types.join(', ')}, got ${JSON.stringify(v.type)}`);
  const out: import('./spec.ts').Foundation = { type: type as (typeof types)[number] };
  if (has(v, 'level')) out.level = num(v.level, `${at}.level`);
  if (has(v, 'axis')) { if (v.axis !== 'x' && v.axis !== 'y') return bad('axis must be x or y'); out.axis = v.axis; }
  if (has(v, 'steps')) {
    if (!Array.isArray(v.steps)) return bad('steps must be a list of {at, level}');
    out.steps = v.steps.map((s, i) => { if (!isObj(s)) return bad(`steps[${i}] must be {at, level}`); return { at: num(s.at, `${at}.steps[${i}].at`), level: num(s.level, `${at}.steps[${i}].level`) }; }).sort((a, b) => a.at - b.at);
  }
  for (const k of ['spacing', 'crawl', 'sill'] as const) if (has(v, k)) { const n = num(v[k], `${at}.${k}`); if (n < 0 || (k === 'spacing' && n === 0)) return bad(`${k} must be ${k === 'spacing' ? 'above' : 'at least'} 0`); out[k] = n; }
  for (const k of ['slab', 'wall'] as const) if (has(v, k)) { const n = num(v[k], `${at}.${k}`); if (!(n > 0) || n > 2) return bad(`${k} must be above 0 and at most 2 m`); out[k] = n; }
  return out;
}

function registrationOf(v: unknown): import('./spec.ts').SiteRegistration {
  if (!isObj(v)) throw new HouseError('site.registration must be a mapping {units, controls}');
  const units = v.units === undefined ? 'm' : String(v.units);
  if (!['m', 'mm', 'cm', 'ft'].includes(units)) throw new HouseError(`site.registration.units: m, mm, cm or ft, got ${JSON.stringify(v.units)}`);
  const crs = v.crs === undefined || v.crs === null ? null : /^(?:EPSG:)?(\d{4,6})$/i.exec(String(v.crs).trim());
  if (crs === null && v.crs !== undefined && v.crs !== null) throw new HouseError(`site.registration.crs: a coordinate system such as EPSG:3006, got ${JSON.stringify(v.crs)}`);
  if (!Array.isArray(v.controls) || v.controls.length < 2) throw new HouseError('site.registration.controls: a list of at least 2 control points');
  const controls = v.controls.map((c, i) => {
    const w = `site.registration.controls[${i}]`;
    if (!isObj(c)) throw new HouseError(`${w} must be a mapping {local, survey}`);
    return {
      ...(c.name !== undefined ? { name: String(c.name) } : {}),
      local: pt(c.local, `${w}.local`) as P2, survey: pt(c.survey, `${w}.survey`) as P2,
      ...(has(c, 'local_z') ? { local_z: num(c.local_z, `${w}.local_z`) } : {}), ...(has(c, 'survey_z') ? { survey_z: num(c.survey_z, `${w}.survey_z`) } : {}),
    };
  });
  return { units: units as any, ...(crs ? { crs: `EPSG:${Number(crs[1])}` } : {}), ...(v.rigid ? { rigid: true } : {}), datum: v.datum === undefined ? 0 : num(v.datum, 'site.registration.datum'), controls };
}

/** site.parcel (#253): {outline: [[x, y] ...], setbacks: 4 | {default: 4, edges: {0: 6}}}. */
/** site.geo {lat, lon, north_deg, anchor} (#406); legacy site.latitude/longitude fold into it (north 0, the origin). */
function geoOf(site0: Record<string, unknown>, site: { latitude?: number; longitude?: number }, warn: (m: string) => void): SiteGeo | null {
  const g = site0.geo;
  if (g === undefined || g === null) {
    if (site.latitude === undefined || site.longitude === undefined) return null;
    const why = geoProblem(site.latitude, site.longitude);
    if (why) throw new HouseError(`site.${why}`);
    return { lat: site.latitude, lon: site.longitude, north: 0, anchor: [0, 0] };
  }
  if (!isObj(g)) throw new HouseError('site.geo must be a mapping {lat, lon, north_deg, anchor}');
  for (const k of Object.keys(g)) if (!['lat', 'lon', 'north_deg', 'anchor'].includes(k)) throw new HouseError(`site.geo.${k}: unknown key (lat, lon, north_deg, anchor)`);
  if (!has(g, 'lat') || !has(g, 'lon')) throw new HouseError('site.geo needs lat and lon (degrees, WGS84)');
  const lat = num(g.lat, 'site.geo.lat'), lon = num(g.lon, 'site.geo.lon'), north = has(g, 'north_deg') && g.north_deg !== null ? num(g.north_deg, 'site.geo.north_deg') : 0;
  const why = geoProblem(lat, lon, north);
  if (why) throw new HouseError(`site.geo: ${why}`);
  if ((site.latitude !== undefined && site.latitude !== lat) || (site.longitude !== undefined && site.longitude !== lon))
    warn('site.latitude/longitude differ from site.geo: site.geo is used (remove the old keys)');
  return { lat, lon, north: bearing(north), anchor: has(g, 'anchor') && g.anchor !== null ? pt(g.anchor, 'site.geo.anchor') as P2 : [0, 0] };
}

/** site.within (#917) and the ground's level it gives; without it the file's own site.grade. The home's lowest and
 *  highest floors count as closed where the building goes on under or over them. */
function withinOf(site0: Record<string, unknown>, floors: Floor[], warn: (m: string) => void): { within?: import('./spec.ts').Within; grade: number } {
  if (!has(site0, 'within') || site0.within === null) return { grade: num(get(site0, 'grade', 0), 'site.grade') };
  const within = parseWithin(site0.within, (m) => { throw new HouseError(m); });
  if (has(site0, 'grade') && site0.grade !== null) throw new HouseError('site.grade: the ground\'s level follows from the building the home is in (site.within: on_floor, floor_height, plinth). Remove grade');
  const own = mainFloors(floors).sort((a, b) => a.z - b.z), closed = closedBy(within, floors), attic = withinStoreys(within, floors).filter((s) => s.attic).length;
  if (own.length && closed.below) own[0]!.below ??= 'closed';
  if (own.length && closed.above) own.at(-1)!.above ??= 'closed';
  if (attic) warn(`site.within: the home has ${attic} floor${attic === 1 ? '' : 's'} above the building's ${within.floors}: drawn in its roof (raise floors if the building is higher)`);
  return { within, grade: withinGrade(within, lowestHomeZ(floors)) };
}

function parcelOf(v: unknown): import('./spec.ts').Parcel {
  if (!isObj(v)) throw new HouseError('site.parcel must be a mapping {outline, setbacks}');
  if (!Array.isArray(v.outline)) throw new HouseError('site.parcel.outline: a list of [x, y] corners');
  const outline = v.outline.map((p, i) => pt(p, `site.parcel.outline[${i}]`) as P2);
  const why = outlineProblem(outline);
  if (why) throw new HouseError(`site.parcel.outline ${why}`);
  const dist = (x: unknown, where: string) => { const d = num(x, where); if (d < 0) throw new HouseError(`${where}: a distance of 0 m or more`); return d; };
  const sb = v.setbacks;
  let def = 0, eaves = false; const edges: Record<number, number> = {};
  if (typeof sb === 'number' || typeof sb === 'string') def = dist(sb, 'site.parcel.setbacks');
  else if (isObj(sb)) {
    if (has(sb, 'count_eaves')) { if (typeof sb.count_eaves !== 'boolean') throw new HouseError('site.parcel.setbacks.count_eaves: true or false'); eaves = sb.count_eaves; }
    if (has(sb, 'default')) def = dist(sb.default, 'site.parcel.setbacks.default');
    if (has(sb, 'edges') && sb.edges !== null) {
      if (!isObj(sb.edges)) throw new HouseError('site.parcel.setbacks.edges must be a mapping of edge number to distance');
      for (const [k, d] of Object.entries(sb.edges)) {
        const i = Number(k);
        if (!Number.isInteger(i) || i < 0 || i >= outline.length) throw new HouseError(`site.parcel.setbacks.edges.${k}: an edge number 0..${outline.length - 1} (edge i runs from outline point i to i+1)`);
        edges[i] = dist(d, `site.parcel.setbacks.edges.${k}`);
      }
    }
  } else if (sb !== undefined && sb !== null) throw new HouseError('site.parcel.setbacks must be a distance or {default, edges, count_eaves}');
  const rd = (p: P2) => [round(p[0], 3), round(p[1], 3)] as P2;
  const imported = Array.isArray(v.imported) && v.imported.length === outline.length ? v.imported.map((p, i) => rd(pt(p, `site.parcel.imported[${i}]`) as P2)) : undefined;
  return { outline: outline.map(rd), setbacks: { default: def, edges, ...(eaves ? { count_eaves: true } : {}) }, ...(imported ? { imported } : {}) };
}

/** Python's slug: lower case, å/ä/ö/é/ü/ø/æ folded, anything else not a-z0-9 a single dash. */
export function slug(s: unknown): string {
  let t = pyStr(s).toLowerCase();
  for (const [a, b] of [['å', 'a'], ['ä', 'a'], ['ö', 'o'], ['é', 'e'], ['ü', 'u'], ['ø', 'o'], ['æ', 'ae']]) t = t.split(a).join(b);
  return t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function defaultName(entry: Record<string, any>, lst: string): string {
  if (lst === 'lamps') {
    const e = pyStr(truthy(entry.entity) ? entry.entity : 'lamp');
    if (truthy(entry.name)) return entry.name;
    const dot = e.indexOf('.');
    return dot >= 0 ? e.slice(dot + 1) : e;
  }
  if (truthy(entry.name)) return entry.name;
  return capitalize(pyStr(get(entry, 'type', 'box')).replace(/_/g, ' '));
}

function hiddenOf(list: unknown, floor: string, seen: Set<string>) {
  try { return parseHidden(list, floor, seen); } catch (e) { if (e instanceof HiddenError) throw new HouseError(e.message); throw e; }
}

/** A floor's wall-hosted electrical points (#232); ids unique across the house. */
function electricalOf(rawWalls: unknown, walls: Wall[], floor: string, height: number, seen: Map<string, string>) {
  if (!Array.isArray(rawWalls)) return [];
  try {
    return rawWalls.flatMap((w: any, i: number) => {
      if (!isObj(w) || w.electrical === undefined || w.electrical === null) return [];
      const pts = parsePoints(w.electrical, walls[i], { id: floor, height: walls[i]?.height ?? height });
      for (const p of pts) {
        if (seen.has(p.id)) throw new HouseError(`${p.src}: id '${p.id}' is given twice (also ${seen.get(p.id)})`);
        seen.set(p.id, p.src);
      }
      return pts;
    });
  } catch (e) { if (e instanceof ElectricalError) throw new HouseError(e.message); throw e; }
}

function circuitsOf(raw: unknown) {
  try { return parseCircuits(raw); } catch (e) { if (e instanceof ElectricalError) throw new HouseError(e.message); throw e; }
}

/** The key of one movable thing in uids(): "<section>|<list>|<index>". */
export const uidKey = (sec: string, lst: string, i: number) => `${sec}|${lst}|${i}`;

/** {"<section>|<list>|<index>": uid} for every movable thing in a (raw or normalized) house: furniture,
 *  devices and lamps per floor (section: the floor's id) and the garden (section: site, lists: outdoor
 *  and features).
 *  An entry's own `id:` wins; else `<section>:<type>:<slug of name>` (a lamp's type is `lamp`), with
 *  `-2`, `-3` ... for a second, third ... entry of that type and name. Same as ha-home-studio's spec.uids. */
export function uids(house: any): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const explicit = new Map<string, string>();
  const secs: [string, Record<string, any>, readonly string[]][] = [];
  for (const fl of (isObj(house) && Array.isArray(house.floors) ? house.floors : [])) {
    if (isObj(fl)) secs.push([pyStr(fl.id), fl, LISTS]);
  }
  secs.push(['site', isObj(house?.site) ? house.site : {}, ['outdoor', 'features']]);
  for (const [sec, holder, lists] of secs) {
    for (const lst of lists) {
      (Array.isArray(holder[lst]) ? holder[lst] : []).forEach((e: any, i: number) => {
        if (isObj(e) && e.id !== undefined && e.id !== null && e.id !== '') {
          const uid = pyStr(e.id);
          if (explicit.has(uid)) throw new HouseError(`id '${uid}' is given twice (${explicit.get(uid)} and ${sec}.${lst}[${i}])`);
          explicit.set(uid, `${sec}.${lst}[${i}]`);
          out.set(uidKey(sec, lst, i), uid);
          taken.add(uid);
        }
      });
    }
  }
  for (const [sec, holder, lists] of secs) {
    for (const lst of lists) {
      (Array.isArray(holder[lst]) ? holder[lst] : []).forEach((e: any, i: number) => {
        if (!isObj(e) || out.has(uidKey(sec, lst, i))) return;
        const kind = lst === 'lamps' ? 'lamp' : slug(get(e, 'type', 'box')) || 'box';
        const base = `${sec}:${kind}:${slug(defaultName(e, lst)) || 'x'}`;
        let uid = base;
        let n = 1;
        while (taken.has(uid)) uid = `${base}-${++n}`;
        taken.add(uid);
        out.set(uidKey(sec, lst, i), uid);
      });
    }
  }
  return out;
}

/** The uid of one object in an imported model (Blender's "Sofa.001" is "Sofa" again). */
export function uidOfObject(entryUid: string, name: string): string {
  const s = String(name);
  const dot = s.lastIndexOf('.');
  const head = dot >= 0 ? s.slice(0, dot) : '';
  const tail = dot >= 0 ? s.slice(dot + 1) : s;
  return `${entryUid}/${slug(head && /^\d+$/.test(tail) ? head : s)}`;
}

type FloorDefaults = Defaults & Record<string, any>;

/** The style id an opening's own style (#222: `style: {like, ...keys}`) is filed under in the house's styles: its src. */
const INLINE_STYLE = new WeakMap<object, string>();
/** An opening's style id: its `style:`, or the id its own style was filed under. */
const styleIdOf = (o: Record<string, any>): string => (typeof o.style === 'string' ? o.style : INLINE_STYLE.get(o) ?? String(o.style));

function opening(o: any, ow: string, d: FloorDefaults, styles?: StyleLib, src?: string): { kind: Opening['kind']; width: number; off: number } {
  if (!isObj(o)) throw new HouseError(`${ow}: an opening is a mapping ({type, offset, width ...})`);
  const kind = get(o, 'type', 'window');
  if (!['window', 'door', 'open'].includes(kind)) throw new HouseError(`${ow}: type must be window, door or open`);
  const width = num(get(o, 'width', d[openingWidthKey(kind)]), `${ow} width`);
  if (!has(o, 'offset')) throw new HouseError(`${ow}: needs offset (metres from the wall's \`from\` point to the opening's near edge)`);
  if (o.style != null) {                                   // a style from the openings library (#357)
    const why = styleProblem(o.style, kind, has(o, 'shape') && o.shape !== null && o.shape !== 'rect', styles);
    if (why) throw new HouseError(`${ow}: ${why}`);
    if (isObj(o.style) && styles && src) {            // its own style: filed in the house's styles under its src
      const st = resolveInlineStyle(o.style, 'style', styles).style!;
      (styles as Record<string, OpeningStyle>)[src] = st;
      INLINE_STYLE.set(o, src);
    }
  }
  return { kind, width, off: num(o.offset, `${ow} offset`) };
}

/** Where an opening is built along its wall. One that runs off its wall (the wall moved or was shortened under it, which
 *  free editing allows, #914) is built where it fits nearest, at the wall's end, and as wide as the wall when it is wider;
 *  the file keeps the place it gives, and the house check names it (rule opening-host). `reach`: how far it may run,
 *  past the end by half a corner. A polygon cannot be narrowed: one wider than its wall does not load. */
function fitted(width: number, off: number, length: number, reach: number, polygon: boolean, ow: string): { width: number; off: number } {
  if (width > reach + 1e-6) {
    if (polygon || !(length > 0)) throw new HouseError(`${ow}: does not fit in the wall: the opening is wider than the wall (width ${width.toFixed(2)}, wall ${length.toFixed(2)})`);
    return { width: length, off: 0 };
  }
  if (off < -1e-6 || off + width > reach + 1e-6) return { width, off: Math.max(0, Math.min(off, length - width)) };
  return { width, off };
}

/** An opening must have a positive width (#625). Overlap is a check error, not a load error (see openingOverlaps). */
function openingSane(width: number, ow: string): void {
  if (!(width > 0)) throw new HouseError(`${ow}: width must be greater than 0 (got ${width})`);
}

/** A wall's thickness must be positive (#625). */
function thicknessSane(t: number, where: string): number {
  if (!(t > 0)) throw new HouseError(`${where} thickness: must be greater than 0 (got ${t})`);
  return t;
}

/** Warnings for walls thicker than a metre (#625). */
/** A floor's `above:` (#629): only `closed`. */
function aboveOf(v: unknown, id: string): 'closed' {
  if (v !== 'closed') throw new HouseError(`floor ${id}: above must be 'closed' (a neighbour's slab lies over the floor) or left out, not ${JSON.stringify(v)}`);
  return 'closed';
}
function belowOf(v: unknown, id: string): 'closed' {
  if (v !== 'closed') throw new HouseError(`floor ${id}: below must be 'closed' (a neighbour's flat lies under the floor) or left out, not ${JSON.stringify(v)}`);
  return 'closed';
}
/** `below: closed` (#689) means something on the lowest floor of a building only; elsewhere it is ignored. */
export function belowWarnings(house: Pick<House, 'floors'>): string[] {
  return house.floors.filter((f) => f.below === 'closed' && stackOf(house.floors, f).some((o) => o.z < f.z - 0.5))
    .map((f) => `floor ${f.id}: below: closed is for the lowest floor of a building only (another floor lies under this one): it is ignored`);
}

export function wallThicknessWarnings(house: Pick<House, 'floors'>): string[] {
  const out: string[] = [];
  for (const f of house.floors) for (const w of f.walls) {
    const t = w.line?.[2];
    if (t != null && t > 1) out.push(`floor ${f.id}, ${w.src}: wall thickness ${t} m is implausible (over 1 m)`);
  }
  return out;
}

const SHAPES = ['round', 'hex', 'arch', 'polygon'] as const;
type ShapeSpec = { shape: NonNullable<Opening['shape']>; rise: number | null; points: P2[] | null };

/** An opening's `shape` (round, hex, arch or polygon with `points`), checked; null without one. */
function shapeSpec(o: Record<string, any>, ow: string, kind: Opening['kind']): ShapeSpec | null {
  if (!has(o, 'shape') || o.shape === null || o.shape === 'rect') {
    for (const k of ['points', 'rise']) if (has(o, k)) throw new HouseError(`${ow}: ${k} is for a shaped opening (shape: ${k === 'rise' ? 'arch' : 'polygon'})`);
    return null;
  }
  if (!SHAPES.includes(o.shape)) throw new HouseError(`${ow}: shape must be round, hex, arch or polygon (or rect, the default)`);
  if (kind === 'door') throw new HouseError(`${ow}: a door has no shape; for a shaped hole use type: open, for a shaped window type: window`);
  const shape = o.shape as ShapeSpec['shape'];
  let rise: number | null = null, points: P2[] | null = null;
  if (has(o, 'rise')) {
    if (shape !== 'arch') throw new HouseError(`${ow}: rise is the height of an arch's curve (shape: arch)`);
    rise = num(o.rise, `${ow} rise`);
    if (rise <= 0) throw new HouseError(`${ow}: rise must be more than 0`);
  }
  if (shape === 'polygon') {
    for (const k of ['width', 'sill', 'head']) if (has(o, k)) throw new HouseError(`${ow}: a polygon opening takes its size from its points: leave ${k} out`);
    if (!Array.isArray(o.points) || o.points.length < 3) throw new HouseError(`${ow}: a polygon opening needs points, at least three [along, height] (metres from its offset along the wall, and above the floor)`);
    points = o.points.map((p: unknown, k: number) => pt(p, `${ow} point ${k + 1}`) as P2);
    if (points.some((p) => p[0] < -1e-9 || p[1] < -1e-9)) throw new HouseError(`${ow}: points are [along, height] from the opening's offset and the floor: neither below 0`);
    if (selfCrossing(points)) throw new HouseError(`${ow}: its points' outline crosses itself`);
  } else if (has(o, 'points')) throw new HouseError(`${ow}: points are for shape: polygon`);
  return { shape, rise, points };
}

/** Puts a shape on an opening: its sill and head, and its outline (u along the wall's axis, z),
 *  counter-clockwise. toU: from metres along the wall from the opening's offset to u. */
function applyShape(op: Opening, sh: ShapeSpec, o: Record<string, any>, toU: (p: number) => number, d: FloorDefaults, ow: string): void {
  op.shape = sh.shape;
  let outline: P2[];
  if (sh.points) {
    outline = sh.points.map(([p, z]) => [round(toU(p), 4), round(z, 4)] as P2);
    let s2 = 0;
    for (let k = 0; k < outline.length; k++) { const p = outline[k], q = outline[(k + 1) % outline.length]; s2 += p[0] * q[1] - q[0] * p[1]; }
    if (s2 < 0) outline.reverse();
    op.sill = Math.min(...outline.map((p) => p[1]));
    op.head = Math.max(...outline.map((p) => p[1]));
  } else {
    op.sill = has(o, 'sill') ? num(o.sill, `${ow} sill`) : d.sill;
    op.head = has(o, 'head') ? num(o.head, `${ow} head`) : d.head;
    outline = outlineOf(sh.shape as 'round' | 'hex' | 'arch', op.a, op.b, op.sill, op.head, sh.rise);
  }
  if (!(op.head! - op.sill! > 0.05)) throw new HouseError(`${ow}: its head (${op.head}) must be above its sill (${op.sill})`);
  op.outline = outline;
}

function openings(w: Record<string, any>, where: string): unknown[] {
  if (!truthy(w.openings)) return [];
  if (!Array.isArray(w.openings)) throw new HouseError(`${where}: openings must be a list`);
  return w.openings;
}

/** A window's `covering` (#479), checked. */
function coveringSpec(o: Record<string, any>, ow: string, kind: Opening['kind']): Covering | null {
  const c = o.covering;
  if (c === undefined || c === null) return null;
  const at = `${ow} covering`;
  if (kind !== 'window') throw new HouseError(`${at}: only a window has a covering (a glazed door to the garden: type: window)`);
  if (has(o, 'shape') && o.shape !== null && o.shape !== 'rect') throw new HouseError(`${at}: a ${o.shape} window takes no covering (only a rectangular one)`);
  if (!isObj(c)) throw new HouseError(`${at}: a mapping {type, side, material, entity}`);
  for (const key of Object.keys(c)) if (!['type', 'side', 'material', 'entity'].includes(key)) throw new HouseError(`${at}: '${key}' is not a covering's key (type, side, material, entity)`);
  if (!['venetian', 'roller', 'curtain', 'shutter', 'pleated'].includes(c.type)) throw new HouseError(`${at}: type must be venetian, roller, curtain, shutter or pleated`);
  const out: Covering = { type: c.type };
  if (c.side !== undefined && c.side !== null) {
    if (c.side !== 'in' && c.side !== 'out') throw new HouseError(`${at}: side must be in or out`);
    if (c.type === 'curtain' && c.side === 'out') throw new HouseError(`${at}: a curtain hangs indoors (side: in)`);
    out.side = c.side;
  }
  if (c.material !== undefined && c.material !== null) {
    if (typeof c.material !== 'string' || !c.material.trim()) throw new HouseError(`${at}: material is a material id or "#rrggbb"`);
    out.material = c.material;
  }
  if (c.entity !== undefined && c.entity !== null) {
    if (typeof c.entity !== 'string' || !/^cover\.[a-z0-9_]+$/.test(c.entity)) throw new HouseError(`${at}: entity is a cover entity like cover.kitchen_blind, not ${JSON.stringify(c.entity)}`);
    out.entity = c.entity;
  }
  return out;
}

/** Where in the file each opening is: said on it (`src`) only in a wall with an opening that a part of the house names. */
const OPENING_SRC = new WeakMap<Opening, string>();
/** Where in the file an opening of a normalized house is ("ground.walls[3].openings[0]"). */
export const openingSrc = (op: Opening): string | undefined => op.src ?? OPENING_SRC.get(op);
/** The openings of a wall say their place in the file where a part names one of them, so that it can be left out (#935). */
function nameOpenings(floors: Floor[], parts: { refs: string[]; out?: string[] }[]): void {
  const walls = new Set(parts.flatMap((p) => [...p.refs, ...(p.out ?? [])]).flatMap((r) => /^(.*)\.openings\[\d+\]$/.exec(r)?.[1] ?? []));
  if (walls.size) for (const f of floors) for (const w of f.walls) if (walls.has(w.src)) for (const op of w.ops) op.src = OPENING_SRC.get(op);
}

const heatFail = (m: string): never => { throw new HouseError(m); };

function windowExtra(op: Opening, o: Record<string, any>, ow: string, styles?: StyleLib) {
  if (op.kind !== 'open') { const th = thermalOf(o, ow, heatFail, false); if (th) op.thermal = th; }   // its U-value (#591)
  const covering = coveringSpec(o, ow, op.kind);
  if (covering) op.covering = covering;
  if (op.kind === 'door' && o.style != null) op.style = styleIdOf(o);   // its transom is built with the wall
  if (o.style != null) styleDetail(op, lookupStyle(styleIdOf(o), styles));
  // a rectangular open passage may have a head: wall above it (#541)
  if (op.kind === 'open' && !has(o, 'shape') && has(o, 'head')) op.head = num(o.head, `${ow} head`);
  if (op.kind === 'door' && has(o, 'head')) op.head = num(o.head, `${ow} head`);   // its own head: the floor's is only the default (#533)
  if (op.kind !== 'window') return;
  for (const k of ['sill', 'head'] as const) if (has(o, k)) op[k] = num(o[k], `${ow} ${k}`);
  if (o.frame === false) op.frame = false;                 // the window itself is in an imported model
  if (o.style != null) op.style = styleIdOf(o);
}

/** Its window well (#890), with the usual measures for what the file leaves out. */
function windowWell(op: Opening, o: Record<string, any>, ow: string, src: string) {
  const why = wellProblem(o.window_well, op.kind);
  if (why) throw new HouseError(`${ow}: ${why}`);
  const well = wellOf(o.window_well, op.kind, src);
  if (well) op.window_well = well;
}

/** What the plan draws of a style's trims (#222): a window's sill board, a door's threshold, when its style sets them. */
function styleDetail(op: Opening, st: OpeningStyle | undefined) {
  if (st?.kind === 'window' && op.kind === 'window' && st.sill_board) op.sill_board = { depth: st.sill_board.depth ?? 0.35, overhang: st.sill_board.overhang ?? 0.03 };
  if (st?.kind === 'door' && op.kind === 'door' && st.threshold) op.threshold = { height: st.threshold.height ?? 0.02, ...(st.threshold.depth !== undefined ? { depth: st.threshold.depth } : {}) };
}

/** A style with two leaves or a sliding one (#357): the door says so, with its wall's thickness; a pocket
 *  door's opening notes which jamb the leaf goes into. */
function doorForm(op: Opening, o: Record<string, any>, styles: StyleLib | undefined, thick: number, atLow: boolean): { form?: Door['form']; thick?: number } {
  const st = o.style != null ? lookupStyle(styleIdOf(o), styles) : undefined;
  const form = st?.kind === 'door' ? formOf(st) : undefined;
  if (form === 'pocket') op.pocket = atLow ? 'a' : 'b';
  return form ? { form, thick: round(thick, 4), ...(st?.kind === 'door' && st.fold ? { fold: st.fold } : {}) } : {};
}

/** The stretch of a door's opening (lo..hi along the wall) its leaf hangs in: all of it, or what its style's side lights
 *  leave (#883). The opening keeps its width and the leaf narrows, never below SIDE_LIGHT_LEAF_MIN: then it is refused. */
function leafSpan(op: Opening, o: Record<string, any>, styles: StyleLib | undefined, lo: number, hi: number, hingeLow: boolean, ow: string): [number, number] {
  const st = o.style != null ? lookupStyle(styleIdOf(o), styles) : undefined, light = st?.kind === 'door' ? st.side_light : undefined;
  if (!light) return [lo, hi];
  const leaf = hi - lo - sideLightTakes(light);
  if (leaf < SIDE_LIGHT_LEAF_MIN - 1e-6) {
    throw new HouseError(`${ow}: with ${light.side === 'both' ? 'side lights on both sides' : 'a side light'} there is ${lenText(Math.max(0, leaf), 2)} left for the door, and it needs ${lenText(SIDE_LIGHT_LEAF_MIN, 2)}: make the opening ${lenText(sideLightNeeds(light), 2)} wide or more, or the side light narrower`);
  }
  const w = light.width ?? SIDE_LIGHT_WIDTH, bar = light.bar ?? SIDE_LIGHT_BAR;
  const a = light.side === 'both' || (light.side === 'hinge') === hingeLow, b = light.side === 'both' || !a;
  op.side_lights = { ...(a ? { a: w } : {}), ...(b ? { b: w } : {}), bar };
  return [a ? round(lo + w + bar, 4) : lo, b ? round(hi - w - bar, 4) : hi];
}

function doorCommon(dd: Record<string, any>, o: Record<string, any>, outer: boolean, width: number, d: FloorDefaults, ow: string, flId: string, i: number, j: number) {
  const entity = truthy(dd.entity) ? dd.entity : truthy(o.entity) ? o.entity : null;
  return {
    name: truthy(dd.name) ? String(dd.name) : truthy(o.name) ? String(o.name) : `Door ${flId} ${i + 1}.${j + 1}`,
    width,
    entity,
    swing: num(get(dd, 'swing', 80), `${ow} swing`),
    outer: truthy(get(dd, 'outer', outer)),
    material: get(dd, 'material', outer ? 'door' : 'door_inner'),
    glass: dd.glass ?? null,
    // a leaf not given a height keeps the floor's gap under the head: a door with its own head has a leaf as much higher or lower
    height: num(get(dd, 'height', has(o, 'head') && o.head !== null ? d.door_height - (d.head - num(o.head, `${ow} head`)) : d.door_height), `${ow} height`),
    open: num(get(dd, 'open', 0), `${ow} open`),
    ...(truthy(dd.lock) ? { lock: String(dd.lock) } : {}),
    ...(has(dd, 'lift') && dd.lift !== null ? { lift: num(dd.lift, `${ow} lift`) } : {}),   // an overhead door's own rise (#556)
    src: `${flId}.walls[${i}].openings[${j}]`,
    ...(o.style != null ? { style: styleIdOf(o) } : {}),
  };
}

/** A wall's finish per face: {side: material or "#rrggbb"}, the side n/s/e/w or left/right seen from
 *  `from` towards `to`. A face can also be a list: its material (a plain entry) and bands over it,
 *  `{material, z: [from, to], offset, width}` (heights above the floor; along the wall from `from`, as
 *  an opening). A property of the wall, never a part of its own. */
export function finish(w: Record<string, any>, a: number[], b: number[], horiz: boolean, where: string): Partial<Record<Side, string>> {
  return finishAndBands(w, a, b, horiz, where).finish;
}

type FinishOut = { finish: Partial<Record<Side, string>>; bands: Partial<Record<Side, FinishBand[]>> };

/** One face's value: its material (or none) and its bands, `along(off, width)` giving [a, b] on the wall's axis. */
function faceValue(v: unknown, where: string, along: (off: number | null, end: number | null) => [number | undefined, number | undefined]): [string | null, FinishBand[]] {
  if (v === null || v === undefined) return [null, []];
  if (!Array.isArray(v)) return [String(v).trim() ? String(v) : null, []];
  let base: string | null = null;
  const bands: FinishBand[] = [];
  v.forEach((e, k) => {
    const at = `${where}[${k}]`;
    if (typeof e === 'string') { if (e.trim()) base = e; return; }
    if (!isObj(e)) throw new HouseError(`${at}: a band is {material, z: [from, to], offset, width} (or a plain material for the whole face)`);
    for (const key of Object.keys(e)) if (!['material', 'z', 'offset', 'width'].includes(key)) throw new HouseError(`${at}: '${key}' is not a band's key (material, z, offset, width)`);
    if (typeof e.material !== 'string' || !e.material.trim()) throw new HouseError(`${at}: a band needs a material (an id or "#rrggbb")`);
    const band: FinishBand = { material: e.material };
    if (has(e, 'z')) {
      const [z0, z1] = pt(e.z, `${at} z`);
      if (!(z1 > z0)) throw new HouseError(`${at}: z is [from, to] above the floor, from below to (got ${JSON.stringify(e.z)})`);
      band.z0 = z0;
      band.z1 = z1;
    }
    if (has(e, 'offset') || has(e, 'width')) {
      // `offset` alone runs to the wall's end; `width` alone from its start (past an extended end too)
      const off = has(e, 'offset') ? num(e.offset, `${at} offset`) : null;
      const width = has(e, 'width') ? num(e.width, `${at} width`) : null;
      if ((off !== null && off < 0) || (width !== null && width <= 0)) throw new HouseError(`${at}: offset must be 0 or more and width more than 0`);
      const [p, q] = along(off, width === null ? null : (off ?? 0) + width);
      if (p !== undefined) band.a = round(p, 4);
      if (q !== undefined) band.b = round(q, 4);
    }
    bands.push(band);
  });
  return [base, bands];
}

function finishAndBands(w: Record<string, any>, a: number[], b: number[], horiz: boolean, where: string): FinishOut {
  const f = w.finish;
  if (!isObj(f)) throw new HouseError(`${where}: finish must be a mapping of a side (n, s, e, w, left, right) to a material or colour`);
  const fwd = horiz ? b[0] - a[0] > 0 : b[1] - a[1] > 0;
  const lr: Record<string, Side> = {
    left: horiz ? (fwd ? 'n' : 's') : (fwd ? 'w' : 'e'),
    right: horiz ? (fwd ? 's' : 'n') : (fwd ? 'e' : 'w'),
  };
  const axis = horiz ? 0 : 1;
  const A = a[axis], sign = fwd ? 1 : -1;
  // from `from` along the wall: off .. end metres, as [low, high] on the axis
  const along = (off: number | null, end: number | null): [number | undefined, number | undefined] => {
    const p = off === null ? undefined : A + sign * off, q = end === null ? undefined : A + sign * end;
    return sign > 0 ? [p, q] : [q, p];
  };
  const out: FinishOut = { finish: {}, bands: {} };
  for (const [k, v] of Object.entries(f)) {
    const side = (lr[k] ?? k) as Side;
    if (!SIDES.includes(side) || (side === 'n' || side === 's') !== horiz) {
      throw new HouseError(`${where}: finish side '${k}': a wall running ${horiz ? 'east-west' : 'north-south'} has the sides ${horiz ? 'n/s (left/right)' : 'e/w (left/right)'}`);
    }
    const [base, bands] = faceValue(v, `${where} finish ${k}`, along);
    if (base) out.finish[side] = base;
    if (bands.length) out.bands[side] = bands;
  }
  return out;
}

/** An inner wall's own height (#888), when it stops below the ceiling. Its doors, windows and shaped holes must fit under
 *  its top; a plain passage goes through it. An outer wall takes none (wallHeightWarnings says so). */
function heightOf(w: Record<string, any>, outer: boolean, d: FloorDefaults, ops: Opening[], where: string): { height?: number } {
  if (w.height === undefined || w.height === null) return {};
  const h = num(w.height, `${where} height`);
  if (!(h >= LEAST_WALL_HEIGHT - 1e-9)) throw new HouseError(`${where}: height must be at least ${lenRaw(LEAST_WALL_HEIGHT)} (leave it out for a wall up to the ceiling)`);
  if (outer || h >= num(d.height, `${where} height`) - 1e-6) return {};
  for (const op of ops) {
    if (op.kind === 'open' && !op.shape) continue;
    const head = num(op.head ?? d.head, `${where} head`);
    if (head > h + 1e-6) throw new HouseError(`${where}: its ${op.kind === 'open' ? 'opening' : op.kind} reaches ${lenRaw(head)} and does not fit under the wall's top at ${lenRaw(h)}`);
  }
  return { height: round(h, 4) };
}

/** Warnings for a height written on an outer wall, which goes up to the ceiling whatever it says (#888). */
function wallHeightWarnings(floors: unknown): string[] {
  return (Array.isArray(floors) ? floors : []).flatMap((f: any) => (Array.isArray(f?.walls) ? f.walls : []).flatMap((w: any, i: number) =>
    (isObj(w) && has(w, 'height') && w.height !== null && truthy(w.outer) ? [`${f.id}.walls[${i}]: height is for inner walls: an outer wall goes up to the ceiling (its façade's top is \`top\`)`] : [])));
}

function wall(w0: unknown, i: number, flId: string, d: FloorDefaults, styles?: StyleLib): [Wall, Door[]] {
  const where = `floor ${flId}, wall ${i + 1}`;
  let w: Record<string, any>;
  if (Array.isArray(w0)) w = { from: w0.slice(0, 2), to: w0.slice(2, 4) };
  else if (isObj(w0)) w = w0;
  else throw new HouseError(`${where}: a wall is {from, to, ...} or [x0, y0, x1, y1]`);
  const a = pt(w.from, `${where} from`);
  const b = pt(w.to, `${where} to`);
  const arc = wallArcOf(w, a, b, d, where);
  if (arc || (Math.abs(a[0] - b[0]) > 1e-6 && Math.abs(a[1] - b[1]) > 1e-6)) return diagonalWall(w, i, flId, d, a, b, where, styles, arc);
  const horiz = Math.abs(a[1] - b[1]) < 1e-6;
  const outer = truthy(get(w, 'outer', false));
  const t = thicknessSane(num(get(w, 'thickness', d[thicknessKey(outer)]), `${where} thickness`), where);
  const ext = truthy(get(w, 'extend', true)) ? t / 2 : 0;          // walls run on by half their thickness, so corners close
  let r: number[];
  if (horiz) {
    const [x0, x1] = [a[0], b[0]].sort((p, q) => p - q);
    r = [x0 - ext, a[1] - t / 2, x1 + ext, a[1] + t / 2];
  } else {
    const [y0, y1] = [a[1], b[1]].sort((p, q) => p - q);
    r = [a[0] - t / 2, y0 - ext, a[0] + t / 2, y1 + ext];
  }
  const axis = horiz ? 0 : 1;
  const sign = b[axis] >= a[axis] ? 1 : -1;
  const ops: Opening[] = [];
  const doors: Door[] = [];
  openings(w, where).forEach((o: any, j: number) => {
    const ow = `${where}, opening ${j + 1}`;
    const { kind, width: w0, off: given } = opening(o, ow, d, styles, `${flId}.walls[${i}].openings[${j}]`);
    const sh = shapeSpec(o, ow, kind);
    const length = Math.abs(b[axis] - a[axis]);
    const { width, off } = fitted(sh?.points ? Math.max(...sh.points.map((p) => p[0])) : w0, given, length, length + t, !!sh?.points, ow);
    const lo = sign > 0 ? a[axis] + off : a[axis] - off - width;
    const hi = lo + width;
    openingSane(width, ow);
    const op: Opening = { a: round(lo, 4), b: round(hi, 4), kind };
    windowExtra(op, o, ow, styles);
    windowWell(op, o, ow, `${flId}.walls[${i}].openings[${j}]`);
    if (sh) applyShape(op, sh, o, (p) => (sign > 0 ? a[axis] + off + p : a[axis] - off - p), d, ow);
    if (kind === 'window' && truthy(o.entity)) op.entity = String(o.entity);
    ops.push(op);
    OPENING_SRC.set(op, `${flId}.walls[${i}].openings[${j}]`);
    if (kind === 'door' && truthy(get(o, 'leaf', true))) {
      const dd: Record<string, any> = isObj(o.door) ? o.door : {};
      const hingeEnd = get(dd, 'hinge', 'start');
      const [l0, l1] = leafSpan(op, o, styles, lo, hi, (hingeEnd === 'start') === sign > 0, ow);   // beside its side lights (#883)
      const [near, far] = sign > 0 ? [l0, l1] : [l1, l0];         // the opening's end nearer the wall's `from` point, and the other
      const hu = hingeEnd === 'start' ? near : far;
      const fu = hingeEnd === 'start' ? far : near;
      const c = horiz ? a[1] : a[0];
      let opens = dd.opens;
      if (opens === undefined || opens === null) opens = horiz ? 'n' : 'e';
      if (!(opens in DIRS) || (horiz && 'ew'.includes(opens)) || (!horiz && 'ns'.includes(opens))) {
        throw new HouseError(`${ow}: opens must be ${horiz ? 'n or s' : 'e or w'} for this wall`);
      }
      doors.push({
        ...doorCommon(dd, o, outer, op.side_lights ? round(l1 - l0, 4) : width, d, ow, flId, i, j),
        ...doorForm(op, o, styles, t, hu === l0),
        hinge: horiz ? [hu, c] : [c, hu],
        free: horiz ? [fu, c] : [c, fu],
        opens,
      });
    }
  });
  const out: Wall = {
    rect: r.map((v) => round(v, 4)) as Rect,
    horiz,
    ops: ops.sort((p, q) => p.a - q.a),
    outer,
    material: get(w, 'material', WALL_MATERIAL),
    facade: w.facade ?? null,
    plinth: w.plinth ?? null,
    top: w.top ?? null,
    ...heightOf(w, outer, d, ops, where),
    src: `${flId}.walls[${i}]`,
    line: [[round(a[0], 4), round(a[1], 4)], [round(b[0], 4), round(b[1], 4)], round(t, 4)],   // the centre line (wall editing)
  };
  if (truthy(w.finish)) {
    const fb = finishAndBands(w, a, b, horiz, where);
    out.finish = fb.finish;
    if (Object.keys(fb.bands).length) out.bands = fb.bands;
  }
  if (truthy(w.out)) out.out = w.out;
  const th = thermalOf(w, where, heatFail);   // its U-value (#591)
  if (th) out.thermal = th;
  const rm = radioMaterialOf(w.radio, where, heatFail);   // its radio attenuation (#589)
  if (rm !== undefined) out.radio = rm;
  return [out, doors];
}

/** A curved wall's arc (#476): `bulge`, the arc's middle off the straight line from `from` to `to` (metres,
 *  positive to the left looking along it). A sagitta in metres, not DXF's bulge (the tangent of a quarter of
 *  the angle): it reads off a drawing, stays put when the ends move, and is 0 for a straight wall. At most half
 *  the chord: a half circle (two make a round room). Null or 0: a straight wall. */
function wallArcOf(w: Record<string, any>, a: number[], b: number[], d: FloorDefaults, where: string): WallArc | undefined {
  if (!has(w, 'bulge') || w.bulge === null) return undefined;
  const bulge = num(w.bulge, `${where} bulge`);
  if (!Number.isFinite(bulge)) throw new HouseError(`${where}: bulge must be a number of metres`);
  if (Math.abs(bulge) < 1e-6) return undefined;
  const c = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (c < 1e-6) throw new HouseError(`${where}: a curved wall needs from and to apart`);
  if (Math.abs(bulge) > c / 2 + 1e-9) {
    throw new HouseError(`${where}: bulge ${bulge} is more than half the distance from \`from\` to \`to\` (${(c / 2).toFixed(3)} m, a half circle); split it into two curved walls`);
  }
  const outer = truthy(get(w, 'outer', false));
  const t = thicknessSane(num(get(w, 'thickness', d[thicknessKey(outer)]), `${where} thickness`), where);
  const arc = arcOf(a as P2, b as P2, bulge);
  if (arc.radius - t / 2 < 0.05) throw new HouseError(`${where}: bulge ${bulge} curves the wall tighter than its thickness allows (radius ${arc.radius.toFixed(3)} m)`);
  return { bulge, radius: round(arc.radius, 6), centre: [round(arc.centre[0], 6), round(arc.centre[1], 6)], start: round(arc.start, 6), sweep: round(arc.sweep, 6), length: round(arc.length, 6) };
}

/** A wall at an angle: built along its own axis (local x from `from`, 0 .. length) and turned into
 *  place. Its rect is the bounding box. A curved wall (`arc`) is one too, along its chord, with its
 *  openings along the arc. */
function diagonalWall(w: Record<string, any>, i: number, flId: string, d: FloorDefaults, a: number[], b: number[], where: string, styles?: StyleLib, arc?: WallArc): [Wall, Door[]] {
  const outer = truthy(get(w, 'outer', false));
  const t = thicknessSane(num(get(w, 'thickness', d[thicknessKey(outer)]), `${where} thickness`), where);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const ux = dx / length;
  const uy = dy / length;
  const nx = -uy;                                                 // the wall's left side (local +y)
  const ny = ux;
  const corners: P2[] = [];
  if (arc) for (const v of [-t / 2, t / 2]) corners.push(...arcPolyline(arc, -t / 2, arc.length + t / 2, v, 0.002));
  else for (const s of [0, length]) for (const v of [-t / 2, t / 2]) corners.push([a[0] + ux * s + nx * v, a[1] + uy * s + ny * v]);
  const along = arc ? arc.length : length;
  const r = [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))];
  const ops: Opening[] = [];
  const doors: Door[] = [];
  openings(w, where).forEach((o: any, j: number) => {
    const ow = `${where}, opening ${j + 1}`;
    const { kind, width: w0, off: given } = opening(o, ow, d, styles, `${flId}.walls[${i}].openings[${j}]`);
    const sh = shapeSpec(o, ow, kind);
    const { width, off } = fitted(sh?.points ? Math.max(...sh.points.map((p) => p[0])) : w0, given, along, along, !!sh?.points, `${ow}${arc ? ' (along its arc)' : ''}`);
    const lo = off;
    const hi = lo + width;
    openingSane(width, ow);
    const op: Opening = { a: round(lo, 4), b: round(hi, 4), kind };
    windowExtra(op, o, ow, styles);
    windowWell(op, o, ow, `${flId}.walls[${i}].openings[${j}]`);
    if (sh) applyShape(op, sh, o, (p) => off + p, d, ow);
    if (kind === 'window' && truthy(o.entity)) op.entity = String(o.entity);
    ops.push(op);
    OPENING_SRC.set(op, `${flId}.walls[${i}].openings[${j}]`);
    if (kind === 'door' && truthy(get(o, 'leaf', true))) {
      const dd: Record<string, any> = isObj(o.door) ? o.door : {};
      const atStart = get(dd, 'hinge', 'start') === 'start', [l0, l1] = leafSpan(op, o, styles, lo, hi, atStart, ow);   // beside its side lights (#883)
      const [hu, fu] = atStart ? [l0, l1] : [l1, l0];
      const at = (u: number): P2 => {
        const p = arc ? arcPoint(arc, u) : [a[0] + ux * u, a[1] + uy * u];
        return [round(p[0], 4), round(p[1], 4)];
      };
      const opens = get(dd, 'opens', 'left');
      let vx: number;
      let vy: number;
      // a door in a curved wall hangs on the chord across its opening: its left is that chord's
      const [lx, ly] = arc ? (() => { const p = arcPoint(arc, lo), q = arcPoint(arc, hi), l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l]; })() : [nx, ny];
      if (opens === 'left' || opens === 'right') [vx, vy] = opens === 'left' ? [lx, ly] : [-lx, -ly];
      else if (opens in DIRS) [vx, vy] = DIRS[opens as Side];
      else throw new HouseError(`${ow}: opens must be left or right (seen from \`from\` towards \`to\`), or n/s/e/w`);
      if (Math.abs(vx * lx + vy * ly) < 0.2) throw new HouseError(`${ow}: opens '${opens}' runs along the wall`);
      doors.push({
        ...doorCommon(dd, o, outer, op.side_lights ? round(l1 - l0, 4) : width, d, ow, flId, i, j),
        ...doorForm(op, o, styles, t, hu === l0),
        hinge: at(hu),
        free: at(fu),
        opens_vec: [vx, vy],
        opens: 'n',
      });
    }
  });
  return [{
    rect: r.map((v) => round(v, 4)) as Rect,
    horiz: true,
    ops: ops.sort((p, q) => p.a - q.a),
    outer,
    material: get(w, 'material', WALL_MATERIAL),
    facade: w.facade ?? null,
    plinth: w.plinth ?? null,
    top: w.top ?? null,
    ...heightOf(w, outer, d, ops, where),
    src: `${flId}.walls[${i}]`,
    angle: round(ang, 4),
    origin: [a[0], a[1]],
    length: round(length, 4),
    thickness: t,
    ...(arc ? { arc } : {}),
    ...(truthy(w.finish) ? (() => {
      const fb = finishAngled(w, where);
      return Object.keys(fb.bands).length ? { finish: fb.finish, bands: fb.bands } : { finish: fb.finish };
    })() : {}),
    ...(truthy(w.out) ? { out: w.out } : {}),
    ...((th) => (th ? { thermal: th } : {}))(thermalOf(w, where, heatFail)),   // its U-value (#591)
    ...((rm) => (rm !== undefined ? { radio: rm } : {}))(radioMaterialOf(w.radio, where, heatFail)),   // its radio attenuation (#589)
  }, doors];
}

/** An angled wall's finish: ha-home-studio ignores it; here left/right are kept as they are (n/s/e/w too).
 *  Bands' offsets are along the wall from `from` (its own axis). */
function finishAngled(w: Record<string, any>, where: string): { finish: Partial<Record<Side, string>>; bands: Partial<Record<Side, FinishBand[]>> } {
  if (!isObj(w.finish)) throw new HouseError(`${where}: finish must be a mapping of a side (n, s, e, w, left, right) to a material or colour`);
  const out: Record<string, string> = {}, bands: Record<string, FinishBand[]> = {};
  const along = (off: number | null, end: number | null): [number | undefined, number | undefined] => [off ?? undefined, end ?? undefined];
  for (const [k, v] of Object.entries(w.finish)) {
    const [base, bs] = faceValue(v, `${where} finish ${k}`, along);
    if (base) out[k] = base;
    if (bs.length) bands[k] = bs;
  }
  return { finish: out as Partial<Record<Side, string>>, bands: bands as Partial<Record<Side, FinishBand[]>> };
}

function room(r: any, i: number, flId: string): Room {
  if (!isObj(r) || !has(r, 'key') || (!has(r, 'rects') && !has(r, 'points'))) {
    throw new HouseError(`floor ${flId}, room ${i + 1} needs key and rects (or points)`);
  }
  let rr: Record<string, any> = r;
  if (truthy(r.points)) {                                       // an outline: counter-clockwise, its bounding box as the rect
    if (!Array.isArray(r.points)) throw new HouseError(`floor ${flId}, room ${r.key}: points must be a list of [x, y]`);
    const pts: P2[] = r.points.map((p: any, k: number) => pt(p, `floor ${flId}, room ${r.key} point ${k + 1}`) as P2);
    let area = 0;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      const q = pts[(k + 1) % pts.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    if (area < 0) pts.reverse();
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    rr = { ...r, points: pts, rects: [[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]] };
  }
  if (!Array.isArray(rr.rects)) throw new HouseError(`floor ${flId}, room ${r.key}: rects must be a list of [x0, y0, x1, y1]`);
  if (has(rr, 'buildup')) {                                    // its own build-up (#37); null: the floor's
    const { buildup, ...rest } = rr;
    rr = buildup === null ? rest : { ...rest, buildup: buildupOf(buildup, `${flId}.rooms[${i}].buildup`, (m) => { throw new HouseError(m); }) };
  }
  if (has(rr, 'ceiling')) {                                    // its ceiling's material (#892); null: the plain one
    if (rr.ceiling !== null && (typeof rr.ceiling !== 'string' || !rr.ceiling.trim())) throw new HouseError(`floor ${flId}, room ${r.key}: ceiling is a material id or "#rrggbb" (the ceiling's height and slope belong to the floor)`);
    if (rr.ceiling === null) { const { ceiling: _c, ...rest } = rr; rr = rest; }
  }
  if (has(rr, 'counts_as')) {                                  // in the area totals (#882); null: worked out
    const { counts_as, ...rest } = rr;
    if (counts_as !== null && !['living', 'secondary', 'none'].includes(counts_as)) throw new HouseError(`floor ${flId}, room ${r.key}: counts_as must be living, secondary or none`);
    rr = counts_as === null ? rest : { ...rest, counts_as };
  }
  if (has(rr, 'id')) { const { id: _id, ...rest } = rr; rr = rest; }   // a durable reference (D5), never part of the build
  return {
    ...rr,
    key: String(rr.key),
    rects: rr.rects.map((x: unknown) => rect(x, `floor ${flId}, room ${rr.key}`)),
    name: truthy(rr.name) ? String(rr.name) : capitalize(String(rr.key).replace(/_/g, ' ')),
    src: `${flId}.rooms[${i}]`,
  } as Room;
}

/** A room by a curved wall (#476): an edge of its outline (points, or a lone rect) that runs along the
 *  wall's chord, its ends by the wall's ends, takes the wall's arc at the same distance off its centre line,
 *  so its outline, area, floor and ceiling follow the curve. So does one that ends part-way along the chord,
 *  where another wall meets the curve (#542). Not where a
 *  straight wall stands on the chord too: the room ends at that one. The file keeps the straight edge. */
function roomArcs(r: Room, walls: Wall[]): Room {
  const straight = walls.filter((w) => !w.arc).map((w) => wallEnds(w).map(([p]) => p));
  const closed = (w: Wall) => straight.some(([a, b]) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    return [w.origin!, arcPoint(w.arc!, w.arc!.length)].every((c) => {
      const x = c[0] - a[0], y = c[1] - a[1], s = x * u[0] + y * u[1];
      return Math.abs(y * u[0] - x * u[1]) < 0.1 && s > -0.2 && s < l + 0.2;
    });
  });
  const curved = walls.filter((w) => w.arc && !closed(w));
  if (!curved.length || (!r.points && r.rects.length !== 1)) return r;
  const src: P2[] = (r.points && tidyOutline(r.points)) ?? (([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[])(r.rects[0]);
  const corners = [...src], between: P2[][] = [], n = src.length;
  const used = new Set<Wall>();
  for (let k = 0; k < n; k++) {
    const p = src[k], q = src[(k + 1) % n], runs: P2[] = [];
    between.push(runs);
    // every curved wall along this edge, in order along it (a wall already taken by another edge last: two
    // half circles on one chord make a round room)
    const hits = curved.map((w) => {
      const arc = w.arc!, from = w.origin!, to = arcPoint(arc, arc.length);
      const run = edgeAlongArc(arc, from, to, p, q, src[(k + n - 1) % n], src[(k + 2) % n], (w.thickness ?? 0.12) / 2 + 0.05);
      const s = run ? Math.min(...[from, to].map((c) => (c[0] - p[0]) * (q[0] - p[0]) + (c[1] - p[1]) * (q[1] - p[1]))) : 0;
      return { w, run, s };
    }).filter((h) => h.run);
    const fresh = hits.filter((h) => !used.has(h.w));
    const take = (fresh.length ? fresh : hits).sort((a, b) => a.s - b.s);
    const seen: Wall[] = [];
    for (const h of take) {
      if (seen.some((o) => o.origin![0] === h.w.origin![0] && o.origin![1] === h.w.origin![1] && o.length === h.w.length)) continue;   // one of two on the same chord
      if (seen.length && Math.abs(h.s - take[0].s) < 1e-6) continue;
      seen.push(h.w); used.add(h.w);
      const at = (m: P2): P2 => [round(m[0], 4), round(m[1], 4)];
      runs.push(...h.run!.pts.map(at));
      if (h.run!.p) corners[k] = at(h.run!.p);
      if (h.run!.q) corners[(k + 1) % n] = at(h.run!.q);
    }
  }
  if (!used.size) return r;
  const out = corners.flatMap((c, k) => [c, ...between[k]]);
  let area = 0;
  for (let k = 0; k < out.length; k++) { const p = out[k], q = out[(k + 1) % out.length]; area += p[0] * q[1] - q[0] * p[1]; }
  if (area < 0) out.reverse();
  const xs = out.map((p) => p[0]), ys = out.map((p) => p[1]);
  return { ...r, points: out, rects: [[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]], arcs: true };
}

/** A stair named by its `id` or its place ("ground.stairs[0]"), and its floor (#764). */
export function stairNamed(floors: readonly Floor[], ref: string): { fl: Floor; st: Stair } | null {
  for (const fl of floors) for (const st of fl.stairs) if ((st as { id?: string }).id === ref) return { fl, st };
  for (const fl of floors) for (const st of fl.stairs) if (st.src === ref) return { fl, st };
  return null;
}

function stair(s: any, i: number, flId: string): Stair {
  const where = `floor ${flId}, stairs ${i + 1}`;
  if (!isObj(s)) throw new HouseError(`${where}: stairs are {rect, up, rise, steps}`);
  const up = get(s, 'up', 'n');
  if (!SIDES.includes(up)) throw new HouseError(`${where}: up must be n, s, e or w`);
  const out = { ...s, rect: rect(s.rect, `${where} rect`), up, src: `${flId}.stairs[${i}]` } as Stair;
  // where it starts (a landing, a half level), its shape and landings: only the keys given
  if (has(s, 'z')) out.z = num(s.z, `${where} z`);
  for (const k of ['rise', 'width', 'landing'] as const) {
    if (has(s, k)) {
      out[k] = num(s[k], `${where} ${k}`);
      if (!(out[k]! > 0)) throw new HouseError(`${where}: ${k} must be more than 0`);
    }
  }
  if (has(s, 'railing') && s.railing !== null) {
    if (!['left', 'right', 'both', 'none'].includes(s.railing)) throw new HouseError(`${where}: railing must be left, right, both or none (left and right as you walk up)`);
    out.railing = s.railing;
  } else delete out.railing;
  if (has(s, 'railing_material') && s.railing_material !== null) {
    if (typeof s.railing_material !== 'string' || !s.railing_material) throw new HouseError(`${where}: railing_material must be a material id or "#rrggbb"`);
    if (out.railing === undefined || out.railing === 'none') throw new HouseError(`${where}: railing_material is for a stair with a railing (railing: left, right or both)`);
    out.railing_material = s.railing_material;
  } else delete out.railing_material;
  if (has(s, 'under') && s.under !== null) {
    if (s.under !== 'solid' && !(typeof s.under === 'number' && s.under > 0)) throw new HouseError(`${where}: under must be solid or a depth in metres (more than 0)`);
    out.under = s.under;
  } else delete out.under;
  if (has(s, 'under_material') && s.under_material !== null) {
    if (typeof s.under_material !== 'string' || !s.under_material) throw new HouseError(`${where}: under_material must be a material id or "#rrggbb"`);
    if (out.under === undefined) throw new HouseError(`${where}: under_material is for a stair with something under it (under: solid or a depth)`);
    out.under_material = s.under_material;
  } else delete out.under_material;
  // the opening it leaves in the floor above, and its balustrade (geom/stairwell.ts)
  for (const k of ['well', 'well_rail'] as const) {
    if (has(s, k) && s[k] !== null) {
      if (typeof s[k] !== 'boolean') throw new HouseError(`${where}: ${k} must be true or false`);
      out[k] = s[k];
    } else delete out[k];
  }
  if (has(s, 'well_rail_height') && s.well_rail_height !== null) {
    out.well_rail_height = num(s.well_rail_height, `${where} well_rail_height`);
    if (!(out.well_rail_height > 0 && out.well_rail_height <= 3)) throw new HouseError(`${where}: well_rail_height must be a height in metres, up to 3`);
  } else delete out.well_rail_height;
  if (has(s, 'well_rail_material') && s.well_rail_material !== null) {
    if (typeof s.well_rail_material !== 'string' || !s.well_rail_material) throw new HouseError(`${where}: well_rail_material must be a material id or "#rrggbb"`);
    out.well_rail_material = s.well_rail_material;
  } else delete out.well_rail_material;
  const shape = get(s, 'shape', 'straight');
  if (!['straight', 'l', 'u', 'spiral'].includes(shape)) throw new HouseError(`${where}: shape must be straight, l, u or spiral`);
  wedgeKeys(s, out, shape, where);
  if (shape === 'spiral') return spiral(s, out, where);
  const least = shape === 'straight' && !has(s, 'landing') ? 1 : 2 + (out.winders ?? 0);   // a single step up onto a deck (#793); wedge steps with one more each side
  if (has(s, 'steps') && !(Number.isInteger(s.steps) && s.steps >= least)) throw new HouseError(`${where}: steps must be a whole number, ${least} or more`);
  if (has(s, 'shape')) out.shape = shape;
  if (has(s, 'turn')) {
    if (s.turn !== 'left' && s.turn !== 'right') throw new HouseError(`${where}: turn must be left or right (the way it turns going up)`);
    if (shape === 'straight') throw new HouseError(`${where}: turn is for a stair that turns (shape: l, u or spiral)`);
  } else if (shape !== 'straight') throw new HouseError(`${where}: an ${shape} stair needs turn: left or right (the way it turns going up)`);
  if (has(s, 'width') && shape === 'straight') throw new HouseError(`${where}: width is for an l or u stair; a straight stair is as wide as its rect`);
  const [x0, y0, x1, y1] = out.rect;
  const along = up === 'n' || up === 's' ? y1 - y0 : x1 - x0, across = up === 'n' || up === 's' ? x1 - x0 : y1 - y0;
  if (shape !== 'straight') {
    const w = out.width ?? (shape === 'l' ? Math.min(across, along) / 2 : across / 2);
    if (w > across + 1e-6 || (shape === 'u' && 2 * w > across + 1e-6)) throw new HouseError(`${where}: its flights (${lenRaw(w)} wide) do not fit across its rect (${lenText(across, 2)})`);
    const land = shape === 'u' ? (out.landing ?? w) : w;
    if (out.winders) {          // the wedge steps may begin at the foot, or end at the top: no flight there
      if (along - w < -1e-6) throw new HouseError(`${where}: no room for the turn (${lenText(along, 2)} along, its flights ${lenRaw(w)} wide)`);
      if (has(s, 'landing')) throw new HouseError(`${where}: a stair with wedge steps has no landing: leave landing out (or winders)`);
    } else if (along - land < 0.5) throw new HouseError(`${where}: no room for a flight before the landing (${lenText(along, 2)} along, landing ${lenText(land, 2)})`);
    if (shape === 'l' && !out.winders && across - w < 0.5) throw new HouseError(`${where}: no room for the flight after the turn (${lenText(across, 2)} across, ${lenRaw(w)} used by the first flight)`);
    if (shape === 'l' && has(s, 'landing')) throw new HouseError(`${where}: an l stair's landing is the corner, as wide as its flights: leave landing out`);
  } else if (out.landing !== undefined && along - out.landing < 1.0) {
    throw new HouseError(`${where}: a ${lenRaw(out.landing)} landing leaves less than 1 m for the flights (${lenText(along, 2)} along)`);
  }
  if (has(s, 'flights') && s.flights !== null) {
    const n = shape === 'straight' && out.landing === undefined ? 1 : 2;
    if (!Array.isArray(s.flights) || s.flights.length !== n) throw new HouseError(`${where}: flights is a list of ${n} step count${n > 1 ? 's' : ''}, one per flight (got ${Array.isArray(s.flights) ? s.flights.length : 'no list'})`);
    if (!s.flights.every((c: unknown) => Number.isInteger(c) && (c as number) >= (out.winders ? 0 : 1))) throw new HouseError(`${where}: each of flights is a whole number of steps, 1 or more`);
    const sum = s.flights.reduce((a: number, c: number) => a + c, 0);
    if (sum < 2) throw new HouseError(`${where}: flights add up to ${sum} steps, 2 or more`);
    const all = sum + (out.winders ?? 0);
    if (has(s, 'steps') && s.steps !== all) throw new HouseError(`${where}: steps (${s.steps}) is not the flights' total (${all}${out.winders ? `, ${out.winders} of them wedge steps` : ''}): leave steps out`);
    out.flights = s.flights.slice();
  } else delete out.flights;
  return out;
}

/** The keys of wedge steps (#875) and of a spiral stair (#876), each only on the shape it is for. */
function wedgeKeys(s: any, out: Stair, shape: string, where: string): void {
  const given = (k: string) => has(s, k) && s[k] !== null;
  delete out.winders; delete out.degrees; delete out.pole; delete out.well_shape;
  if (given('winders')) {
    if (shape !== 'l' && shape !== 'u') throw new HouseError(`${where}: winders is for an l or u stair (a spiral stair is wedge steps all the way)`);
    const [lo, hi] = shape === 'l' ? [2, 6] : [4, 12];
    if (!Number.isInteger(s.winders) || s.winders < lo || s.winders > hi) throw new HouseError(`${where}: winders is how many wedge steps it turns on, a whole number, ${lo} to ${hi} for an ${shape} stair`);
    if (shape === 'u' && s.winders % 2) throw new HouseError(`${where}: winders is an even number on a u stair, half of them in each corner (got ${s.winders})`);
    out.winders = s.winders;
  }
  for (const k of ['degrees', 'pole', 'well_shape'] as const) if (given(k) && shape !== 'spiral') throw new HouseError(`${where}: ${k} is for a spiral stair (shape: spiral)`);
}

/** A spiral stair: its rect is the square round it, so it is placed, moved and measured like any stair. */
function spiral(s: any, out: Stair, where: string): Stair {
  const [x0, y0, x1, y1] = out.rect, d = Math.min(x1 - x0, y1 - y0);
  out.shape = 'spiral';
  if (Math.abs(x1 - x0 - (y1 - y0)) > 0.002) throw new HouseError(`${where}: a spiral stair is round: its rect must be a square (it is ${lenText(x1 - x0, 2)} by ${lenText(y1 - y0, 2)})`);
  if (s.turn !== 'left' && s.turn !== 'right') throw new HouseError(`${where}: a spiral stair needs turn: left or right (the way it turns going up)`);
  for (const k of ['width', 'landing', 'flights'] as const) if (has(s, k) && s[k] !== null) throw new HouseError(`${where}: ${k} is not for a spiral stair (its rect gives the diameter, steps the number of steps)`);
  delete out.width; delete out.landing; delete out.flights;
  if (has(s, 'pole') && s.pole !== null) out.pole = num(s.pole, `${where} pole`);
  const pole = out.pole ?? SPIRAL_POLE;
  if (!(pole >= 0.02 && pole <= 1)) throw new HouseError(`${where}: pole is the pole's diameter in metres, 0.02 to 1`);
  if ((d - pole) / 2 < 0.4 - 1e-6) throw new HouseError(`${where}: a spiral stair needs steps at least 0.4 m wide: ${lenText(d, 2)} across with a ${lenRaw(pole)} pole leaves ${lenText((d - pole) / 2, 2)}`);
  if (has(s, 'degrees') && s.degrees !== null) {
    out.degrees = num(s.degrees, `${where} degrees`);
    if (!(out.degrees >= 90 && out.degrees <= 1080)) throw new HouseError(`${where}: degrees is how far the spiral turns, 90 to 1080 (once round is 360)`);
  }
  if (has(s, 'steps') && !(Number.isInteger(s.steps) && s.steps >= 3)) throw new HouseError(`${where}: steps must be a whole number, 3 or more`);
  if (out.under === 'solid' && (out.degrees ?? SPIRAL_DEGREES) > 360) throw new HouseError(`${where}: a spiral that turns more than once cannot be solid under the steps: the filling would block the turn below`);
  const inner = s.turn;
  if (out.railing === inner) throw new HouseError(`${where}: a spiral stair's railing is on its outer edge: ${inner === 'left' ? 'right' : 'left'} (the pole is on the ${inner})`);
  if (has(s, 'well_shape') && s.well_shape !== null) {
    if (s.well_shape !== 'round' && s.well_shape !== 'square') throw new HouseError(`${where}: well_shape must be round or square`);
    out.well_shape = s.well_shape;
  }
  return out;
}

/** A floor's plan image (#224): checked here so a path can never leave the house's folder. */
function underlayOf(u: any, flId: string): Underlay {
  const where = `floor ${flId} underlay`;
  if (!isObj(u)) throw new HouseError(`${where} must be a mapping {image, at, width, rot, opacity, locked, crop, source}`);
  const problem = underlayPathProblem(u.image);
  if (problem) throw new HouseError(`${where}: ${problem}`);
  const width = num(u.width, `${where} width`);
  if (!(width > 0)) throw new HouseError(`${where}: width must be more than 0 (metres)`);
  const at = u.at === undefined ? [0, 0] as P2 : pt(u.at, `${where} at`) as P2;
  const opacity = u.opacity === undefined ? UNDERLAY_OPACITY : num(u.opacity, `${where} opacity`);
  const crop = u.crop === undefined || u.crop === null ? null : u.crop;
  const cut = crop && cropProblem(crop);
  if (cut) throw new HouseError(`${where}: ${cut}`);
  const source = u.source === undefined || u.source === null ? null : u.source;
  const from = source !== null && sourceProblem(source);
  if (from) throw new HouseError(`${where}: ${from}`);
  const credit = typeof u.credit === 'string' && u.credit ? u.credit.slice(0, 300) : null;
  return { ...(credit !== null ? { credit } : {}), ...(source !== null ? { source: source as string } : {}), ...((crop as Crop | null)?.some((v) => v > 0) ? { crop: [...crop] as Crop } : {}), image: u.image, at, width, rot: u.rot === undefined ? 0 : num(u.rot, `${where} rot`), opacity: Math.min(1, Math.max(0.05, opacity)), locked: u.locked === true };
}

function items(list: unknown, sec: string, lst: string, ids: Map<string, string>, where: string): Item[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new HouseError(`${where}: must be a list`);
  return list.map((e, i) => {
    if (!isObj(e)) throw new HouseError(`${where}[${i}]: must be a mapping`);
    const type = lst === 'lamps' ? String(get(e, 'type', 'lamp')) : String(get(e, 'type', 'box'));
    if (e.sensor_doors !== undefined && e.sensor_doors !== null) {      // a closet's doors its entity opens (1-based from the left)
      const d = e.sensor_doors;
      if (!Array.isArray(d) || !d.every((k) => Number.isInteger(k) && k >= 1)) throw new HouseError(`${where}[${i}]: sensor_doors is a list of door numbers counted from the left, 1 or more (e.g. [2, 3])`);
    }
    if (e.source !== undefined && e.source !== null && (typeof e.source !== 'string' || !e.source.trim())) throw new HouseError(`${where}[${i}]: source is a word for where it came from, such as chm or osm`);   // #726
    if (lst === 'outdoor') { const pp = plantKeysProblem(e, ['plant', 'cultivar']); if (pp) throw new HouseError(`${where}[${i}]: ${pp.message}`); }   // #1014
    if (lst === 'lamps') { const lp = lightingProblem(e) ?? segmentsProblem(e.segments); if (lp) throw new HouseError(`${where}[${i}]: ${lp}`); }
    if (e.radio !== undefined) { const rp = deviceRadioProblem(e.radio); if (rp) throw new HouseError(`${where}[${i}]: ${rp}`); }   // #589
    if (e.track !== undefined && lst !== 'lamps') { const tp = trackProblem(e.track, e.kind ?? null); if (tp) throw new HouseError(`${where}[${i}]: ${tp}`); }   // #948
    if (type === 'kitchen' || type === 'island' || type === 'kitchen_unit') {     // a kitchen run's own keys, its component's included (#222), or one cabinet's (#937)
      const kp = type === 'kitchen_unit' ? kitchenUnitProblem(e) : kitchenProblem(e);
      if (kp) throw new HouseError(`${where}[${i}]: ${kp}${typeof e.component === 'string' ? ` (with component '${e.component}')` : ''}`);
    }
    return { ...e, type, uid: ids.get(uidKey(sec, lst, i))!, src: `${sec}.${lst}[${i}]` } as Item;
  });
}

function roof(r: any, src: string, floorIds: string[]): Roof {
  if (!isObj(r)) throw new HouseError(`${src}: a roof is a mapping ({type, pitch, overhang, material ...})`);
  const type = get(r, 'type', ROOF_DEFAULTS.type);
  if (!['gable', 'hip', 'flat', 'shed', 'gambrel', 'half-hip'].includes(type)) throw new HouseError(`${src}: type must be gable, hip, flat, shed, gambrel or half-hip`);
  const t = type as Roof['type'];
  if (r.floor !== undefined && r.floor !== null && !floorIds.includes(String(r.floor))) {
    throw new HouseError(`${src}: floor '${r.floor}' is not one of the floors (${floorIds.join(', ')})`);
  }
  if (r.ridge !== undefined && r.ridge !== null && r.ridge !== 'x' && r.ridge !== 'y') throw new HouseError(`${src}: ridge must be x or y`);
  if (r.low !== undefined && r.low !== null && !SIDES.includes(r.low)) throw new HouseError(`${src}: low must be n, s, e or w`);
  let chimney: Roof['chimney'] = null;
  if (truthy(r.chimney)) {
    if (!isObj(r.chimney)) throw new HouseError(`${src}.chimney: a chimney is {at: [x, y], size: [w, d], material}`);
    chimney = {
      at: pt(r.chimney.at, `${src}.chimney at`) as P2,
      size: truthy(r.chimney.size) ? (pt(r.chimney.size, `${src}.chimney size`) as P2) : [...ROOF_DEFAULTS.chimney.size],
      material: String(get(r.chimney, 'material', ROOF_DEFAULTS.chimney.material)),
    };
  }
  let overhang = get(r, 'overhang', ROOF_DEFAULTS.overhang);
  let verge: number | null = null;
  if (isObj(overhang)) {                                 // {eaves, gables}: each its own
    for (const k of Object.keys(overhang)) if (k !== 'eaves' && k !== 'gables') throw new HouseError(`${src}.overhang: give eaves and gables (metres), not ${k}`);
    if (has(overhang, 'gables')) verge = num(overhang.gables, `${src}.overhang.gables`);
    overhang = get(overhang, 'eaves', ROOF_DEFAULTS.overhang);
  }
  const out: Roof = {
    ...r,
    name: truthy(r.name) ? String(r.name) : '',
    type: t,
    rect: truthy(r.rect) ? rect(r.rect, `${src}.rect`) : null,
    floor: r.floor === undefined || r.floor === null ? null : String(r.floor),
    eave: r.eave === undefined || r.eave === null ? null : num(r.eave, `${src}.eave`),
    pitch: num(get(r, 'pitch', ROOF_DEFAULTS.pitch[t]), `${src}.pitch`),
    overhang: num(overhang, `${src}.overhang`),
    material: String(get(r, 'material', ROOF_DEFAULTS.material)),
    gables: r.gables === undefined || r.gables === null ? null : String(r.gables),
    gutters: r.gutters === undefined ? ROOF_DEFAULTS.gutters : r.gutters === null || r.gutters === false ? null : String(r.gutters),
    chimney,
    src,
  };
  if (r.ridge === 'x' || r.ridge === 'y') out.ridge = r.ridge;
  else delete out.ridge;
  for (const k of ['u', 'layers', 'construction']) delete (out as unknown as Record<string, unknown>)[k];
  const th = thermalOf(r, src, heatFail);     // its U-value (#591)
  if (th) out.thermal = th;
  if (t === 'shed') out.low = r.low ?? 's';      // before its dormers and roof windows: they must sit on that slope (#729)
  else if (r.low) out.low = r.low;
  else delete out.low;
  roofExtras(out, r, src, verge);
  gambrelKeys(out, r, src);
  parapetKeys(out, r, src);
  halfHipKeys(out, r, src);
  gableShapeKeys(out, r, src);
  return out;
}

/** A gable roof's ridge off centre and the other slope's pitch (#887); refused on any other roof. */
function gableShapeKeys(out: Roof, r: Record<string, any>, src: string): void {
  const given = (k: string) => r[k] !== undefined && r[k] !== null;
  if (out.type !== 'gable') {
    for (const k of ['ridge_offset', 'other_pitch']) if (given(k)) throw new HouseError(`${src}.${k}: only a gable roof has ${k === 'ridge_offset' ? 'its ridge off centre' : 'a pitch per side'}`);
    return;
  }
  if (given('ridge_offset')) out.ridge_offset = num(r.ridge_offset, `${src}.ridge_offset`);
  if (given('other_pitch')) {
    const p = num(r.other_pitch, `${src}.other_pitch`);
    if (p <= 0 || p >= 80) throw new HouseError(`${src}.other_pitch: degrees, from above 0 to under 80`);
    out.other_pitch = p;
  }
  if ((given('ridge_offset') || given('other_pitch')) && (out.pitch <= 0 || out.pitch >= 80)) throw new HouseError(`${src}.pitch: from above 0 to under 80 degrees`);
}

/** A half-hipped roof's hip_drop (#886); refused on any other roof. Its pitch is all its slopes', the hips' too. */
function halfHipKeys(out: Roof, r: Record<string, any>, src: string): void {
  const given = r.hip_drop !== undefined && r.hip_drop !== null;
  if (out.type !== 'half-hip') {
    if (given) throw new HouseError(`${src}.hip_drop: only a half-hipped roof (type: half-hip) has hips that come part of the way down`);
    return;
  }
  if (out.pitch <= 0 || out.pitch >= 80) throw new HouseError(`${src}.pitch: a half-hipped roof's slopes, from above 0 to under 80 degrees`);
  if (given) {
    const h = num(r.hip_drop, `${src}.hip_drop`);
    if (h <= 0) throw new HouseError(`${src}.hip_drop: metres down from the ridge, above 0`);
    out.hip_drop = h;
  }
}

/** A gambrel's lower pitch and break (#871); refused on any other roof. It cannot run into another roof yet. */
function gambrelKeys(out: Roof, r: Record<string, any>, src: string): void {
  const given = (k: string) => r[k] !== undefined && r[k] !== null;
  if (out.type !== 'gambrel') {
    for (const k of ['lower_pitch', 'break']) if (given(k)) throw new HouseError(`${src}.${k}: only a gambrel roof has ${k === 'break' ? 'a break' : 'a lower pitch'}`);
    return;
  }
  if (out.pitch <= 0 || out.pitch >= 80) throw new HouseError(`${src}.pitch: a gambrel's upper slopes, from above 0 to under 80 degrees`);
  if (given('lower_pitch')) {
    const lp = num(r.lower_pitch, `${src}.lower_pitch`);
    if (lp <= out.pitch || lp >= 85) throw new HouseError(`${src}.lower_pitch: steeper than its pitch (${out.pitch}°) and under 85 degrees`);
    out.lower_pitch = lp;
  } else if (out.pitch >= 60) throw new HouseError(`${src}.pitch: under the lower slopes' 60 degrees (or give lower_pitch)`);
  if (given('break')) {
    const b = num(r.break, `${src}.break`);
    if (b <= 0) throw new HouseError(`${src}.break: metres in from the walls, above 0`);
    out.break = b;
  }
  // (dormers and roof windows it carries, on either slope: #877)
  if (out.joins) throw new HouseError(`${src}.joins: a gambrel roof cannot run into another roof yet (another roof can run into it)`);
}

const MATERIAL_OR_NONE = (v: unknown, where: string): string | null => {
  if (v === null || v === false || v === undefined) return null;
  if (typeof v !== 'string' || !v.trim()) throw new HouseError(`${where}: a material id or "#rrggbb", or false for none`);
  return v;
};

/** The roof keys beyond ha-home-studio's: overhang at the gables, fascia, barge boards and a ridge cap,
 *  whether its gable walls are façade, sides against a wall, a higher roof it runs into, dormers.
 *  Only the keys given are set, so a roof without them normalizes as before. */
function roofExtras(out: Roof, r: Record<string, any>, src: string, verge: number | null): void {
  const t = out.type;
  if (verge !== null) {
    if (verge < 0) throw new HouseError(`${src}.overhang.gables: must be 0 or more`);
    out.verge = verge;
  }
  if (out.overhang < 0) throw new HouseError(`${src}.overhang: must be 0 or more`);
  for (const k of ['fascia', 'barge', 'ridge_cap'] as const) {
    if (has(r, k)) out[k] = MATERIAL_OR_NONE(r[k], `${src}.${k}`);
  }
  if (has(r, 'gable_facade')) {
    if (typeof r.gable_facade !== 'boolean') throw new HouseError(`${src}.gable_facade: true or false`);
    out.gable_facade = r.gable_facade;
  }
  if (has(r, 'follow') && r.follow !== null) {
    if (typeof r.follow !== 'boolean') throw new HouseError(`${src}.follow: true or false`);
    if (r.follow && t !== 'flat' && t !== 'hip') throw new HouseError(`${src}.follow: only a flat or hip roof follows its walls`);
    out.follow = r.follow;
  }
  if (has(r, 'wall') && r.wall !== null) {
    if (typeof r.wall !== 'string' || !r.wall) throw new HouseError(`${src}.wall: the id of a curved wall`);
    if (t !== 'flat' && t !== 'hip') throw new HouseError(`${src}.wall: only a flat or hip roof goes over a curved wall`);
    if (out.rect) throw new HouseError(`${src}: give rect or wall, not both`);
    out.wall = r.wall;
  }
  if (has(r, 'against') && r.against !== null) {
    const list = Array.isArray(r.against) ? r.against : [r.against];
    for (const sd of list) if (!SIDES.includes(sd)) throw new HouseError(`${src}.against: sides are n, s, e and w (got ${JSON.stringify(sd)})`);
    out.against = [...new Set(list as Side[])];
  }
  if (has(r, 'joins') && r.joins !== null) {
    if (typeof r.joins !== 'string' || !r.joins) throw new HouseError(`${src}.joins: the name of the higher roof it runs into`);
    if (t === 'half-hip') throw new HouseError(`${src}.joins: a half-hipped roof cannot run into another roof yet (another roof can run into it)`);
    if (t !== 'gable' && t !== 'shed' && t !== 'gambrel' && t !== 'hip') throw new HouseError(`${src}.joins: only a gable, hip or shed roof can run into another roof`);
    out.joins = r.joins;
  }
  if (has(r, 'dormers') && r.dormers !== null) {
    if (!Array.isArray(r.dormers)) throw new HouseError(`${src}.dormers: a list of dormers ({type, side, at, width ...})`);
    if (t === 'flat') throw new HouseError(`${src}.dormers: a flat roof has no slope for a dormer`);
    const axis = out.ridge ?? null;
    out.dormers = r.dormers.map((d: unknown, k: number) => dormer(d, `${src}.dormers[${k}]`, out, axis));
  }
  if (has(r, 'windows') && r.windows !== null) {
    if (!Array.isArray(r.windows)) throw new HouseError(`${src}.windows: a list of roof windows ({side, at, up, width, height})`);
    if (t === 'flat') throw new HouseError(`${src}.windows: a flat roof has no slope for a roof window`);
    out.windows = r.windows.map((w: unknown, k: number) => roofWindow(w, `${src}.windows[${k}]`, out));
  }
  if (has(r, 'solar') && r.solar !== null) {             // solar panels (#878)
    if (!Array.isArray(r.solar)) throw new HouseError(`${src}.solar: a list of solar panels ({side, at, up, rows, columns, lay})`);
    if (t === 'flat' && r.solar.length) throw new HouseError(`${src}.solar: a flat roof has no slope for solar panels`);
    out.solar = r.solar.map((s: unknown, k: number) => solarPanels(s, `${src}.solar[${k}]`, out, (m) => { throw new HouseError(m); }));
  }
}

/** The outer walls of the house's lowest floor at or above ground (all its walls when none is an outer one). */
function outerRects(floors: Floor[]): { base: Floor; outer: Rect[] } {
  const above = mainFloors(floors).filter((f) => f.z >= -1e-6);
  const pool = above.length ? above : mainFloors(floors);
  const base = pool.reduce((m, f) => (f.z < m.z ? f : m), pool[0]);
  const outer = base.walls.filter((w) => w.outer).map((w) => w.rect);
  return { base, outer: outer.length ? outer : base.walls.map((w) => w.rect) };
}
const boxRound = (l: Rect[]): Rect => [Math.min(...l.map((r) => r[0])), Math.min(...l.map((r) => r[1])), Math.max(...l.map((r) => r[2])), Math.max(...l.map((r) => r[3]))];

/** The outline of a roof that follows its walls (#546), once the walls are known. */
function followWalls(r: Roof, floors: Floor[], raw: any[]): void {
  const slopes = (r.dormers?.length ?? 0) + (r.windows?.length ?? 0) + (r.solar?.length ?? 0) > 0;
  if (r.wall) {
    const byId = raw.flatMap((f) => (Array.isArray(f?.walls) ? f.walls : []).flatMap((x: any, k: number) => (x?.id === r.wall ? [`${f.id}.walls[${k}]`] : [])))[0];
    const w = floors.flatMap((f) => f.walls).find((x) => x.src === (byId ?? r.wall));
    if (!w) throw new HouseError(`${r.src}.wall: there is no wall '${r.wall}' (this roof lies over it: remove the roof first, or give it another wall)`);
    if (!w.arc) throw new HouseError(`${r.src}.wall: '${r.wall}' is not a curved wall (this roof lies over it: remove the roof first, or give it another wall)`);
    if (slopes) throw new HouseError(`${r.src}: a roof over a curved wall takes no dormers, roof windows or solar panels`);
    r.outline = bayOutline(w, r.parapet && bendsAt(floors.find((f) => f.walls.includes(w))!.facade))!;
    const xs = r.outline.points.map((p) => p[0]), ys = r.outline.points.map((p) => p[1]);
    r.rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    r.floor ??= floors.find((f) => f.walls.includes(w))!.id;
    return;
  }
  if (r.follow && slopes) throw new HouseError(`${r.src}.follow: a roof with dormers, roof windows or solar panels keeps to a rectangle`);
  outlineOnWalls(r, floors);
}

/** Its outline round the walls of the floor it covers, when the roof follows them. */
function outlineOnWalls(r: Roof, floors: Floor[]): void {
  const top = mainFloors(floors).reduce((m, f) => (f.z > m.z ? f : m)), floor = floors.find((f) => f.id === (r.floor ?? top.id));
  const slopes = (r.dormers?.length ?? 0) + (r.windows?.length ?? 0) + (r.solar?.length ?? 0) > 0;
  if (!floor || r.rect || slopes || r.posts || (r.type !== 'flat' && r.type !== 'hip') || !(r.follow ?? (!!r.parapet || floor.walls.some((w) => w.outer && w.arc)))) return;
  const outline = wallsOutline(floor.walls, r.parapet && bendsAt(floor.facade));
  if (outline && r.parapet && isBox(outline)) return;          // the walls carried up round a plain box: the box says it all
  if (outline && (r.type === 'flat' || canHip(outline))) r.outline = outline;
}

/** What was worked out from walls that are not all there in one state of the house (#935, part-states.ts), from those
 *  that are: the footprint, and the outline of a roof that follows its walls. */
export function onTheseWalls(floors: Floor[], site: Pick<Site, 'footprint' | 'roofs'>): Pick<Site, 'footprint' | 'roofs'> {
  const { outer } = outerRects(floors);
  return {
    footprint: outer.length ? boxRound(outer).map((v) => round(v, 3)) as Rect : site.footprint,
    roofs: site.roofs.map((r) => {
      if (!r.outline || r.wall) return r;
      const { outline: _, ...own } = r;
      outlineOnWalls(own, floors);
      return own;
    }),
  };
}

/** A flat roof's parapet (#881): `true`, a height, or {height, cap}. It takes the overhang's place: the file may keep
 *  one for when the parapet goes, here it is 0. */
function parapetKeys(out: Roof, r: Record<string, any>, src: string): void {
  const v = r.parapet;
  delete out.parapet;
  if (v === undefined || v === null || v === false) return;
  if (out.type !== 'flat') throw new HouseError(`${src}.parapet: only a flat roof has a parapet`);
  if (v !== true && typeof v !== 'number' && !isObj(v)) throw new HouseError(`${src}.parapet: true, a height in metres, or {height, cap}`);
  if (isObj(v)) for (const k of Object.keys(v)) if (k !== 'height' && k !== 'cap') throw new HouseError(`${src}.parapet: takes height and cap, not ${k}`);
  const height = typeof v === 'number' ? v : num((isObj(v) ? v.height : null) ?? PARAPET.height, `${src}.parapet.height`);
  if (!(height >= PARAPET.min && height <= PARAPET.max)) throw new HouseError(`${src}.parapet.height: ${PARAPET.min} to ${PARAPET.max} m above the roof`);
  out.parapet = { height, cap: String((isObj(v) ? v.cap : null) ?? PARAPET.cap) };
  out.overhang = 0;
  delete out.verge;
}

/** One roof window: {side, at, up, width, height}, a rectangle on the slope. */
function roofWindow(w: unknown, where: string, roof: Roof): import('./spec.ts').RoofWindow {
  if (!isObj(w)) throw new HouseError(`${where}: a roof window is {side, at, up, width, height}`);
  if (!SIDES.includes(w.side)) throw new HouseError(`${where}: side must be n, s, e or w (the slope it sits on, by the way that slope faces)`);
  if (roof.type === 'shed' && w.side !== roof.low) throw new HouseError(`${where}: a shed roof has one slope, facing ${roof.low}: side must be ${roof.low}`);
  if (!has(w, 'at')) throw new HouseError(`${where}: needs at (its middle along the ridge)`);
  const out: import('./spec.ts').RoofWindow = {
    side: w.side, at: num(w.at, `${where} at`), up: num(get(w, 'up', 1), `${where} up`),
    width: num(get(w, 'width', 0.78), `${where} width`), height: num(get(w, 'height', 1.18), `${where} height`), src: where,
  };
  if (has(w, 'frame') && w.frame !== null) {
    if (typeof w.frame !== 'string' || !w.frame) throw new HouseError(`${where}: frame is the name of a material`);
    out.frame = w.frame;
  }
  if (has(w, 'entity') && w.entity !== null) {
    if (typeof w.entity !== 'string' || !w.entity.includes('.')) throw new HouseError(`${where}: entity is a Home Assistant entity id like binary_sensor.roof_window`);
    out.entity = w.entity;
  }
  if (out.width < 0.3 || out.height < 0.3) throw new HouseError(`${where}: width and height must be at least 0.3 m`);
  if (out.up < 0) throw new HouseError(`${where}: up (metres up the slope from the wall line) must be 0 or more`);
  return out;
}

/** One floor opening without a stair (#475): {id, rect | points, kind: void | hatch, guard, name}. */
function voidOf(v: unknown, i: number, flId: string): import('./spec.ts').Void {
  const where = `floor ${flId}, voids ${i + 1}`;
  if (!isObj(v)) throw new HouseError(`${where}: a void is {rect | points, kind: void | hatch, guard}`);
  if (has(v, 'rect') === has(v, 'points')) throw new HouseError(`${where}: give rect or points (one of them)`);
  const kind = get(v, 'kind', 'void');
  if (kind !== 'void' && kind !== 'hatch') throw new HouseError(`${where}: kind must be void or hatch`);
  let rects: Rect[], r: Rect | null = null, points: P2[] | null = null;
  if (has(v, 'rect')) {
    r = rect(v.rect, `${where} rect`);
    if (!(r[2] - r[0] > 0.05 && r[3] - r[1] > 0.05)) throw new HouseError(`${where}: the rect must be more than 5 cm each way`);
    rects = [r];
  } else {
    if (!Array.isArray(v.points) || v.points.length < 4) throw new HouseError(`${where}: points is a list of at least four [x, y], each edge along x or y`);
    points = v.points.map((p: unknown, k: number) => pt(p, `${where} point ${k + 1}`) as P2);
    const got = outlineRects(points!);
    if (!got) throw new HouseError(`${where}: each edge of the outline must run along x or y`);
    rects = got as Rect[];
  }
  // guard: true, false, or {height, material} (a balustrade of that height and material: a railing component's, #222)
  let gh: number | undefined, gm: string | undefined;
  if (isObj(v.guard)) {
    for (const k of Object.keys(v.guard)) if (k !== 'height' && k !== 'material') throw new HouseError(`${where}: guard is true, false or {height, material} (or {component: <railing component>}), not ${k}`);
    if (v.guard.height !== undefined) { gh = num(v.guard.height, `${where} guard.height`); if (!(gh > 0 && gh <= 3)) throw new HouseError(`${where}: guard.height must be a height in metres, up to 3`); }
    if (v.guard.material !== undefined) { if (typeof v.guard.material !== 'string' || !v.guard.material) throw new HouseError(`${where}: guard.material must be a material id or "#rrggbb"`); gm = v.guard.material; }
  } else if (has(v, 'guard') && v.guard !== null && typeof v.guard !== 'boolean') throw new HouseError(`${where}: guard must be true, false or {height, material}`);
  const guard = isObj(v.guard) ? true : has(v, 'guard') && v.guard !== null ? v.guard as boolean : kind === 'void';
  if (has(v, 'id') && v.id !== null && (typeof v.id !== 'string' || !v.id)) throw new HouseError(`${where}: id must be a non-empty string`);
  return { ...(typeof v.id === 'string' ? { id: v.id } : {}), kind, ...(r ? { rect: r } : {}), ...(points ? { points } : {}), rects, guard,
    ...(gh !== undefined ? { guard_height: gh } : {}), ...(gm !== undefined ? { guard_material: gm } : {}),
    ...(v.name !== undefined && v.name !== null ? { name: String(v.name) } : {}), src: `${flId}.voids[${i}]` };
}

/** One solid block: {rect | points, height, material, name, cuts}. */
function block(b: unknown, i: number, flId: string, floorHeight: number): import('./spec.ts').Block {
  const where = `floor ${flId}, blocks ${i + 1}`;
  if (!isObj(b)) throw new HouseError(`${where}: a block is {rect | points, height, material}`);
  if (has(b, 'rect') === has(b, 'points')) throw new HouseError(`${where}: give rect or points (one of them)`);
  let r: Rect | null = null, points: P2[], outline: P2[];
  if (has(b, 'rect')) {
    r = rect(b.rect, `${where} rect`);
    if (!(r[2] - r[0] > 0.01 && r[3] - r[1] > 0.01)) throw new HouseError(`${where}: the rect must be more than 1 cm each way`);
    points = outline = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
  } else {
    if (!Array.isArray(b.points) || b.points.length < 3) throw new HouseError(`${where}: points is a list of at least three [x, y]`);
    points = b.points.map((p: unknown, k: number) => pt(p, `${where} point ${k + 1}`) as P2);
    let a = 0;
    points.forEach((p, k) => { const q = points[(k + 1) % points.length]; a += p[0] * q[1] - q[0] * p[1]; });
    if (Math.abs(a) < 1e-4) throw new HouseError(`${where}: the outline has no area`);
    outline = [...points];                                         // the file's order: what cuts' side numbers count
    if (a < 0) points.reverse();                                   // counter-clockwise
  }
  const height = has(b, 'height') && b.height !== null ? num(b.height, `${where} height`) : null;
  if (height !== null && !(height > 0.01)) throw new HouseError(`${where}: height must be more than 1 cm (or left out: the floor's height)`);
  let cuts: import('../geom/block-solid.ts').CutVolume[] | undefined;
  if (has(b, 'cuts') && b.cuts !== null) {
    if (!Array.isArray(b.cuts)) throw new HouseError(`${where}: cuts is a list of {side, at, size, depth | hole}`);
    const specs = b.cuts.map((c: unknown, k: number) => cutSpec(c, `${where}, cut ${k + 1}`));
    const got = cutVolumes(outline, height ?? floorHeight, specs);
    if (!Array.isArray(got)) throw new HouseError(`${where}, cut ${got.cut + 1}: ${got.problem}`);
    if (got.length) cuts = got;
  }
  return { points, ...(r ? { rect: r } : {}), height, material: String(get(b, 'material', 'wall')),
    name: b.name === undefined || b.name === null ? null : String(b.name), ...(cuts ? { cuts } : {}), src: `${flId}.blocks[${i}]` };
}

/** One cut of a block: {side, at: [u, v], size: [w, h], depth} or `hole: true` (#223). */
function cutSpec(c: unknown, where: string): import('../geom/block-solid.ts').CutSpec {
  if (!isObj(c)) throw new HouseError(`${where}: a cut is {side, at, size, depth | hole}`);
  const pair = (v: unknown, field: string): [number, number] => {
    if (!Array.isArray(v) || v.length !== 2) throw new HouseError(`${where}: ${field} is two lengths`);
    return [num(v[0], `${where} ${field}`), num(v[1], `${where} ${field}`)];
  };
  const side = c.side;
  if (!(typeof side === 'number' || (typeof side === 'string' && ['n', 's', 'e', 'w', 'top'].includes(side)))) throw new HouseError(`${where}: side is a number, n, s, e, w or top`);
  if (has(c, 'hole') && c.hole !== null && typeof c.hole !== 'boolean') throw new HouseError(`${where}: hole must be true or false`);
  const depth = has(c, 'depth') && c.depth !== null ? num(c.depth, `${where} depth`) : null;
  return { side: side as never, at: pair(c.at, 'at'), size: pair(c.size, 'size'), depth, hole: c.hole === true };
}

/** One balcony: {rect, against, railing, thickness, material, name}. */
function balcony(b: unknown, i: number, flId: string): import('./spec.ts').Balcony {
  const where = `floor ${flId}, balconies ${i + 1}`;
  if (!isObj(b)) throw new HouseError(`${where}: a balcony is {rect, against ...}`);
  const r = rect(b.rect, `${where} rect`);
  if (!SIDES.includes(b.against)) throw new HouseError(`${where}: against is the side of the rect that lies on the house's wall: n, s, e or w`);
  const railing = balconyRailing(get(b, 'railing', true), (m) => { throw new HouseError(`${where}: ${m}`); });
  const out: import('./spec.ts').Balcony = {
    rect: r, against: b.against, railing,
    thickness: num(get(b, 'thickness', 0.18), `${where} thickness`), material: String(get(b, 'material', 'concrete')),
    name: b.name === undefined || b.name === null ? null : String(b.name), src: `${flId}.balconies[${i}]`,
  };
  if (!(out.thickness > 0.02)) throw new HouseError(`${where}: thickness must be over 2 cm`);
  return out;
}

/** One dormer: {type: gable|shed, side, at, width, setback, eave, pitch, overhang, material, walls, window}. */
function dormer(d: unknown, where: string, roof: Roof, axis: 'x' | 'y' | null): import('./spec.ts').Dormer {
  if (!isObj(d)) throw new HouseError(`${where}: a dormer is {type, side, at, width ...}`);
  const type = get(d, 'type', 'gable');
  if (type !== 'gable' && type !== 'shed') throw new HouseError(`${where}: type must be gable or shed`);
  const side = d.side;
  if (!SIDES.includes(side)) throw new HouseError(`${where}: side must be n, s, e or w (the slope it sits on, by the way that slope faces)`);
  if (roof.type === 'shed' && side !== roof.low) throw new HouseError(`${where}: a shed roof has one slope, facing ${roof.low}: side must be ${roof.low}`);
  if (axis && roof.type !== 'shed' && (axis === 'x') !== (side === 'n' || side === 's')) {
    throw new HouseError(`${where}: the ridge runs along ${axis}, so the slopes face ${axis === 'x' ? 'n and s' : 'e and w'}, not ${side}`);
  }
  if (!has(d, 'at')) throw new HouseError(`${where}: needs at (its middle along the ridge)`);
  const width = num(get(d, 'width', 1.6), `${where} width`);
  if (width <= 0.3) throw new HouseError(`${where}: width must be more than 0.3 m`);
  const out: import('./spec.ts').Dormer = {
    type,
    side,
    at: num(d.at, `${where} at`),
    width,
    setback: num(get(d, 'setback', 0.5), `${where} setback`),
    eave: d.eave === undefined || d.eave === null ? null : num(d.eave, `${where} eave`),
    pitch: num(get(d, 'pitch', type === 'gable' ? 35 : 8), `${where} pitch`),
    overhang: num(get(d, 'overhang', 0.15), `${where} overhang`),
    material: d.material === undefined || d.material === null ? null : String(d.material),
    walls: d.walls === undefined || d.walls === null ? null : String(d.walls),
    window: null,
    src: where,
  };
  if (out.setback < 0) throw new HouseError(`${where}: setback must be 0 or more`);
  if (out.pitch < 0 || out.pitch >= 80) throw new HouseError(`${where}: pitch must be from 0 to 80 degrees`);
  const w = get(d, 'window', {});
  if (w !== false && w !== null) {
    if (!isObj(w)) throw new HouseError(`${where}.window: {width, sill, head}, or false for none`);
    const ww = num(get(w, 'width', Math.max(0.4, width - 0.5)), `${where}.window width`);
    if (ww <= 0.2 || ww > width - 0.2) throw new HouseError(`${where}.window: width ${ww} must be more than 0.2 m and leave 0.1 m each side of the dormer (width ${width})`);
    out.window = { width: ww, sill: w.sill === undefined || w.sill === null ? null : num(w.sill, `${where}.window sill`),
                   head: w.head === undefined || w.head === null ? null : num(w.head, `${where}.window head`) };
  }
  return out;
}

export interface NormalizeOptions {
  /** The house file's folder (models are relative to it); kept for callers, the normalized house does not hold it. */
  dir?: string;
  /** Collects warnings (keys that are read no more, such as site.card). */
  warnings?: string[];
}

/** How many times a whole house has been read; tests hold a batch of edits to it (#642). */
export const readings = { count: 0 };

/** The normalized house (src/core/spec.ts) from a house file read as plain data. Throws HouseError. */
export function normalize(raw: unknown, opts: NormalizeOptions = {}): House {
  readings.count++;
  if (!isObj(raw)) throw new HouseError('the house file must be a mapping');
  const badInstalls = installProblems(raw);   // installation history (#319)
  if (badInstalls.length) throw new HouseError(badInstalls.join('\n'));
  const { raw: installed, records: installs } = resolveInstalls(raw);   // each element bound to its current confirmed install
  const house = expandComponents(installed, (m) => { throw new HouseError(m); });   // components: shared definitions (#222)
  const warn = (m: string) => opts.warnings?.push(m);
  if (has(house, 'format') && house.format !== 1) throw new HouseError(`format ${JSON.stringify(house.format)} is not known here (this program reads format 1)`);
  if (has(house, 'defaults') && house.defaults !== null && !isObj(house.defaults)) throw new HouseError('defaults must be a mapping');
  const d: FloorDefaults = { ...DEFAULTS, ...(house.defaults || {}) };
  const site0: Record<string, any> = isObj(house.site) ? { ...house.site } : {};
  const allFloors = house.floors;
  if (!Array.isArray(allFloors) || allFloors.length === 0) throw new HouseError('the house needs at least one floor');
  // the roof level (#368): the last entry of floors, `kind: roof`, holding the roofs (src/core/roof-level.ts)
  allFloors.forEach((fl: any, k: number) => {
    if (!isObj(fl) || !has(fl, 'kind')) return;
    const id = has(fl, 'id') ? pyStr(fl.id) : `${k + 1}`;
    if (fl.kind !== 'roof') throw new HouseError(`floor ${id} kind: 'roof' (the roof level) or left out (a floor)`);
    if (k !== allFloors.length - 1) throw new HouseError(`floor ${id}: the roof level comes last in floors (one roof level holds every roof)`);
    for (const key of Object.keys(fl)) {
      if (!(ROOF_LEVEL_KEYS as readonly string[]).includes(key)) throw new HouseError(`floor ${id}: the roof level holds roofs only (id, name, kind, roofs), not ${key}`);
    }
    if (has(fl, 'roofs') && fl.roofs !== null && !Array.isArray(fl.roofs)) throw new HouseError(`floor ${id} roofs: a list of roofs`);
  });
  const levelRaw: any = isRoofLevel(allFloors.at(-1)) ? allFloors.at(-1) : null;
  if (levelRaw && !has(levelRaw, 'id')) throw new HouseError(`floor ${allFloors.length}: the roof level needs an id (roof)`);
  const floors = levelRaw ? allFloors.slice(0, -1) : allFloors;
  if (floors.length === 0) throw new HouseError('the house needs at least one floor under the roof level');
  const ids = uids(house);
  for (const r of installs) { const m = /^([^.[\]]+)\.(\w+)\[(\d+)\]$/.exec(r.src), u = m ? ids.get(uidKey(m[1], m[2], Number(m[3]))) : undefined; if (u) r.uid = u; }
  try { checkMarks(house); } catch (e) { if (e instanceof MarkError) throw new HouseError(e.message); throw e; }   // confirmed:/guessed: (#362)
  const { styles: localStyles, problems: styleProblems } = resolveStyles(house.opening_styles);   // the house's own door and window styles (#357)
  if (styleProblems.length) throw new HouseError(styleProblems.join('\n'));

  const frames = framesOf(house.buildings, new Set(floors.flatMap((fl: any, k: number) => (isObj(fl) ? [buildingOf(fl, String(fl.id ?? k + 1)) ?? ''] : []))), (m) => { throw new HouseError(m); });   // #603

  const hiddenSeen = new Set<string>();
  const pointSeen = new Map<string, string>();
  const outFloors: Floor[] = floors.map((fl: any, k: number) => {
    if (!isObj(fl)) throw new HouseError(`floor ${k + 1} must be a mapping`);
    if (!has(fl, 'id')) throw new HouseError(`floor ${k + 1} needs an id (basement, ground, upper ...)`);
    const id = pyStr(fl.id);
    const fd = floorDefaults(house, fl);
    const built = (Array.isArray(fl.walls) ? fl.walls : []).map((w: unknown, i: number) => wall(w, i, id, fd, localStyles));
    const electrical = electricalOf(fl.walls, built.map((b: [Wall, Door[]]) => b[0]), id, num(fd.height, `floor ${id} height`), pointSeen);
    const z = num(get(fl, 'z', 0), `floor ${id} z`);
    const building = buildingOf(fl, id);           // a detached building's floor (#122): it has a façade down to the garden
    let facade = has(fl, 'facade') ? fl.facade : houseFacade(house, fl) as string | false | null;
    if (facade === null || facade === undefined) facade = false;
    return {
      id,
      name: truthy(fl.name) ? String(fl.name) : capitalize(id),
      ...(building ? { building } : {}),
      ...(building && frames.has(building) ? { frame: frames.get(building)! } : {}),
      z,
      height: num(fd.height, `floor ${id} height`),
      cut: num(fd.cut, `floor ${id} cut`),
      sill: num(fd.sill, `floor ${id} sill`),
      head: num(fd.head, `floor ${id} head`),
      door_height: num(fd.door_height, `floor ${id} door_height`),
      ceiling: fl.ceiling ?? null,
      facade,
      ...(has(fl, 'above') && fl.above !== null ? { above: aboveOf(fl.above, id) } : {}),
      ...(has(fl, 'below') && fl.below !== null ? { below: belowOf(fl.below, id) } : {}),
      facade_from: fl.facade_from !== undefined && fl.facade_from !== null ? num(fl.facade_from, `floor ${id} facade_from`) : null,
      walls: built.map((b: [Wall, Door[]]) => b[0]),
      doors: built.flatMap((b: [Wall, Door[]]) => b[1]).map((d: Door) => d.style && (() => { const st = lookupStyle(d.style!, localStyles); return st?.kind === 'door' && st.overhead; })() ? { ...d, overhead: true as const } : d),
      rooms: (Array.isArray(fl.rooms) ? fl.rooms : []).map((r: unknown, i: number) => roomArcs(room(r, i, id), built.map((b: [Wall, Door[]]) => b[0]))),
      stairs: (Array.isArray(fl.stairs) ? fl.stairs : []).map((s: unknown, i: number) => stair(s, i, id)),
      ...(Array.isArray(fl.balconies) && fl.balconies.length ? { balconies: fl.balconies.map((b: unknown, i: number) => balcony(b, i, id)) } : {}),
      ...(Array.isArray(fl.blocks) && fl.blocks.length ? { blocks: fl.blocks.map((b: unknown, i: number) => block(b, i, id, num(fd.height, `floor ${id} height`))) } : {}),
      ...(Array.isArray(fl.voids) && fl.voids.length ? { voids: fl.voids.map((v: unknown, i: number) => voidOf(v, i, id)) } : {}),
      ...(has(fl, 'underlay') && fl.underlay !== null ? { underlay: underlayOf(fl.underlay, id) } : {}),
      ...(has(fl, 'dimensions') && fl.dimensions !== null ? { dimensions: dimsSettings(fl.dimensions, (Array.isArray(fl.walls) ? fl.walls : []).map((w: any) => isObj(w) && typeof w.id === 'string' ? w.id : undefined), (m) => { throw new HouseError(`floor ${id}: ${m}`); }) } : {}),
      ...(has(fl, 'buildup') && fl.buildup !== null ? { buildup: buildupOf(fl.buildup, `floor ${id} buildup`, (m) => { throw new HouseError(m); }) } : {}),
      ...(has(fl, 'buildup_zones') && fl.buildup_zones !== null && !(Array.isArray(fl.buildup_zones) && !fl.buildup_zones.length)
        ? { buildup_zones: zonesOf(fl.buildup_zones, id, (m) => { throw new HouseError(m); }) } : {}),
      ...(Array.isArray(fl.hidden) && fl.hidden.length ? { hidden: hiddenOf(fl.hidden, id, hiddenSeen) } : {}),
      ...((th) => (th ? { thermal: th } : {}))(isObj(fl) ? thermalOf({ u: fl.u, construction: fl.construction }, `floor ${id}`, heatFail) : undefined),   // its slab's U-value (#591)
      ...((rm) => (rm !== undefined ? { radio: rm } : {}))(isObj(fl) ? radioMaterialOf(fl.radio, `floor ${id}`, heatFail) : undefined),   // its slab's radio attenuation (#589)
      ...(electrical.length ? { electrical } : {}),
      furniture: items(fl.furniture, id, 'furniture', ids, `${id}.furniture`),
      devices: items(fl.devices, id, 'devices', ids, `${id}.devices`),
      lamps: items(fl.lamps, id, 'lamps', ids, `${id}.lamps`),
      motion: Array.isArray(fl.motion) ? fl.motion : [],
      leaks: Array.isArray(fl.leaks) ? fl.leaks : [],
      power: Array.isArray(fl.power) ? fl.power : [],
    } as Floor;
  });
  placeCornerBoards(house, outFloors, house.materials, (m) => { throw new HouseError(m); });   // the boards on a panelled house's corners (#885)
  const floorIds = outFloors.map((f) => f.id);
  for (const f of outFloors) {                       // saved associative dimensions, measured now (#227)
    if (!f.dimensions?.linked?.length) continue;
    const fi = allFloors.findIndex((x: any) => isObj(x) && pyStr(x.id) === f.id);
    const fd = floorDefaults(house, allFloors[fi]);
    f.dimensions.linked = resolveLinked(house, fi, f, f.dimensions.linked, { door_width: num(fd.door_width, 'door_width'), window_width: num(fd.window_width, 'window_width') });
  }
  if (new Set(floorIds).size !== floorIds.length) throw new HouseError('floor ids must be different');
  for (const id of [...floorIds, ...(levelRaw ? [pyStr(levelRaw.id)] : [])]) {   // #903: an older file still opens
    const why = floorIdProblem(id);
    if (why) warn(`floor ${id}: ${why}`);
  }
  for (const f of outFloors) {                       // two rooms with one key on a floor (#624): sensors, motion and the build refer to a room by its key
    const first = new Map<string, number>();
    f.rooms.forEach((r: Room, i: number) => {
      const j = first.get(r.key);
      if (j === undefined) first.set(r.key, i);
      else throw new HouseError(`floor ${f.id}: rooms ${j + 1} and ${i + 1} have the same key ${r.key} (give one of them another key)`);
    });
  }
  {                                                  // door ids (#609): unique within a building, a detached building's own where they clash
    const lang = get(house, 'language', 'en');
    const clash = assignDoorIds(outFloors, lang === null ? 'en' : String(lang));
    if (clash.length) throw new HouseError(clash.join('\n'));
  }
  addChimneys(outFloors, floors, (m) => { throw new HouseError(m); }, warn);   // the chimneys through the floors (#859)
  addWells(outFloors);                               // the openings stairs leave in the floors they climb to (#132)

  // the house's footprint: the outer walls of the lowest floor at or above ground
  let { base, outer } = outerRects(outFloors);
  // an empty floor is allowed while a batch builds the house (floors first, walls after, #128); with
  // walls elsewhere the footprint comes from those, and `check --strict` reports the empty floor
  if (!outer.length) {
    outer = mainFloors(outFloors).flatMap((f) => f.walls.map((w) => w.rect));
    if (outer.length) warn(`floor ${base.id} has no walls (the house's footprint comes from the other floors)`);
  }
  if (!outer.length) {
    // an empty lot (#402): with a plot given and nothing built yet, the footprint is a spot at its middle
    // without a plot it is where the picture to trace lies, else the origin (#611): walls are drawn or traced from there
    const u = base.underlay, plotted = has(site0, 'plot');
    const [x0, y0, x1, y1] = plotted ? rect(site0.plot, 'site.plot') : u ? [u.at[0], u.at[1], u.at[0], u.at[1]] : [0, 0, 0, 0];
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    warn(`floor ${base.id} has no walls (${plotted ? 'nothing is built on the plot yet' : 'nothing is built yet'})`);
    outer = [[cx - 0.5, cy - 0.5, cx + 0.5, cy + 0.5]];
  }
  const fp = boxRound(outer);

  // roofs: the roof level's, or the old site.roofs / single site.roof (read as the roof level)
  if (has(site0, 'roof') && has(site0, 'roofs') && truthy(site0.roof) && truthy(site0.roofs)) {
    throw new HouseError('site: give site.roofs (a list) or the old site.roof, not both');
  }
  if (levelRaw && (truthy(site0.roofs) || truthy(site0.roof))) {
    throw new HouseError(`the roofs go on the roof level (floor ${pyStr(levelRaw.id)}), not in site.roofs: move them there (home-studio migrate)`);
  }
  let roofs: Roof[] = [];
  const levelId = levelRaw ? pyStr(levelRaw.id) : null;
  if (levelRaw) {
    roofs = (Array.isArray(levelRaw.roofs) ? levelRaw.roofs : []).map((r: unknown, i: number) => roof(r, `${levelId}.roofs[${i}]`, floorIds));
  } else if (truthy(site0.roofs)) {
    if (!Array.isArray(site0.roofs)) throw new HouseError('site.roofs must be a list of roofs');
    roofs = site0.roofs.map((r: unknown, i: number) => roof(r, `site.roofs[${i}]`, floorIds));
  } else if (truthy(site0.roof)) {
    roofs = [roof(site0.roof, 'site.roof', floorIds)];
  }
  for (const r of roofs) followWalls(r, outFloors, allFloors);
  const names = new Set<string>();
  roofs.forEach((r, i) => {
    if (!r.name) r.name = roofs.length > 1 ? `Roof ${i + 1}` : 'Roof';
    if (names.has(r.name)) throw new HouseError(`${r.src}: the roof name '${r.name}' is given twice`);
    names.add(r.name);
  });
  for (const r of roofs) {
    if (!r.joins) continue;
    const to = roofs.find((o) => o.name === r.joins);
    if (!to) throw new HouseError(`${r.src}.joins: no roof is named '${r.joins}' (the roofs: ${roofs.map((o) => o.name).join(', ')})`);
    if (to === r) throw new HouseError(`${r.src}.joins: a roof cannot run into itself`);
    if (to.joins === r.name) throw new HouseError(`${r.src}.joins: '${r.name}' and '${to.name}' run into each other: only the lower one joins the higher`);
    if (r.outline) throw new HouseError(`${r.src}.joins: a roof along curved walls cannot run into another roof`);
  }
  const { within, grade } = withinOf(site0, outFloors, warn);
  // a canopy's posts (#122): under its free corners by default, standing on the garden
  const rawRoofs: any[] = levelRaw ? (Array.isArray(levelRaw.roofs) ? levelRaw.roofs : []) : truthy(site0.roofs) ? site0.roofs : truthy(site0.roof) ? [site0.roof] : [];
  continueRoofs(roofs, rawRoofs, outFloors, (m) => { throw new HouseError(m); });     // before the posts: they reach up to its eaves
  roofs.forEach((r, i) => {
    if (!isObj(rawRoofs[i]) || !has(rawRoofs[i], 'posts')) return;
    const fz = outFloors.find((f) => f.id === r.floor)?.z ?? null;
    const p = postsOf(rawRoofs[i].posts, r, r.src, grade, fz, (m) => { throw new HouseError(m); });
    if (p) r.posts = p;
  });
  if (has(site0, 'card')) warn('site.card is not read any more (home-studio works the site values out itself); it is ignored');

  const site: Site = {
    ...site0,
    grade,
    plot: has(site0, 'plot') ? rect(site0.plot, 'site.plot') : [fp[0] - 10, fp[1] - 10, fp[2] + 10, fp[3] + 10],
    footprint: fp.map((v) => round(v, 3)) as Rect,
    ground: site0.ground === false ? false : site0.ground === undefined || site0.ground === null ? 'ground' : String(site0.ground),
    roofs,
    outdoor: items(site0.outdoor, 'site', 'outdoor', ids, 'site.outdoor'),
  };
  delete (site as any).roof;
  delete (site as any).card;
  delete (site as any).features;
  delete (site as any).ramps;
  delete (site as any).plantings;
  delete (site as any).terrain;
  delete (site as any).parcel;
  delete (site as any).registration;
  delete (site as any).limits;
  delete (site as any).within;
  if (within) site.within = within;
  const limits = parseLimits(site0.limits, (m) => { throw new HouseError(m); });
  if (limits.length) site.limits = limits;
  if (has(site0, 'registration') && site0.registration !== null) site.registration = registrationOf(site0.registration);
  delete (site as any).datum;
  if (has(site0, 'datum') && site0.datum !== null) {
    site.datum = num(site0.datum, 'site.datum');
    const reg = site.registration;
    // the survey points' height wins: the one they state, else the one their heights give (src/io/heights-place.ts houseZero)
    const survey = reg ? reg.datum || (reg.controls.some((c) => c.local_z !== undefined && c.survey_z !== undefined) ? fitDatum(reg.controls.map((c) => ({ local: c.local, survey: c.survey, localZ: c.local_z, surveyZ: c.survey_z })), UNIT_FACTOR[reg.units]) : null) : null;
    if (survey !== null && Math.abs(survey - site.datum) > 0.005) warn(`site.datum (${site.datum} m) and the survey points' height of the house's zero above the sea (${Math.round(survey * 1000) / 1000} m) differ: the survey points' is used (remove site.datum)`);
  }
  if (has(site0, 'parcel') && site0.parcel !== null) site.parcel = parcelOf(site0.parcel);
  const tr = terrain(site0.terrain, site.plot, (m) => { throw new HouseError(m); }, warn);
  if (tr) site.terrain = tr;
  if (has(site0, 'ramps') && site0.ramps !== null) site.ramps = ramps(site0.ramps, (m) => { throw new HouseError(m); });
  if (has(site0, 'plantings') && site0.plantings !== null) { const ps = plantings(site0.plantings, (m) => { throw new HouseError(m); }); if (ps.length) site.plantings = ps; }
  if (has(site0, 'features') && site0.features !== null) {
    site.features = features(site0.features, (i) => ids.get(uidKey('site', 'features', i))!, floorIds, (m) => { throw new HouseError(m); });
  }
  // railings on a stair (#764): the line and heights of the flight's side, from..to; held at the stair's floor
  for (const f of site.features ?? []) {
    if (f.type !== 'railing' || !f.stair) continue;
    const hit = stairNamed(outFloors, f.stair);
    if (!hit) throw new HouseError(`${f.src} (railing): stair: no stair '${f.stair}' (a stair's id, or its place like "ground.stairs[0]"; the stairs: ${outFloors.flatMap((x) => x.stairs.map((st) => (st as { id?: string }).id ?? st.src)).join(', ') || 'none'})`);
    const line = trimRail(stairRailStops(hit.st, hit.fl.height, f.side ?? 'right'), f.from, f.to);
    f.points = line.map((q) => { const p = toSite(hit.fl.frame, q); return [round(p[0], 4), round(p[1], 4)] as P2; });
    f.zs = line.map((q) => round(q[2], 4));
    f.level = hit.fl.id;
  }
  // window wells (#890): from the floor over the one they belong to one looks down on them
  for (const fl of outFloors) {
    const wells = floorWells(fl);
    if (!wells.length) continue;
    const over = stackOf(outFloors, fl).filter((x) => x.z > fl.z + 1e-6).sort((p, q) => p.z - q.z)[0];
    if (over) over.wells_below = [...(over.wells_below ?? []), ...wells];
  }
  // railings held at a floor (#762): its plan draws them, in the floor's own coordinates (a turned building's, #603)
  for (const fl of outFloors) {
    const held = (site.features ?? []).filter((x) => x.type === 'railing' && (x.level === fl.id || (x.on && site.features!.find((d) => d.uid === x.on)?.level === fl.id)));
    if (held.length) fl.railings = fl.frame ? held.map((x) => ({ ...x, points: x.points.map((q) => toOwn(fl.frame, q)) })) : held;
  }
  if (site.terrain && site.features?.some((f) => f.type === 'pool')) site.terrain.lines.push(...poolPads(site.features, site.plot));   // a pool pins the ground round it (#161)
  for (const k of ['center', 'outdoor_center'] as const) if (has(site0, k)) site[k] = pt(site0[k], `site.${k}`) as P2;
  for (const k of ['latitude', 'longitude', 'lift'] as const) if (has(site0, k) && site0[k] !== null) site[k] = num(site0[k], `site.${k}`);
  const geo = geoOf(site0, site, warn);
  delete (site as any).geo;
  if (geo) { site.geo = geo; site.latitude = geo.lat; site.longitude = geo.lon; }
  delete (site as any).climate;
  const climate = parseClimate(site0.climate, (m) => { throw new HouseError(m); });
  if (climate) site.climate = climate;
  delete (site as any).context;
  if (has(site0, 'context') && site0.context !== null) {
    if (typeof site0.context !== 'string' || !site0.context.trim()) throw new HouseError('site.context: the path of a GeoJSON file of neighbouring buildings');
    site.context = site0.context;
  }
  if (has(site0, 'rain')) {
    const r = site0.rain;
    if (!isObj(r)) throw new HouseError('site.rain must be a mapping {axis, ridge, half, eave, slope, low}');
    const out: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(r)) out[k] = k === 'axis' ? String(v) : num(v, `site.rain.${k}`);
    site.rain = out;
  }

  // the roof level as the editor lists it: on the house's top floor; an old file's roofs make one that is not in the file yet
  let roofLevel: RoofLevel | null = null;
  if (levelRaw || roofs.length) {
    const top = mainFloors(outFloors).reduce((m, f) => (f.z > m.z ? f : m));
    roofLevel = {
      id: levelId ?? freeLevelId({ floors }),
      name: levelRaw && truthy(levelRaw.name) ? String(levelRaw.name) : 'Roof',
      z: round(top.z + top.height, 3),
      on: top.id,
      src: levelRaw ? `floors[${allFloors.length - 1}]` : null,
    };
  }

  const mats: Record<string, MaterialSpec> = {};
  if (house.materials !== undefined && house.materials !== null && !isObj(house.materials)) throw new HouseError('materials must be a mapping of id to {color ...}');
  for (const [k, v] of Object.entries(house.materials || {})) {
    if (!isObj(v) || !has(v, 'color')) throw new HouseError(`material ${k} needs a color (#rrggbb)`);
    if (has(v, 'paint')) { const why = paintProblem(v.paint); if (why) throw new HouseError(`material ${k}: ${why}`); }
    mats[k] = v as MaterialSpec;
  }
  // the house's own furniture models (#418): a bad one is left out with a warning, so the house still opens
  const models: Record<string, ModelSpec> = {};
  if (house.models !== undefined && house.models !== null && !isObj(house.models)) throw new HouseError('models must be a mapping of id to a model {name, category, size, materials, parts}');
  for (const [k, v] of Object.entries(house.models || {})) {
    const r = MODEL_ID.test(k) ? parseModelSpec(v) : { ok: false as const, problems: ['the id is lowercase letters, digits and -, at most 48'] };
    if (r.ok) models[k] = r.spec;
    else warn(`models.${k}: ${r.problems.join('; ')}`);
  }
  // what belongs to a building (#857) and names none that is here: kept, and said
  const here = new Set(['house', ...outFloors.map((f) => f.building).filter(Boolean)]);
  for (const x of [...(site.features ?? []), ...((site.outdoor ?? []) as Item[])] as { src: string; building?: unknown }[]) {
    if (x.building !== undefined && x.building !== null && !here.has(x.building as string)) warn(`${x.src}: building: there is no building '${x.building}' (what it belongs to)`);
  }
  for (const it of [...outFloors.flatMap((f) => [...f.furniture, ...f.devices, ...f.lamps]), ...((site.outdoor ?? []) as Item[])]) {
    const m = typeof it.model === 'string' && it.model.startsWith(HOUSE_MODEL) ? it.model.slice(HOUSE_MODEL.length) : null;
    if (m !== null && !Object.hasOwn(models, m)) warn(`${it.src}: this house has no valid model '${m}' under models:`);
  }
  const language = get(house, 'language', 'en');
  let foundation = has(house, 'foundation') && house.foundation !== null ? foundationOf(house.foundation) : null;
  if (foundation && site.within && site.within.on_floor > 0) { foundation = null; warn('foundation: the home stands on another storey of its building (site.within), so it has none of its own: ignored'); }
  // a detached building's own (#640): on its entry in `buildings:`, which framesOf has checked
  const ofBuildings = Object.fromEntries(((house.buildings ?? []) as any[]).flatMap((e, i) => (e.foundation === undefined || e.foundation === null ? [] : [[String(e.name).trim(), foundationOf(e.foundation, `buildings[${i}].foundation`)]])));
  let views: ReturnType<typeof viewsOf> = [], paths: ReturnType<typeof pathsOf> = [], sections: ReturnType<typeof sectionsOf> = [], sheets: ReturnType<typeof sheetsOf> = [];
  try { views = viewsOf(house.views); paths = pathsOf(house.paths, views); sections = sectionsOf(house.sections); sheets = sheetsOf(house.sheets); } catch (e) { throw new HouseError((e as Error).message); }
  const rules = parseRules((house.inspect as { rules?: unknown } | null | undefined)?.rules, warn);
  const haEnt = haEntitiesOf(house.ha_entities), haSens = haSensorsOf(house.ha_sensors);
  let parts: ReturnType<typeof resolveParts> = [];
  try { parts = resolveParts(raw, partsOf(raw)); } catch (e) { if (e instanceof PartError) throw new HouseError(e.message); throw e; }   // places in the file as written (#843)
  nameOpenings(outFloors, parts);
  const result: House = {
    format: 1,
    name: truthy(house.house) ? String(house.house) : truthy(house.name) ? String(house.name) : 'House',
    language: language === null ? 'en' : String(language),
    defaults: d,
    site,
    ...(foundation ? { foundation } : {}),
    ...(Object.keys(ofBuildings).length ? { buildingFoundations: ofBuildings } : {}),
    materials: mats,
    ...(Object.keys(models).length ? { models } : {}),
    floors: outFloors,
    ...(roofLevel ? { roofLevel } : {}),
    ...(house.hidden_export === true ? { hiddenExport: true } : {}),
    ...(Object.keys(localStyles).length ? { openingStyles: localStyles } : {}),
    ...(views.length ? { views } : {}),
    ...(paths.length ? { paths } : {}),
    ...(sections.length ? { sections } : {}),
    ...(sheets.length ? { sheets } : {}),
    ...(haEnt ? { ha_entities: haEnt } : {}),
    ...(haSens ? { ha_sensors: haSens } : {}),
    ...(installs.length ? { installs } : {}),
    ...(has(house, 'heat') && house.heat !== null ? { heat: heatSettingsOf(house.heat, heatFail) } : {}),
    ...(has(house, 'radio') && house.radio !== null ? { radio: radioSettingsOf(house.radio, heatFail) } : {}),
    ...(Object.keys(rules).length ? { rules } : {}),
    ...(parts.length ? { parts } : {}),
    grid: house.grid ?? null,
    ...(has(house, 'energy') && house.energy !== null ? { energy: energySettingsOf(house.energy, heatFail) } : {}),   // (#959)
    ...((who) => (who.length ? { people: who } : {}))(peopleOf(house.people)),   // (#967)
    ...(Array.isArray(house.circuits) && house.circuits.length ? { circuits: circuitsOf(house.circuits) } : {}),
    car: house.car ?? null,
    extra: house.extra ?? house.twin ?? null,
  };
  if (opts.warnings && result.site.terrain) for (const m of soilWarnings(result)) warn(m);   // soil over a door or window (#158)
  if (opts.warnings) for (const m of wallThicknessWarnings(result)) warn(m);   // implausibly thick walls (#625)
  if (opts.warnings) for (const m of wallHeightWarnings(house.floors)) warn(m);   // a height on an outer wall (#888)
  if (opts.warnings) for (const m of belowWarnings(result)) warn(m);
  if (opts.warnings) for (const m of buildupWarnings(result)) warn(m);   // build-up layers that do not fill the slab (#37)
  return result;
}
