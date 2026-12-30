// site.features: the garden drawn as lines (paths, roads, fences, hedges, garden walls ...) and areas
// (lawns, paving, decks, beds, ponds, terraces). Reads the house file's list into SiteFeature
// (src/core/spec.ts) with every default filled in, and says clearly what is wrong with an entry.

import { MOISTURES, SOILS } from './climate.ts';
import { lenRaw, lenText } from './display-units.ts';
import type { AreaFeatureType, Gate, PathProfile, Railing, Retain, LineFeatureType, P2, Side, SiteFeature } from './spec.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';
import { ccw, clean, lengthOf } from '../geom/site-shape.ts';
import { bedPlants, plantKeysProblem } from './plant-identity.ts';
import { STAIR_RAIL_HEIGHT } from '../geom/stair-railing.ts';

type Fail = (msg: string) => never;

interface Def {
  shape: 'line' | 'area';
  material: string;
  width?: number;
  height?: number;
  radius?: (w: number) => number;   // default corner radius
}

/** What each type is and its defaults. */
export const FEATURE_TYPES: Record<LineFeatureType | AreaFeatureType, Def> = {
  path: { shape: 'line', material: 'slabs', width: 0.9, radius: (w) => w },
  road: { shape: 'line', material: 'asphalt', width: 4.0, radius: (w) => w },
  driveway: { shape: 'line', material: 'pavers', width: 3.0, radius: (w) => w },
  kerb: { shape: 'line', material: 'concrete', width: 0.12, height: 0.12 },
  edging: { shape: 'line', material: 'stone', width: 0.05, height: 0.04 },
  fence: { shape: 'line', material: 'fence', width: 0.05, height: 1.2 },
  hedge: { shape: 'line', material: 'hedge', width: 0.7, height: 1.4, radius: (w) => w },
  wall: { shape: 'line', material: 'brick', width: 0.25, height: 1.0 },
  rail: { shape: 'line', material: 'steel', width: 0.05, height: 0.9 },
  railing: { shape: 'line', material: 'steel', width: 0.05, height: 1.0 },
  lawn: { shape: 'area', material: 'lawn' },
  paving: { shape: 'area', material: 'pavers' },
  deck: { shape: 'area', material: 'decking', height: 0.2 },
  bed: { shape: 'area', material: 'soil', height: 0.05 },
  water: { shape: 'area', material: 'pond' },
  terrace: { shape: 'area', material: 'slabs', height: 0.45 },
  pool: { shape: 'area', material: 'pool_tile' },
};

/** The paving patterns and the material each draws with (the card draws the pattern of the id). */
export const PAVING: Record<string, string> = { herringbone: 'pavers_herringbone', stretcher: 'pavers', slabs: 'slabs', gravel: 'gravel' };
const PAVING_MATERIAL: Record<string, string> = { herringbone: 'pavers', stretcher: 'pavers', slabs: 'slabs', gravel: 'gravel' };

/** Keys every feature takes, and the keys only some types take. Anything else not listed in
 *  PASS is an error, so a typo doesn't go unnoticed. */
const COMMON = ['type', 'id', 'name', 'points', 'material', 'z', 'level', 'radius', 'building'];
export const ONLY: Record<string, string[]> = {
  width: ['path', 'road', 'driveway', 'kerb', 'edging', 'fence', 'hedge', 'wall', 'rail', 'railing'],
  thickness: ['wall', 'fence'],
  closed: ['path', 'road', 'driveway', 'kerb', 'edging', 'fence', 'hedge', 'wall', 'rail', 'railing'],
  height: ['kerb', 'edging', 'fence', 'hedge', 'wall', 'rail', 'railing', 'deck', 'bed', 'terrace'],
  style: ['fence', 'railing'],
  spacing: ['fence', 'rail', 'railing'],
  handrail: ['railing'],
  on: ['railing'],
  stair: ['railing'],
  side: ['railing'],
  from: ['railing'],
  to: ['railing'],
  centre: ['road'],
  gates: ['fence', 'wall', 'hedge'],
  pattern: ['paving'],
  fill: ['bed'],
  colors: ['bed'],
  density: ['bed'],
  // what grows there (#1014, plant-identity.ts)
  plants: ['bed'],
  plant: ['hedge'],
  cultivar: ['hedge'],
  planted: ['hedge'],
  soil: ['bed'],
  moisture: ['bed'],
  depth: ['water', 'pool'],
  rim: ['water', 'wall', 'pool'],
  sides: ['deck', 'terrace'],
  under: ['deck'],
  steps: ['deck', 'terrace', 'pool'],
  railing: ['deck', 'terrace'],
  kerbs: ['path', 'driveway'],
  profile: ['path', 'driveway'],
  widths: ['path', 'road', 'driveway'],
  retain: ['wall'],
};
/** How far the ground round a pool is held flat past its outline: the coping (0.35 m) and a little more. */
export const POOL_PAD = 0.45;

/** The outline (counter-clockwise) moved outwards by d, corners mitred (at most 3 d out). */
export function growRing(ring: P2[], d: number): P2[] {
  const n = ring.length;
  return ring.map((p, i) => {
    const a = ring[(i + n - 1) % n], b = ring[(i + 1) % n];
    const norm = (u: P2, v: P2): P2 => { const l = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1; return [(v[1] - u[1]) / l, -(v[0] - u[0]) / l]; };
    const n0 = norm(a, p), n1 = norm(p, b);
    const k = Math.max(1 + n0[0] * n1[0] + n0[1] * n1[1], 1 / 3);   // the miter vector (n0 + n1) / (1 + n0.n1), capped
    return [p[0] + (d * (n0[0] + n1[0])) / k, p[1] + (d * (n0[1] + n1[1])) / k] as P2;
  });
}

/** The flat pads a terrain holds for the site's pools (#161): each pool pins the ground round it at its rim level
 *  (`z` above the garden's level), so the solver sees an ordinary flat pad. A pool held at a floor's level (`level`)
 *  does not. Derived, never written to the file. */
export function poolPads(feats: SiteFeature[], plot: [number, number, number, number]): { uid: string; src: string; name: string; points: P2[]; h: number; closed: true; flat: true; derived: 'pool' }[] {
  return feats.filter((f) => f.type === 'pool' && !f.level).map((f) => ({
    uid: `${f.uid}:pad`, src: f.src, name: `${f.name} pad`, h: f.z, closed: true as const, flat: true as const, derived: 'pool' as const,
    points: growRing(f.points, POOL_PAD).map(([x, y]) => [Math.min(Math.max(x, plot[0]), plot[2]), Math.min(Math.max(y, plot[1]), plot[3])] as P2),
  }));
}

/** For the viewer, passed on as they are. */
export const PASS = ['entity', 'kind', 'alert', 'alert_text'];
/** The marks of measured and estimated quantities (certainty-format.ts reads and checks them). */
const MARKS = ['confirmed', 'guessed', 'provenance'];

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SIDES: Side[] = ['n', 's', 'e', 'w'];

export function features(list: unknown, ids: (i: number) => string, floorIds: string[], fail0: (m: string) => never): SiteFeature[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) fail0('site.features: must be a list of features ({type: path, points: [[x, y], ...], width: 1.2} ...)');
  const out = (list as unknown[]).map((e, i) => feature(e, `site.features[${i}]`, ids(i), floorIds, fail0));
  // a railing on a deck or terrace (#762): `on` names one by its uid (or its name)
  for (const f of out) {
    if (f.type !== 'railing' || !f.on) continue;
    const by = out.find((x) => x.uid === f.on) ?? out.find((x) => x.name === f.on);
    if (!by || (by.type !== 'deck' && by.type !== 'terrace')) fail0(`${f.src} (railing): on: no deck or terrace '${f.on}' (the decks and terraces: ${out.filter((x) => x.type === 'deck' || x.type === 'terrace').map((x) => x.uid).join(', ') || 'none'})`);
    f.on = by!.uid;
    if (f.level) fail0(`${f.src} (railing): give on (a deck it stands on) or level (a floor), not both`);
  }
  return out;
}

/** A railing's own defaults by style (#762): its material and the most between its posts. */
export function railingDefaults(style: string): { material: string; spacing: number } {
  return { material: style === 'panel' ? 'timber' : style === 'mesh' || style === 'bars' || style === 'rail' ? 'steel' : style === 'glass' ? 'glass' : 'fence',
    spacing: style === 'panel' ? 1.8 : style === 'rail' ? 1.5 : 2.0 };
}
export const RAILING_STYLES = ['bars', 'glass', 'panel', 'board', 'picket', 'mesh', 'rail'] as const;

function feature(e: unknown, src: string, uid: string, floorIds: string[], fail0: (m: string) => never): SiteFeature {
  if (!isObj(e)) fail0(`${src}: must be a mapping {type, points ...}`);
  const type = e.type as LineFeatureType | AreaFeatureType;
  const def = FEATURE_TYPES[type];
  if (!def) fail0(`${src}: unknown feature type ${JSON.stringify(e.type)} (one of ${Object.keys(FEATURE_TYPES).join(', ')})`);
  const where = `${src} (${type})`;
  const fail: Fail = (m) => fail0(`${where}: ${m}`);
  for (const k of Object.keys(e)) {
    if (COMMON.includes(k) || PASS.includes(k) || MARKS.includes(k)) continue;
    if (ONLY[k]) { if (!ONLY[k].includes(type)) fail(`'${k}' is only for ${ONLY[k].join(', ')}${type === 'bed' && ['plant', 'cultivar', 'planted'].includes(k) ? ': a bed lists what grows in it under plants' : ''}`); continue; }
    fail(`'${k}' is not a key of a garden feature (keys: ${[...COMMON, ...Object.keys(ONLY).filter((x) => ONLY[x].includes(type)), ...PASS].join(', ')})`);
  }
  const num = (k: string, dflt: number, min = -Infinity, strict = false): number => {
    const v = e[k];
    if (v === undefined || v === null) return dflt;
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${k} must be a number, got ${JSON.stringify(v)}`);
    if (strict ? v <= min : v < min) fail(`${k} must be ${strict ? 'more than' : 'at least'} ${min}, got ${v}`);
    return v as number;
  };
  const str = (k: string, dflt: string | null): string | null => {
    const v = e[k];
    if (v === undefined) return dflt;
    if (v === null || v === false) return null;
    if (typeof v !== 'string' || !v) fail(`${k} must be a material id or "#rrggbb", got ${JSON.stringify(v)}`);
    return v as string;
  };
  const oneOf = <T extends string>(k: string, opts: readonly T[], dflt: T): T => {
    const v = e[k] ?? dflt;
    if (!opts.includes(v)) fail(`${k} must be one of ${opts.join(', ')}, got ${JSON.stringify(v)}`);
    return v as T;
  };

  // a railing on a stair (#764) takes its line from the flight (normalize, after the floors): no points of its own
  const onStair = type === 'railing' && e.stair !== undefined && e.stair !== null;
  if (onStair) {
    if (typeof e.stair !== 'string' || !e.stair) fail('stair is the id of the stair it follows (or its place, "ground.stairs[0]")');
    if (e.points !== undefined) fail('a railing on a stair takes its line from the stair: leave points out (from and to move its ends along it)');
    for (const k of ['level', 'on', 'closed'] as const) if (e[k] !== undefined && e[k] !== null) fail(`a railing on a stair stands on its treads: leave ${k} out`);
  } else for (const k of ['side', 'from', 'to']) if (e[k] !== undefined && e[k] !== null) fail(`'${k}' is for a railing on a stair (give stair too)`);
  // the points
  const raw = onStair ? [[0, 0], [1, 0]] : e.points;
  const need = def.shape === 'line' ? 2 : 3;
  if (!Array.isArray(raw) || raw.length < need) fail(`points must be a list of at least ${need} [x, y] points${def.shape === 'area' ? ' (its outline)' : ' (its centre line)'}`);
  (raw as unknown[]).forEach((q, k) => {
    if (!Array.isArray(q) || q.length !== 2 || !q.every((c) => typeof c === 'number' && Number.isFinite(c))) fail(`points[${k}] must be [x, y], got ${JSON.stringify(q)}`);
  });
  const given = (raw as number[][]).map((q) => [q[0], q[1]] as P2);
  const first = given[0], last = given.at(-1)!;
  const loops = given.length > 2 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6;
  const closed = def.shape === 'area' || e.closed === true || loops;
  if (e.closed !== undefined && typeof e.closed !== 'boolean') fail('closed must be true or false');
  let points = clean(given, closed);
  if (points.length < need) fail(`points: needs ${need} different points, got ${points.length}`);
  if (def.shape === 'area') {
    if (selfCrossing(points)) fail('its outline crosses itself');
    points = ccw(points);
    if (Math.abs(points.reduce((s, p, k) => { const q = points[(k + 1) % points.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) < 1e-6) fail('its outline has no area');
  }

  const out: SiteFeature = {
    uid, src, type, shape: def.shape,
    name: e.name !== undefined && e.name !== null && e.name !== '' ? String(e.name) : type[0].toUpperCase() + type.slice(1),
    points, closed,
    radius: 0, material: def.material, z: num('z', 0),
  };
  if (e.level !== undefined && e.level !== null) {
    if (!floorIds.includes(String(e.level))) fail(`level: no floor '${e.level}' (the floors: ${floorIds.join(', ')})`);
    out.level = String(e.level);
  }
  if (e.building !== undefined && e.building !== null) {
    if (typeof e.building !== 'string' || !e.building) fail('building is the building it belongs to (a detached building\'s name, or house)');
    out.building = e.building as string;
  }
  if (def.shape === 'line') {
    if (e.width !== undefined && e.thickness !== undefined) fail('give width or thickness, not both');
    out.width = e.thickness !== undefined ? num('thickness', def.width!, 0, true) : num('width', def.width!, 0, true);
  }
  if (def.height !== undefined) out.height = num('height', def.height, 0, !(type === 'wall' && e.retain));   // a retaining wall may have no parapet
  out.radius = num('radius', def.radius ? def.radius(out.width ?? 0) : 0, 0);

  if (type === 'fence') {
    out.style = oneOf('style', ['picket', 'board', 'panel', 'mesh', 'glass'] as const, 'picket');
    if (e.material === undefined) { if (out.style === 'panel') out.material = 'timber'; else if (out.style === 'mesh') out.material = 'steel'; else if (out.style === 'glass') out.material = 'glass'; }
  }
  if (type === 'railing') {
    out.style = oneOf('style', RAILING_STYLES, 'bars');
    const dflt = railingDefaults(out.style);
    if (e.material === undefined) out.material = dflt.material;
    out.spacing = num('spacing', dflt.spacing, 0.3);
    if (e.handrail !== undefined && e.handrail !== null && typeof e.handrail !== 'boolean') fail('handrail must be true or false');
    out.handrail = e.handrail === true;
    if (e.on !== undefined && e.on !== null) { if (typeof e.on !== 'string' || !e.on) fail('on must be the uid of the deck or terrace it stands on'); out.on = e.on; }
    if (onStair) {
      out.stair = e.stair as string;
      out.side = oneOf('side', ['left', 'right'] as const, 'right');
      for (const k of ['from', 'to'] as const) {
        const v = num(k, k === 'from' ? 0 : 1);
        if (v < 0 || v > 1) fail(`${k} is a fraction of the stair's railing line, 0 to 1, got ${v}`);
        out[k] = v;
      }
      if (out.to! - out.from! < 0.01) fail(`from (${out.from}) must be before to (${out.to})`);
      if (e.height === undefined || e.height === null) out.height = STAIR_RAIL_HEIGHT;
      out.points = [];
    }
  }
  if (type === 'road') out.centre = oneOf('centre', ['dashed', 'solid', 'none'] as const, 'dashed');
  if (type === 'fence' || type === 'rail') out.spacing = num('spacing', type === 'rail' ? 1.5 : out.style === 'panel' ? 1.8 : 2.0, 0.3);
  if (type === 'paving') {
    out.pattern = oneOf('pattern', ['herringbone', 'stretcher', 'slabs', 'gravel'] as const, 'stretcher');
    out.material = PAVING_MATERIAL[out.pattern];
  }
  if (type === 'bed') {
    out.fill = oneOf('fill', ['soil', 'mulch'] as const, 'soil');
    out.material = out.fill === 'mulch' ? 'bark_mulch' : 'soil';
    if (e.colors !== undefined && e.colors !== null) {
      if (!Array.isArray(e.colors) || !e.colors.length || e.colors.some((c) => typeof c !== 'string' || !c)) fail('colors is a list of material ids or "#rrggbb"');
      out.colors = e.colors as string[];
    }
    if (e.density !== undefined && e.density !== null) {
      out.density = num('density', 7, 0);
      if (out.density > 30) fail('density is at most 30 plants per square metre');
    }
    if (e.soil !== undefined && e.soil !== null) out.soil = oneOf('soil', SOILS, 'unknown');
    if (e.moisture !== undefined && e.moisture !== null) out.moisture = oneOf('moisture', MOISTURES, 'normal');
  }
  if (type === 'bed' && e.plants !== undefined && e.plants !== null) out.plants = bedPlants(e.plants, fail);
  if (type === 'hedge') {
    const why = plantKeysProblem(e);
    if (why) fail(why.message);
    if (e.plant) out.plant = e.plant;
    if (e.cultivar) out.cultivar = e.cultivar;
    if (e.planted !== undefined && e.planted !== null) out.planted = String(e.planted);
  }
  if (type === 'water') { out.depth = num('depth', 0.5, 0, true); out.rim = str('rim', 'stone'); }
  if (type === 'pool') { out.depth = num('depth', 1.4, 0.2); out.rim = str('rim', 'stone'); out.steps = steps(e.steps, fail); }
  if (type === 'wall') out.rim = str('rim', 'concrete');
  if (type === 'wall' && e.retain !== undefined && e.retain !== null && e.retain !== false) {
    out.retain = retain(e.retain, fail);
    if (e.height === undefined || e.height === null) out.height = 0;   // a retaining wall's parapet: none by default
    if (Array.isArray(e.gates) && e.gates.length) fail('retain: a retaining wall cannot have gates');
  }
  if (type === 'deck' || type === 'terrace') {
    out.sides = str('sides', type === 'deck' ? 'timber' : 'stone');
    out.steps = steps(e.steps, fail);
    out.railing = railing(e.railing, fail);
  }
  if (type === 'deck' && e.under !== undefined && e.under !== null && e.under !== 'solid') {
    if (e.under !== 'posts') fail(`under must be solid or posts (a deck on posts, open beneath), got ${JSON.stringify(e.under)}`);
    out.under = 'posts';
  }
  out.material = str('material', out.material) ?? fail('material cannot be none');

  if (type === 'path' || type === 'road' || type === 'driveway') out.widths = widths(e.widths, out.points.length, fail);
  if (type === 'path' || type === 'driveway') { out.kerbs = kerbs(e.kerbs, fail); out.profile = profile(e.profile, out.points.length, fail); }
  if (e.gates !== undefined && e.gates !== null) out.gates = gates(e.gates, out, fail);
  for (const k of PASS) if (e[k] !== undefined) out[k] = e[k];
  return out;
}

export const STYLES = ['picket', 'board', 'panel', 'mesh', 'glass', 'bars'] as const;

/** `retain: {upper, lower}` (#160): the ground's height above grade on the wall's left and right side. */
function retain(v: unknown, fail: Fail): Retain {
  if (!isObj(v)) fail('retain must be {upper, lower}: the ground\'s height above the garden\'s level on the wall\'s left (upper) and right (lower) side, looking along it');
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'upper' && k !== 'lower' && k !== 'stations') fail(`retain: '${k}' is not a key (upper, lower, stations)`);
  const n = (k: 'upper' | 'lower') => {
    const x = o[k] ?? 0;
    if (typeof x !== 'number' || !Number.isFinite(x)) fail(`retain.${k} must be a number (metres above the garden's level), got ${JSON.stringify(o[k])}`);
    return x as number;
  };
  const out: Retain = { upper: n('upper'), lower: n('lower') };
  if (o.stations !== undefined && o.stations !== null) {
    if (!Array.isArray(o.stations) || o.stations.length < 2) fail('retain.stations must be a list of at least 2 {at, upper, lower}: the heights at metres along the wall');
    const st = (o.stations as unknown[]).map((s, i) => {
      if (!isObj(s)) return fail(`retain.stations[${i}] must be {at, upper, lower}`);
      for (const k of Object.keys(s)) if (k !== 'at' && k !== 'upper' && k !== 'lower') fail(`retain.stations[${i}]: '${k}' is not a key (at, upper, lower)`);
      for (const k of ['at', 'upper', 'lower']) if (typeof s[k] !== 'number' || !Number.isFinite(s[k])) fail(`retain.stations[${i}].${k} must be a number`);
      if ((s.at as number) < 0) fail(`retain.stations[${i}].at must be 0 or more (metres along the wall)`);
      return { at: s.at as number, upper: s.upper as number, lower: s.lower as number };
    });
    for (let i = 1; i < st.length; i++) if (!(st[i].at > st[i - 1].at)) fail('retain.stations must run along the wall: each "at" greater than the one before');
    out.stations = st;
  }
  return out;
}

/** A retaining wall's heights at `s` metres along its line: linear between its stations (held beyond the first and last), else constant. */
export function retainAt(r: Retain, s: number): { upper: number; lower: number } {
  const st = r.stations;
  if (!st?.length || s <= st[0].at) return st?.length ? { upper: st[0].upper, lower: st[0].lower } : { upper: r.upper, lower: r.lower };
  for (let i = 1; i < st.length; i++) if (s <= st[i].at) {
    const a = st[i - 1], b = st[i], u = (s - a.at) / (b.at - a.at);
    return { upper: a.upper + (b.upper - a.upper) * u, lower: a.lower + (b.lower - a.lower) * u };
  }
  const e = st[st.length - 1];
  return { upper: e.upper, lower: e.lower };
}

/** `railing: true`, or {style, height, material, sides, gaps}: fence styles round a deck's or terrace's free sides. */
function railing(v: unknown, fail: Fail): Railing | null {
  if (v === undefined || v === null || v === false) return null;
  const o = v === true ? {} : v;
  if (!isObj(o)) fail('railing must be true or {style, height, material, sides, gaps}');
  for (const k of Object.keys(o)) if (!['style', 'height', 'material', 'sides', 'gaps'].includes(k)) fail(`railing: '${k}' is not a key (style, height, material, sides, gaps)`);
  const style = o.style ?? 'picket';
  if (!STYLES.includes(style)) fail(`railing.style must be one of ${STYLES.join(', ')}, got ${JSON.stringify(style)}`);
  const height = o.height ?? 1.0;
  if (typeof height !== 'number' || !(height > 0)) fail(`railing.height must be a positive number, got ${JSON.stringify(height)}`);
  if (o.material !== undefined && (typeof o.material !== 'string' || !o.material)) fail(`railing.material must be a material id or "#rrggbb", got ${JSON.stringify(o.material)}`);
  const out: Railing = { style, height, material: o.material ?? (style === 'panel' ? 'timber' : style === 'mesh' || style === 'bars' ? 'steel' : style === 'glass' ? 'glass' : 'fence') };
  if (o.sides !== undefined && o.sides !== null) {
    const l = typeof o.sides === 'string' ? [o.sides] : o.sides;
    if (!Array.isArray(l) || !l.every((s) => SIDES.includes(s))) fail(`railing.sides must be a list of n, s, e, w, got ${JSON.stringify(o.sides)}`);
    out.sides = l as Side[];
  }
  if (o.gaps !== undefined && o.gaps !== null) {
    if (!Array.isArray(o.gaps)) fail('railing.gaps must be a list of {side, width, offset}');
    out.gaps = o.gaps.map((g: unknown, k: number) => {
      if (!isObj(g)) fail(`railing.gaps[${k}] must be {side, width, offset}`);
      for (const key of Object.keys(g)) if (!['side', 'width', 'offset'].includes(key)) fail(`railing.gaps[${k}]: '${key}' is not a key (side, width, offset)`);
      if (!SIDES.includes(g.side)) fail(`railing.gaps[${k}].side must be one of n, s, e, w, got ${JSON.stringify(g.side)}`);
      const w = g.width ?? 1.0, off = g.offset ?? 0;
      if (typeof w !== 'number' || w <= 0) fail(`railing.gaps[${k}].width must be a positive number`);
      if (typeof off !== 'number') fail(`railing.gaps[${k}].offset must be a number`);
      return { side: g.side as Side, width: w, offset: off };
    });
  }
  return out;
}

/** A balcony's `railing` (#201): true (glass), false (none), or {style, height, material} like a deck's (no sides or gaps). */
export function balconyRailing(v: unknown, fail: Fail): boolean | { style: Railing['style']; height: number; material: string } {
  if (typeof v === 'boolean') return v;
  if (!isObj(v)) fail('railing is true, false or {style, height, material}');
  for (const k of ['sides', 'gaps']) if ((v as Record<string, unknown>)[k] !== undefined) fail(`railing: '${k}' is for a deck's railing; a balcony's runs the three free sides (style, height, material)`);
  const r = railing({ style: 'glass', ...(v as object) }, fail)!;
  return { style: r.style, height: r.height, material: r.material };
}

/** `profile: {stations: [{at, z} | {point, z}], max_slope, landings: [{at, length, z}]}` (#249). */
function profile(v: unknown, nPoints: number, fail: Fail): PathProfile | null {
  if (v === undefined || v === null || v === false) return null;
  if (!isObj(v)) fail('profile must be {stations: [{at: 0, z: 0}, ...], max_slope: 8, landings: [{at, length}]}');
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!['stations', 'max_slope', 'landings', 'runout'].includes(k)) fail(`profile: '${k}' is not a key (stations, max_slope, landings, runout)`);
  const nn = (x: unknown, what: string, min = -Infinity) => {
    if (typeof x !== 'number' || !Number.isFinite(x) || x < min) fail(`${what} must be a number${min > -Infinity ? ` of at least ${min}` : ''}, got ${JSON.stringify(x)}`);
    return x as number;
  };
  const st = o.stations ?? [];
  if (!Array.isArray(st)) fail('profile.stations must be a list of {at, z} (metres along the path, height above the garden\'s level) or {point, z}');
  const stations = (st as unknown[]).map((s, k) => {
    if (!isObj(s)) fail(`profile.stations[${k}] must be {at, z} or {point, z}`);
    for (const key of Object.keys(s)) if (!['at', 'point', 'z'].includes(key)) fail(`profile.stations[${k}]: '${key}' is not a key (at, point, z)`);
    if ((s.at === undefined) === (s.point === undefined)) fail(`profile.stations[${k}]: give 'at' (metres along the path) or 'point' (an index of points), not both`);
    const z = nn(s.z, `profile.stations[${k}].z`);
    if (s.point !== undefined) {
      const i = nn(s.point, `profile.stations[${k}].point`, 0);
      if (!Number.isInteger(i) || i >= nPoints) fail(`profile.stations[${k}].point must be an index 0..${nPoints - 1}, got ${i}`);
      return { point: i, z };
    }
    return { at: nn(s.at, `profile.stations[${k}].at`, 0), z };
  });
  const ln = o.landings ?? [];
  if (!Array.isArray(ln)) fail('profile.landings must be a list of {at, length, z}');
  const landings = (ln as unknown[]).map((l, k) => {
    if (!isObj(l)) fail(`profile.landings[${k}] must be {at, length, z}`);
    for (const key of Object.keys(l)) if (!['at', 'length', 'z'].includes(key)) fail(`profile.landings[${k}]: '${key}' is not a key (at, length, z)`);
    const out: { at: number; length: number; z?: number } = { at: nn(l.at, `profile.landings[${k}].at`, 0), length: nn(l.length, `profile.landings[${k}].length`, 0) };
    if (!(out.length > 0)) fail(`profile.landings[${k}].length must be more than 0`);
    if (l.z !== undefined) out.z = nn(l.z, `profile.landings[${k}].z`);
    return out;
  });
  if (!stations.length && !landings.some((l) => l.z !== undefined)) fail('profile needs at least one station (or a landing with a z)');
  const out: PathProfile = { stations, landings };
  if (o.max_slope !== undefined && o.max_slope !== null) { out.maxSlope = nn(o.max_slope, 'profile.max_slope', 0); if (!(out.maxSlope > 0)) fail('profile.max_slope must be more than 0 (percent)'); }
  if (o.runout !== undefined && o.runout !== null) out.runout = nn(o.runout, 'profile.runout', 0);
  return out;
}

/** `widths: [{at, width} | {point, width}]`: the width at stations along the centre line (#380). */
function widths(v: unknown, nPoints: number, fail: Fail): SiteFeature['widths'] {
  if (v === undefined || v === null || v === false) return null;
  if (!Array.isArray(v) || !v.length) fail('widths must be a list of {at, width} (metres along the path) or {point, width}');
  return (v as unknown[]).map((s, k) => {
    if (!isObj(s)) fail(`widths[${k}] must be {at, width} or {point, width}`);
    const o = s as Record<string, any>;
    for (const key of Object.keys(o)) if (!['at', 'point', 'width'].includes(key)) fail(`widths[${k}]: '${key}' is not a key (at, point, width)`);
    if ((o.at === undefined) === (o.point === undefined)) fail(`widths[${k}]: give 'at' (metres along the path) or 'point' (an index of points), not both`);
    if (typeof o.width !== 'number' || !(o.width > 0)) fail(`widths[${k}].width must be a number above 0, got ${JSON.stringify(o.width)}`);
    if (o.point !== undefined) {
      if (!Number.isInteger(o.point) || o.point < 0 || o.point >= nPoints) fail(`widths[${k}].point must be an index 0..${nPoints - 1}, got ${JSON.stringify(o.point)}`);
      return { point: o.point as number, width: o.width as number };
    }
    if (typeof o.at !== 'number' || !(o.at >= 0)) fail(`widths[${k}].at must be a number of at least 0, got ${JSON.stringify(o.at)}`);
    return { at: o.at as number, width: o.width as number };
  });
}

function steps(v: unknown, fail: Fail): SiteFeature['steps'] {
  if (v === undefined || v === null || v === false) return null;
  const o = typeof v === 'string' ? { side: v } : v;
  if (!isObj(o)) fail('steps must be a side (n, s, e or w) or {side, width, offset}');
  for (const k of Object.keys(o)) if (!['side', 'width', 'offset'].includes(k)) fail(`steps: '${k}' is not a key (side, width, offset)`);
  if (!SIDES.includes(o.side)) fail(`steps.side must be one of n, s, e, w, got ${JSON.stringify(o.side)}`);
  const w = o.width ?? 1.2, off = o.offset ?? 0;
  if (typeof w !== 'number' || w <= 0) fail(`steps.width must be a positive number, got ${JSON.stringify(w)}`);
  if (typeof off !== 'number') fail(`steps.offset must be a number, got ${JSON.stringify(off)}`);
  return { side: o.side, width: w, offset: off };
}

/** `kerbs: true` or {material, width, height}: thin strips along both edges (null: none). */
function kerbs(v: unknown, fail: Fail): SiteFeature['kerbs'] {
  if (v === undefined || v === null || v === false) return null;
  const o = v === true ? {} : v;
  if (!isObj(o)) fail('kerbs is true or {material, width, height}');
  for (const k of Object.keys(o)) if (!['material', 'width', 'height'].includes(k)) fail(`kerbs: '${k}' is not a key (material, width, height)`);
  const material = o.material ?? 'concrete', width = o.width ?? 0.05, height = o.height ?? 0.03;
  if (typeof material !== 'string' || !material) fail(`kerbs.material must be a material id or "#rrggbb", got ${JSON.stringify(material)}`);
  for (const [k, x] of [['width', width], ['height', height]] as const) if (typeof x !== 'number' || !Number.isFinite(x) || x <= 0) fail(`kerbs.${k} must be a positive number, got ${JSON.stringify(x)}`);
  return { material, width, height };
}

function gates(v: unknown, f: SiteFeature, fail: Fail): Gate[] {
  if (!Array.isArray(v)) fail('gates must be a list of gates ({at, width, entity ...})');
  const L = lengthOf(f.points, f.closed);
  const out = (v as unknown[]).map((g, k) => {
    const gw = `gates[${k}]`;
    if (!isObj(g)) fail(`${gw} must be a mapping {at, width ...}`);
    for (const key of Object.keys(g)) {
      if (!['at', 'width', 'hinge', 'opens', 'swing', 'open', 'height', 'material', 'name', 'entity'].includes(key)) {
        fail(`${gw}: '${key}' is not a key of a gate (at, width, hinge, opens, swing, open, height, material, name, entity)`);
      }
    }
    if (typeof g.at !== 'number') fail(`${gw}.at must be a number: metres along the line from its first point to the gate's middle`);
    const width = g.width ?? 1.0;
    if (typeof width !== 'number' || width <= 0) fail(`${gw}.width must be a positive number`);
    const gate: Gate = {
      at: g.at, width,
      hinge: g.hinge ?? 'start', opens: g.opens ?? 'left',
      swing: g.swing ?? 90, open: g.open ?? 0,
    };
    if (!['start', 'end'].includes(gate.hinge)) fail(`${gw}.hinge must be start or end`);
    if (!['left', 'right'].includes(gate.opens)) fail(`${gw}.opens must be left or right (looking along the line)`);
    if (typeof gate.swing !== 'number' || typeof gate.open !== 'number') fail(`${gw}: swing and open are degrees`);
    if (g.height !== undefined) { if (typeof g.height !== 'number' || g.height <= 0) fail(`${gw}.height must be a positive number`); gate.height = g.height; }
    if (g.material !== undefined) gate.material = String(g.material);
    if (g.name !== undefined) gate.name = String(g.name);
    if (g.entity !== undefined && g.entity !== null) {
      if (typeof g.entity !== 'string' || !/^[a-z_]+\.[a-z0-9_]+$/.test(g.entity)) fail(`${gw}.entity must be an entity id (binary_sensor.garden_gate), got ${JSON.stringify(g.entity)}`);
      gate.entity = g.entity;
    }
    const lo = gate.at - width / 2, hi = gate.at + width / 2;
    if (!f.closed && (lo < -1e-6 || hi > L + 1e-6)) fail(`${gw} (${lo.toFixed(2)} to ${lenText(hi, 2)} along) is not on the line (0 to ${lenText(L, 2)})`);
    if (f.closed && (gate.at < 0 || gate.at > L)) fail(`${gw}.at ${gate.at} is not on the line (0 to ${lenText(L, 2)} round it)`);
    return gate;
  });
  const s = [...out].sort((a, b) => a.at - b.at);
  for (let k = 1; k < s.length; k++) {
    if (s[k].at - s[k].width / 2 < s[k - 1].at + s[k - 1].width / 2 + 0.05) fail(`the gates at ${s[k - 1].at} and ${lenRaw(s[k].at)} overlap`);
  }
  return out;
}
