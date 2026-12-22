// site.features: the garden drawn as lines (paths, roads, fences, hedges, garden walls ...) and areas
// (lawns, paving, decks, beds, ponds, terraces). Reads the house file's list into SiteFeature
// (src/core/spec.ts) with every default filled in, and says clearly what is wrong with an entry.

import type { AreaFeatureType, Gate, Railing, LineFeatureType, P2, Side, SiteFeature } from './spec.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';
import { ccw, clean, lengthOf } from '../geom/site-shape.ts';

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
  lawn: { shape: 'area', material: 'lawn' },
  paving: { shape: 'area', material: 'pavers' },
  deck: { shape: 'area', material: 'decking', height: 0.2 },
  bed: { shape: 'area', material: 'soil', height: 0.05 },
  water: { shape: 'area', material: 'pond' },
  terrace: { shape: 'area', material: 'slabs', height: 0.45 },
};

/** The paving patterns and the material each draws with (the card draws the pattern of the id). */
export const PAVING: Record<string, string> = { herringbone: 'pavers_herringbone', stretcher: 'pavers', slabs: 'slabs', gravel: 'gravel' };
const PAVING_MATERIAL: Record<string, string> = { herringbone: 'pavers', stretcher: 'pavers', slabs: 'slabs', gravel: 'gravel' };

/** Keys every feature takes, and the keys only some types take. Anything else not listed in
 *  PASS is an error, so a typo doesn't go unnoticed. */
const COMMON = ['type', 'id', 'name', 'points', 'material', 'z', 'level', 'radius'];
const ONLY: Record<string, string[]> = {
  width: ['path', 'road', 'driveway', 'kerb', 'edging', 'fence', 'hedge', 'wall', 'rail'],
  thickness: ['wall', 'fence'],
  closed: ['path', 'road', 'driveway', 'kerb', 'edging', 'fence', 'hedge', 'wall', 'rail'],
  height: ['kerb', 'edging', 'fence', 'hedge', 'wall', 'rail', 'deck', 'bed', 'terrace'],
  style: ['fence'],
  spacing: ['fence', 'rail'],
  centre: ['road'],
  gates: ['fence', 'wall', 'hedge'],
  pattern: ['paving'],
  fill: ['bed'],
  depth: ['water'],
  rim: ['water', 'wall'],
  sides: ['deck', 'terrace'],
  steps: ['deck', 'terrace'],
  railing: ['deck', 'terrace'],
  kerbs: ['path', 'driveway'],
};
/** For the viewer, passed on as they are. */
export const PASS = ['entity', 'kind', 'alert', 'alert_text'];

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SIDES: Side[] = ['n', 's', 'e', 'w'];

export function features(list: unknown, ids: (i: number) => string, floorIds: string[], fail0: (m: string) => never): SiteFeature[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) fail0('site.features: must be a list of features ({type: path, points: [[x, y], ...], width: 1.2} ...)');
  return (list as unknown[]).map((e, i) => feature(e, `site.features[${i}]`, ids(i), floorIds, fail0));
}

function feature(e: unknown, src: string, uid: string, floorIds: string[], fail0: (m: string) => never): SiteFeature {
  if (!isObj(e)) fail0(`${src}: must be a mapping {type, points ...}`);
  const type = e.type as LineFeatureType | AreaFeatureType;
  const def = FEATURE_TYPES[type];
  if (!def) fail0(`${src}: unknown feature type ${JSON.stringify(e.type)} (one of ${Object.keys(FEATURE_TYPES).join(', ')})`);
  const where = `${src} (${type})`;
  const fail: Fail = (m) => fail0(`${where}: ${m}`);
  for (const k of Object.keys(e)) {
    if (COMMON.includes(k) || PASS.includes(k)) continue;
    if (ONLY[k]) { if (!ONLY[k].includes(type)) fail(`'${k}' is only for ${ONLY[k].join(', ')}`); continue; }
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

  // the points
  const raw = e.points;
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
  if (def.shape === 'line') {
    if (e.width !== undefined && e.thickness !== undefined) fail('give width or thickness, not both');
    out.width = e.thickness !== undefined ? num('thickness', def.width!, 0, true) : num('width', def.width!, 0, true);
  }
  if (def.height !== undefined) out.height = num('height', def.height, 0, true);
  out.radius = num('radius', def.radius ? def.radius(out.width ?? 0) : 0, 0);

  if (type === 'fence') {
    out.style = oneOf('style', ['picket', 'board', 'panel', 'mesh', 'glass'] as const, 'picket');
    if (e.material === undefined) { if (out.style === 'panel') out.material = 'timber'; else if (out.style === 'mesh') out.material = 'steel'; else if (out.style === 'glass') out.material = 'glass'; }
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
  }
  if (type === 'water') { out.depth = num('depth', 0.5, 0, true); out.rim = str('rim', 'stone'); }
  if (type === 'wall') out.rim = str('rim', 'concrete');
  if (type === 'deck' || type === 'terrace') {
    out.sides = str('sides', type === 'deck' ? 'timber' : 'stone');
    out.steps = steps(e.steps, fail);
    out.railing = railing(e.railing, fail);
  }
  out.material = str('material', out.material) ?? fail('material cannot be none');

  if (type === 'path' || type === 'driveway') out.kerbs = kerbs(e.kerbs, fail);
  if (e.gates !== undefined && e.gates !== null) out.gates = gates(e.gates, out, fail);
  for (const k of PASS) if (e[k] !== undefined) out[k] = e[k];
  return out;
}

const STYLES = ['picket', 'board', 'panel', 'mesh', 'glass'] as const;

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
  const out: Railing = { style, height, material: o.material ?? (style === 'panel' ? 'timber' : style === 'mesh' ? 'steel' : style === 'glass' ? 'glass' : 'fence') };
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
    if (!f.closed && (lo < -1e-6 || hi > L + 1e-6)) fail(`${gw} (${lo.toFixed(2)} to ${hi.toFixed(2)} m along) is not on the line (0 to ${L.toFixed(2)} m)`);
    if (f.closed && (gate.at < 0 || gate.at > L)) fail(`${gw}.at ${gate.at} is not on the line (0 to ${L.toFixed(2)} m round it)`);
    return gate;
  });
  const s = [...out].sort((a, b) => a.at - b.at);
  for (let k = 1; k < s.length; k++) {
    if (s[k].at - s[k].width / 2 < s[k - 1].at + s[k - 1].width / 2 + 0.05) fail(`the gates at ${s[k - 1].at} and ${s[k].at} m overlap`);
  }
  return out;
}
