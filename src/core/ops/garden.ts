// Garden features as commands (#121): feature.add, feature.set, feature.rotate, feature.delete on site.features (paths,
// roads, fences, hedges, garden walls, lawns, paving, decks, beds, ponds, terraces), gate.add, gate.set,
// gate.delete on a fence's, wall's or hedge's gates, and ground.add (a grass or gravel area). The command
// layer (src/app/commands.ts) hands each command here; these parse it, change the file through the document
// (comments and order stay) and check the result with the normalizer (which says what is wrong with a
// feature: a key the type does not take, an outline that crosses itself, a gate off the line). They throw
// OpError with the field and leave the caller to drop the staged text.
//
// Identity: a feature is its uid (`site:path:front-path`, or its `id`), its name, "site.features[i]" or an
// alias; a gate "<feature>.gates[k]" or an alias.
import type { HouseDocument } from '../document.ts';
import { HouseError } from '../normalize.ts';
import type { House, SiteFeature } from '../spec.ts';
import { parseLength } from '../units.ts';
import { OpError } from '../edit-ops.ts';
import { checkBelongs } from '../belongs.ts';
import { FEATURE_TYPES, ONLY } from '../site-features.ts';
import { PLANT_KEYS, plantKeysProblem } from '../plant-identity.ts';
import { areaOf, lengthOf } from '../../geom/site-shape.ts';
import { pushOutline, sideIndex } from '../../geom/block-solid.ts';
import { edgeFacing, levels as levelsOf, sideOf } from '../../geom/site-features.ts';
import { followOutline } from '../../geom/railing-follow.ts';
import { middleOf, turned } from '../../geom/turn-outline.ts';

export const GARDEN_TYPES = Object.keys(FEATURE_TYPES);
/** Every key feature.add takes besides `type`; feature.set takes them all but `type` and `id`. */
export const FEATURE_FIELDS = ['name', 'id', 'points', 'width', 'thickness', 'height', 'material', 'z', 'level', 'radius', 'closed', 'style', 'pattern', 'fill', 'colors', 'density', 'soil', 'moisture', 'plants', ...PLANT_KEYS,
  'depth', 'rim', 'sides', 'under', 'steps', 'railing', 'kerbs', 'profile', 'widths', 'spacing', 'centre', 'retain', 'handrail', 'on', 'stair', 'side', 'from', 'to', 'building', 'entity', 'kind', 'alert', 'alert_text'];
export const GATE_FIELDS = ['at', 'width', 'hinge', 'opens', 'swing', 'open', 'height', 'material', 'name', 'entity'];
const ORDER = ['type', 'name', 'id', 'building', 'points', 'closed', 'width', 'thickness', 'height', 'material', 'style', 'pattern', 'fill', 'colors', 'density', 'soil', 'moisture', ...PLANT_KEYS, 'depth', 'rim', 'sides', 'under',
  'steps', 'railing', 'kerbs', 'profile', 'widths', 'spacing', 'handrail', 'centre', 'retain', 'radius', 'on', 'stair', 'side', 'from', 'to', 'z', 'level', 'gates', 'plants', 'entity', 'kind', 'alert', 'alert_text'];

export type GardenCommand = { op: string; [k: string]: unknown };
export type GardenTarget = { kind: 'feature'; i: number; gate?: number };
type Aliases = Map<string, { kind: string } & Record<string, any>>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const GARDEN_COMMANDS = [
  { op: 'feature.add', fields: ['type', ...FEATURE_FIELDS, 'as'], summary: `add a garden feature to site.features: type ${GARDEN_TYPES.join('|')}; points (a line's centre line, at least 2, or an area's outline, at least 3), width, height, material, z/level (base), radius (rounded corners), closed; style (fence: picket|board|panel|mesh|glass), pattern (paving), kerbs (path, driveway: true or {material, width 0.05, height 0.03}), fill (bed), colors and density (bed: flowers on it, per m²), plants (bed: what grows in it, [{plant, count, cultivar, planted}], the whole list), plant, cultivar and planted (hedge: which plant it is, an id such as fagus-sylvatica, and since when), soil (bed: sand|loam|clay|peat|unknown, where it is not as site.climate) and moisture (bed: dry|normal|moist|wet), centre (road: dashed|solid|none, default dashed), depth and rim (pond; pool: depth 1.4, rim = coping; a pool's z is its rim level above the garden, and with terrain the ground round it is held flat there), sides and steps (deck, terrace: "s" or {side, width, offset}; pool: steps down inside), under (deck: posts, a jetty or boardwalk on posts, open beneath; solid, the default), railing (deck, terrace: true or {style, height, material, sides, gaps}; free sides only), profile (path, driveway: {stations: [{at|point, z}], max_slope, landings, runout}), widths (path, driveway, road: [{at|point, width}]), retain (wall: {upper, lower}, a retaining wall: the ground's height above grade on its left and right, looking along it; height is then the parapet above the upper side, default 0). building: the building it belongs to (a detached building\'s name, or house): it then goes with it. Without an id the uid is site:<type>:<name>. Alias names it`, example: '{"op":"feature.add","type":"path","name":"Garden path","points":[[3,-9],[3,-4.5],[5,-2.5]],"width":1.1,"material":"gravel","as":"path"}' },
  { op: 'feature.set', fields: ['feature', 'type', ...FEATURE_FIELDS.filter((k) => k !== 'id'), 'railings'], summary: 'change a feature (its uid, name, "site.features[i]" or an alias): points and any key of feature.add; building: the building it belongs to (a detached building\'s name, or house), so that it goes with it; null removes a key (back to the type\'s default). type retypes it within its shape (line to line, area to area); its id and name stay, and keys the new type does not take are dropped. New points for a deck or terrace take the railings standing on it (`on`) along: all of it moved, or the corners and edges they stand on; an outline with another number of points leaves them, and so does railings: false', example: '{"op":"feature.set","feature":"Garden path","width":1.4}' },
  { op: 'feature.push', fields: ['feature', 'edge', 'by'], summary: 'move one edge of a feature by metres along its normal (#747): an area\'s edge out (negative: in), its neighbouring edges keeping their directions, so a deck or terrace grows or shrinks on that side; a line\'s segment to its left looking along the line (negative: right). edge is the number of an edge (from point k to k + 1) or, for an area, n/s/e/w (the edge that faces that way). Steps, railing sides and gates stay as they are; the railings standing on a deck or terrace follow the edge they stand on', example: '{"op":"feature.push","feature":"Deck","edge":"s","by":1.5}' },
  { op: 'feature.rotate', fields: ['feature', 'by', 'about'], summary: 'turn a feature by degrees, counter-clockwise (negative: clockwise), about its middle or the point about [x, y] (#850): its points turn, a deck\'s or terrace\'s steps and railing sides keep to their edges, gates stay where they are along the line, and the railings standing on it turn with it', example: '{"op":"feature.rotate","feature":"Deck","by":15}' },
  { op: 'feature.delete', fields: ['feature'], summary: 'delete a feature with its gates', example: '{"op":"feature.delete","feature":"Garden path"}' },
  { op: 'gate.add', fields: ['feature', ...GATE_FIELDS, 'as'], summary: 'add a gate to a fence, garden wall or hedge: at (metres along the line from its first point to the gate\'s middle), width (1.0), hinge start|end, opens left|right, swing (90), open (degrees drawn open), height, material, name, entity (a contact sensor)', example: '{"op":"gate.add","feature":"Back fence","at":30,"width":1.0,"entity":"binary_sensor.garden_gate"}' },
  { op: 'gate.set', fields: ['gate', ...GATE_FIELDS], summary: 'change a gate ("Back fence.gates[0]" or an alias); null removes a key', example: '{"op":"gate.set","gate":"Back fence.gates[0]","opens":"right"}' },
  { op: 'gate.delete', fields: ['gate'], summary: 'delete a gate', example: '{"op":"gate.delete","gate":"Back fence.gates[0]"}' },
  { op: 'ground.add', fields: ['surface', 'points', 'name', 'id', 'material', 'z', 'radius', 'as'], summary: 'cover an outline of the ground with grass (a lawn, cut round the house and everything on it) or gravel (paving in gravel)', example: '{"op":"ground.add","surface":"gravel","points":[[1,8],[9,8],[9,11],[1,11]],"name":"Gravel yard"}' },
];

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };

const featuresOf = (doc: HouseDocument): any[] => (Array.isArray(doc.raw()?.site?.features) ? doc.raw().site.features : []);

/** The house as the normalizer reads it; its message, when it refuses, becomes the op's. */
function read(doc: HouseDocument, field?: string): House {
  try { return doc.house(); } catch (e) { if (e instanceof HouseError || e instanceof Error) return fail(e.message, field); throw e; }
}

export function featureIndex(doc: HouseDocument, v: unknown, aliases: Aliases, field = 'feature'): number {
  if (typeof v !== 'string' || !v) return fail(`${field} is a feature's uid or name, "site.features[0]" or an alias`, field);
  const list = featuresOf(doc);
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'feature' || t.gate !== undefined) fail(`${v} is not a feature alias from this batch`, field);
    return t!.i;
  }
  const m = /^site\.features\[(\d+)\]$/.exec(v);
  if (m) {
    if (!isObj(list[Number(m[1])])) fail(`there is no feature ${v}`, field);
    return Number(m[1]);
  }
  const fs = read(doc, field).site.features ?? [];
  const byUid = fs.findIndex((f) => f.uid === v);
  if (byUid >= 0) return byUid;
  const named = fs.map((f, i) => ({ f, i })).filter(({ f }) => f.name === v);
  if (named.length === 1) return named[0].i;
  if (named.length > 1) fail(`'${v}' names ${named.length} features (${named.map(({ f }) => f.uid).join(', ')}); use a uid`, field);
  return fail(`there is no feature '${v}'${fs.length ? `; the features are ${fs.map((f) => f.uid).join(', ')}` : ''}`, field);
}

function gateIndex(doc: HouseDocument, v: unknown, aliases: Aliases): { i: number; k: number } {
  if (typeof v !== 'string' || !v) return fail('gate is "<feature>.gates[0]" or an alias', 'gate');
  let i: number, k: number;
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'feature' || t.gate === undefined) fail(`${v} is not a gate alias from this batch`, 'gate');
    ({ i, k } = { i: t!.i, k: t!.gate! });
  } else {
    const m = /^(.+)\.gates\[(\d+)\]$/.exec(v);
    if (!m) return fail(`expected a gate like "Back fence.gates[0]", not '${v}'`, 'gate');
    i = featureIndex(doc, m[1], aliases, 'gate');
    k = Number(m[2]);
  }
  const gs = featuresOf(doc)[i]?.gates;
  if (!Array.isArray(gs) || !isObj(gs[k])) fail(`there is no gate ${v}`, 'gate');
  return { i, k };
}

// ---- values -------------------------------------------------------------------------------------

function material(v: unknown, field: string, allowNone = false): string | false {
  if (v === false && allowNone) return false;
  if (typeof v !== 'string' || !/^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/.test(v)) return fail(`${field} is a material id or "#rrggbb"${allowNone ? ' (false: none)' : ''}`, field);
  return v;
}

function stepsOf(v: unknown, len: Len): unknown {
  if (v === false) return null;
  if (typeof v === 'string') return v;
  if (!isObj(v)) return fail('steps is a side (n, s, e, w) or {side, width, offset}', 'steps');
  const out: Record<string, unknown> = { side: v.side };
  if (v.width !== undefined) out.width = r3(len(v.width, 'steps.width'));
  if (v.offset !== undefined) out.offset = r3(len(v.offset, 'steps.offset', true));
  return out;
}

function kerbsOf(v: unknown, len: Len): unknown {
  if (v === false) return null;
  if (v === true) return true;
  if (!isObj(v)) return fail('kerbs is true, false or {material, width, height}', 'kerbs');
  const out: Record<string, unknown> = {};
  if (v.material !== undefined) out.material = material(v.material, 'kerbs.material');
  if (v.width !== undefined) out.width = r3(len(v.width, 'kerbs.width'));
  if (v.height !== undefined) out.height = r3(len(v.height, 'kerbs.height'));
  return out;
}

/** The file keys a feature command gives (null: remove the key), parsed one by one. */
function keys(c: GardenCommand, fields: string[], len: Len): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, f: (v: unknown) => unknown) => { if (fields.includes(k) && c[k] !== undefined) out[k] = c[k] === null ? null : f(c[k]); };
  put('name', (v) => { if (typeof v !== 'string' || !v.trim()) fail('name must be a non-empty string', 'name'); return (v as string).trim(); });
  put('id', (v) => { if (typeof v !== 'string' || !v.trim()) fail('id must be a non-empty string', 'id'); return v; });
  put('points', (v) => {
    if (!Array.isArray(v)) fail('points is a list of [x, y] in metres', 'points');
    return (v as unknown[]).map((p: any) => {
      if (!Array.isArray(p) || p.length !== 2) fail('points is a list of [x, y] in metres', 'points');
      return [r3(len(p[0], 'points', true)), r3(len(p[1], 'points', true))];
    });
  });
  for (const k of ['width', 'thickness', 'height', 'radius', 'depth', 'spacing']) put(k, (v) => r3(len(v, k)));
  put('z', (v) => r3(len(v, 'z', true)));
  put('colors', (v) => (Array.isArray(v) ? v.map((c, i) => material(c, `colors[${i}]`)) : fail('colors is a list of material ids or "#rrggbb"', 'colors')));
  put('density', (v) => { if (typeof v !== 'number' || !(v >= 0 && v <= 30)) fail('density is flowers per square metre, 0 to 30', 'density'); return v; });
  for (const k of PLANT_KEYS) put(k, (v) => { const why = plantKeysProblem({ [k]: v }); if (why) fail(why.message, k); return v; });
  put('plants', (v) => (Array.isArray(v) ? v : fail('plants is a list of what grows in the bed: [{plant, count, cultivar, planted}]', 'plants')));   // the normalizer checks the entries
  put('building', (v) => v);      // checked against the house's buildings by checkOwner
  put('level', (v) => { if (typeof v !== 'string' || !v) fail('level is a floor id', 'level'); return v; });
  put('closed', (v) => { if (typeof v !== 'boolean') fail('closed is true or false', 'closed'); return v; });
  put('handrail', (v) => { if (typeof v !== 'boolean') fail('handrail is true or false', 'handrail'); return v; });
  put('on', (v) => { if (typeof v !== 'string' || !v) fail('on is the uid of the deck or terrace the railing stands on', 'on'); return v; });
  put('stair', (v) => { if (typeof v !== 'string' || !v) fail('stair is the id of the stair the railing follows (or its place, "ground.stairs[0]")', 'stair'); return v; });
  put('side', (v) => { if (v !== 'left' && v !== 'right') fail('side is left or right (as you walk up)', 'side'); return v; });
  for (const k of ['from', 'to']) put(k, (v) => { if (typeof v !== 'number' || !(v >= 0 && v <= 1)) fail(`${k} is a fraction of the stair's railing line, 0 to 1`, k); return Math.round((v as number) * 10000) / 10000; });
  put('material', (v) => material(v, 'material'));
  for (const k of ['rim', 'sides']) put(k, (v) => material(v, k, true));
  put('under', (v) => (v === 'solid' ? null : v === 'posts' ? v : fail('under is solid or posts (a deck on posts, open beneath)', 'under')));
  put('steps', (v) => stepsOf(v, len));
  put('kerbs', (v) => kerbsOf(v, len));
  put('retain', (v) => {
    if (v === false) return null;
    if (!isObj(v)) return fail('retain is {upper, lower}: heights above grade on the wall\'s left and right side', 'retain');
    const out: Record<string, unknown> = {};
    for (const k of ['upper', 'lower']) if (v[k] !== undefined) out[k] = r3(len(v[k], `retain.${k}`, true));
    for (const k of Object.keys(v)) if (k !== 'upper' && k !== 'lower' && k !== 'stations') fail(`retain: '${k}' is not a key (upper, lower, stations)`, 'retain');
    if (v.stations !== undefined) {
      if (!Array.isArray(v.stations)) return fail('retain.stations is a list of {at, upper, lower}', 'retain');
      out.stations = v.stations.map((s, i) => {
        if (!isObj(s)) return fail(`retain.stations[${i}] is {at, upper, lower}`, 'retain');
        return { at: r3(len(s.at, `retain.stations[${i}].at`)), upper: r3(len(s.upper, `retain.stations[${i}].upper`, true)), lower: r3(len(s.lower, `retain.stations[${i}].lower`, true)) };
      });
    }
    return out;
  });
  // the normalizer (read) checks the contents; here only the shape and the numbers' rounding
  const prof = (v: unknown, name: string): unknown => {
    if (v === false) return null;
    if (!isObj(v)) return fail(`${name} must be an object`, name);
    return JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === 'number' ? r3(x) : x));
  };
  put('profile', (v) => prof(v, 'profile'));
  put('widths', (v) => (v === false ? null : Array.isArray(v) ? JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === 'number' ? r3(x) : x)) : fail('widths is a list of {at, width} or {point, width}', 'widths')));
  put('railing', (v) => (v === false ? null : v === true || isObj(v) ? v : fail('railing is true or {style, height, material, sides, gaps}', 'railing')));
  for (const k of ['style', 'centre', 'pattern', 'fill', 'soil', 'moisture', 'entity', 'kind', 'alert', 'alert_text']) put(k, (v) => v);
  return out;
}

const write = (doc: HouseDocument, path: (string | number)[], values: Record<string, unknown>) => {
  const now = doc.get(path) as Record<string, unknown>;
  for (const [k, v] of Object.entries(values)) {
    if (v === null) { if (now[k] !== undefined) doc.remove([...path, k]); }
    else if (k === 'plants' && Array.isArray(v) && v.length && Array.isArray(now[k])) writeList(doc, [...path, k], now[k], v);
    else if (JSON.stringify(v) !== JSON.stringify(now[k])) doc.set([...path, k], v);
  }
};
/** A bed's plants, only the entries that differ, so that each of the others keeps its comments. */
function writeList(doc: HouseDocument, path: (string | number)[], was: unknown[], next: unknown[]) {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let head = 0, tail = 0;
  while (head < was.length && head < next.length && same(was[head], next[head])) head++;
  while (tail < was.length - head && tail < next.length - head && same(was[was.length - 1 - tail], next[next.length - 1 - tail])) tail++;
  const old = was.length - tail, now = next.length - tail;
  for (let i = head; i < Math.min(old, now); i++) doc.set([...path, i], next[i]);
  for (let i = old - 1; i >= now; i--) doc.remove([...path, i]);
  for (let i = old; i < now; i++) doc.insert(path, i, next[i]);
}

/** A feature's entry in the file with its keys in reading order. */
const ordered = (e: Record<string, unknown>) => Object.fromEntries(Object.entries(e).sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)));

/** What a feature comes to, for the report. */
function describe(f: SiteFeature) {
  const out: Record<string, unknown> = { id: f.uid, src: f.src, type: f.type, name: f.name };
  if (f.shape === 'line') { out.length = r3(lengthOf(f.points, f.closed)); out.width = f.width; } else out.area = r3(areaOf([f.points]));
  if (f.height !== undefined) out.height = f.height;
  if (f.gates?.length) out.gates = f.gates.length;
  return out;
}

// ---- features -----------------------------------------------------------------------------------

export function addFeature(doc: HouseDocument, c: GardenCommand, len: Len) {
  if (typeof c.type !== 'string' || !GARDEN_TYPES.includes(c.type)) fail(`type is one of ${GARDEN_TYPES.join(', ')}`, 'type');
  if (c.points === undefined && !(c.type === 'railing' && c.stair)) fail(`give points: ${FEATURE_TYPES[c.type as keyof typeof FEATURE_TYPES].shape === 'line' ? 'the centre line, at least 2 [x, y]' : 'the outline, at least 3 [x, y]'}`, 'points');
  if (c.building !== undefined) checkBelongs(doc.raw(), c.building);
  const entry = ordered({ type: c.type, ...keys(c, FEATURE_FIELDS, len) });
  for (const k of Object.keys(entry)) if (entry[k] === null) delete entry[k];
  const raw = doc.raw();
  if (!isObj(raw.site)) doc.set(['site'], {});
  if (!Array.isArray(doc.raw().site.features)) doc.set(['site', 'features'], []);
  const n = featuresOf(doc).length;
  doc.insert(['site', 'features'], n, entry);
  const f = read(doc).site.features![n];   // refuses a bad feature with the normalizer's message
  return { change: { op: 'feature.add', ...describe(f) }, target: { kind: 'feature', i: n } as GardenTarget };
}

/** The places of the railings standing on a deck or terrace (not one on a stair, which follows its flight). */
export function railingsOn(fs: readonly SiteFeature[], i: number): number[] {
  const f = fs[i];
  return f?.type !== 'deck' && f?.type !== 'terrace' ? [] : fs.flatMap((r, k) => (r.type === 'railing' && !r.stair && r.on === f.uid ? [k] : []));
}

/** After deck or terrace `i` got another outline: the railings standing on it go along (railing-follow.ts). `was`: the
 *  features before. Their uids, for the report. A locked or confirmed one is refused by the edit's own guards. */
function followRailings(doc: HouseDocument, was: readonly SiteFeature[], i: number, field: string): string[] {
  const ks = railingsOn(was, i);
  if (!ks.length) return [];
  const got = followOutline(was[i]!.points, read(doc, field).site.features![i]!.points, ks.map((k) => was[k]!.points)), out: string[] = [];
  got.forEach((pts, n) => { if (pts) { doc.set(['site', 'features', ks[n]!, 'points'], pts); out.push(was[ks[n]!]!.uid); } });
  return out;
}

export function setFeature(doc: HouseDocument, i: number, c: GardenCommand, len: Len) {
  const given = keys(c, FEATURE_FIELDS.filter((k) => k !== 'id'), len);
  if (c.type !== undefined && !(typeof c.type === 'string' && GARDEN_TYPES.includes(c.type))) fail(`type is one of ${GARDEN_TYPES.join(', ')}`, 'type');
  if (!Object.keys(given).length && c.type === undefined) fail(`give a key to change (type, ${FEATURE_FIELDS.filter((k) => k !== 'id').join(', ')})`, 'feature');
  if (c.building !== undefined) checkBelongs(doc.raw(), c.building);
  if (c.railings !== undefined && typeof c.railings !== 'boolean') fail('railings is true (they follow the outline) or false (they stay)', 'railings');
  const path = ['site', 'features', i];
  const was = read(doc).site.features!, old = was[i];
  if (typeof c.type === 'string' && c.type !== old.type) {
    // #196: a retype keeps the feature's identity (its uid and name come from the old type otherwise) and drops
    // what the new type does not take
    if (FEATURE_TYPES[c.type as keyof typeof FEATURE_TYPES].shape !== old.shape) fail(`a ${old.type} cannot become a ${c.type}: a line stays a line and an area an area`, 'type');
    const now = featuresOf(doc)[i];
    if (now.id === undefined || now.id === null || now.id === '') doc.set([...path, 'id'], old.uid);
    if (now.name === undefined || now.name === null || now.name === '') doc.set([...path, 'name'], old.name);
    for (const k of Object.keys(now)) if (ONLY[k] && !ONLY[k].includes(c.type) && !(k in given)) doc.remove([...path, k]);
    doc.set([...path, 'type'], c.type);
  }
  write(doc, path, given);
  if ('thickness' in given && 'width' in featuresOf(doc)[i]) doc.remove([...path, 'width']);
  if ('width' in given && 'thickness' in featuresOf(doc)[i]) doc.remove([...path, 'thickness']);
  const railings = given.points && c.railings !== false ? followRailings(doc, was, i, 'points') : [];
  // a deck renamed (its uid follows its name): the railings on it follow too (#762)
  const now = read(doc).site.features![i];
  if (now.uid !== old.uid) featuresOf(doc).forEach((e, k) => { if (isObj(e) && e.type === 'railing' && e.on === old.uid) doc.set(['site', 'features', k, 'on'], now.uid); });
  const f = read(doc).site.features![i];
  return { change: { op: 'feature.set', ...describe(f), ...(f.uid !== old.uid ? { from: old.uid } : {}), fields: [...(c.type !== undefined && c.type !== old.type ? ['type'] : []), ...Object.keys(given)], ...(railings.length ? { railings } : {}) }, target: { kind: 'feature', i } as GardenTarget };
}

/** Edge `i` of an open (or closed) line moved `by` metres to its left, its neighbours keeping their
 *  directions where it has them; a free end moves straight across. Or why that cannot be. */
export function pushLine(pts: readonly [number, number][], i: number, by: number, closed: boolean): [number, number][] | string {
  const n = pts.length, j = (i + 1) % n;
  const a = pts[i]!, b = pts[j]!, dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  if (L < 1e-9) return 'That segment has no length';
  const nx = -dy / L, ny = dx / L, out = pts.map((p) => [p[0], p[1]] as [number, number]);
  const crs = (u: number[], v: number[]) => u[0]! * v[1]! - u[1]! * v[0]!;
  for (const [end, other] of [[i, closed || i > 0 ? (i + n - 1) % n : -1], [j, closed || j < n - 1 ? (j + 1) % n : -1]] as const) {
    const p = pts[end]!, moved: [number, number] = [p[0] + nx * by, p[1] + ny * by];
    if (other < 0) { out[end] = moved; continue; }
    const o = pts[other]!, d = [p[0] - o[0], p[1] - o[1]], c = crs(d, [dx, dy]);
    if (Math.abs(c) < 1e-6 * (Math.hypot(d[0]!, d[1]!) || 1)) { out[end] = moved; continue; }   // straight on: slide along
    const s = crs([moved[0] - o[0], moved[1] - o[1]], [dx, dy]) / c;
    out[end] = [o[0] + d[0]! * s, o[1] + d[1]! * s];
  }
  const e = [out[j]![0] - out[i]![0], out[j]![1] - out[i]![1]];
  if (e[0]! * dx + e[1]! * dy <= 0) return 'The segment would turn round';
  return out;
}

export function pushFeature(doc: HouseDocument, i: number, c: GardenCommand, len: Len) {
  const by = len(c.by, 'by', true);
  if (!by) fail('by is how far the edge moves (metres; negative: in, or for a line to the right)', 'by');
  const was = read(doc).site.features!, old = was[i];
  const pts = old.points.map((p) => [p[0], p[1]] as [number, number]);
  const area = old.shape === 'area', closed = area || !!old.closed;
  const count = closed ? pts.length : pts.length - 1;
  let k: number;
  if (typeof c.edge === 'number' || (typeof c.edge === 'string' && /^\d+$/.test(c.edge))) {
    k = Number(c.edge);
    if (!Number.isInteger(k) || k < 0 || k >= count) fail(`edge is 0 to ${count - 1}`, 'edge');
  } else {
    if (!area) fail('a line\'s edge is its number (from point k to k + 1)', 'edge');
    const got = sideIndex(pts, c.edge);
    if (typeof got === 'string') fail(got.replace('side', 'edge').replace(' or top', ''), 'edge');
    k = got as number;
  }
  const got = area ? pushOutline(pts, k, by) : pushLine(pts, k, by, closed);
  if (typeof got === 'string') fail(got.replace('The block would be', 'The feature would be'), 'by');
  const now = (got as [number, number][]).map((p) => [r3(p[0]), r3(p[1])]);
  doc.set(['site', 'features', i, 'points'], now);
  const railings = followRailings(doc, was, i, 'by'), f = read(doc, 'by').site.features![i];
  return { change: { op: 'feature.push', ...describe(f), edge: k, by: r3(by), fields: ['points'], ...(railings.length ? { railings } : {}) }, target: { kind: 'feature', i } as GardenTarget };
}

type Side = 'n' | 's' | 'e' | 'w';
const SIDES: Side[] = ['n', 'e', 's', 'w'];
const NO_SIDE = 'at this angle two edges face the same way, and a side is only n, s, e or w. Turn it a degree more or less';

/** The keys of a turned deck or terrace that name sides (its steps, railing sides and gaps), named anew for the same
 *  edges: `p0` its outline before (the normalizer's, counter-clockwise), `p1` after. The edges by number stay. */
export function turnedSides(old: SiteFeature, raw: Record<string, any>, p0: [number, number][], p1: [number, number][]): Record<string, unknown> {
  const side = (s: Side, what: string): Side => {
    const edge = edgeFacing(p0, s), now = SIDES.filter((x) => edgeFacing(p1, x) === edge);
    if (!now.length) fail(`${what} cannot stay on the same edge: ${NO_SIDE}`, 'by');
    const a = p1[edge]!, b = p1[(edge + 1) % p1.length]!;
    return now.includes(sideOf(a, b)) ? sideOf(a, b) : now[0]!;
  };
  const put: Record<string, unknown> = {};
  if (raw.steps) put.steps = isObj(raw.steps) ? { ...raw.steps, side: side(old.steps!.side, 'its steps') } : side(old.steps!.side, 'its steps');
  if (isObj(raw.railing) && (old.railing?.sides || old.railing?.gaps?.length)) {
    const r: Record<string, any> = { ...raw.railing }, edge = (pts: [number, number][], k: number) => sideOf(pts[k]!, pts[(k + 1) % pts.length]!);
    if (old.railing!.sides) {
      const has = p0.map((_, k) => old.railing!.sides!.includes(edge(p0, k))), now = SIDES.filter((s) => p1.some((_, k) => has[k] && edge(p1, k) === s));
      if (p1.some((_, k) => !has[k] && now.includes(edge(p1, k)))) fail(`its railing cannot stay on its sides: ${NO_SIDE}, or make the railing editable first`, 'by');
      r.sides = now;
    }
    if (Array.isArray(r.gaps) && old.railing!.gaps) r.gaps = r.gaps.map((g: any, k: number) => ({ ...g, side: side(old.railing!.gaps![k]!.side, 'the gap in its railing') }));
    put.railing = r;
  }
  return put;
}

/** #850: a feature turned about its middle, with what belongs to it: the sides its steps, railing and railing gaps are
 *  given by are named anew for the same edges, and the railings `on` it turn about the same point. */
export function rotateFeature(doc: HouseDocument, i: number, c: GardenCommand) {
  const by = typeof c.by === 'string' && c.by.trim() ? Number(c.by) : c.by;
  if (typeof by !== 'number' || !Number.isFinite(by) || !(by % 360)) fail('by is how far it turns, in degrees (+ counter-clockwise)', 'by');
  const deg = by as number, fs = read(doc).site.features!, old = fs[i]!;
  if (old.stair) fail('a railing on a stair follows its flight: it turns with the stair', 'feature');
  let c0 = middleOf(old.points, old.shape === 'area', old.shape === 'area' || !!old.closed);
  if (c.about !== undefined && c.about !== null) {
    const a = c.about as number[];
    if (!Array.isArray(a) || a.length !== 2 || !a.every((v) => typeof v === 'number' && Number.isFinite(v))) fail('about is a point [x, y] in metres', 'about');
    c0 = [a[0]!, a[1]!];
  }
  const path = ['site', 'features', i];
  const turn = (k: number) => {
    const raw = featuresOf(doc)[k].points, pts = Array.isArray(raw) && raw.every((p: any) => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number') ? raw : fs[k]!.points;
    doc.set(['site', 'features', k, 'points'], turned(pts, c0, deg));
  };
  const p0 = old.points as [number, number][];
  const put = turnedSides(old, featuresOf(doc)[i], p0, turned(p0, c0, deg));
  turn(i);
  write(doc, path, put);
  const carried = railingsOn(fs, i);
  for (const k of carried) turn(k);
  const f = read(doc, 'by').site.features![i]!;
  return { change: { op: 'feature.rotate', ...describe(f), by: r3(deg), about: c0, fields: ['points', ...Object.keys(put)], ...(carried.length ? { railings: carried.map((k) => fs[k]!.uid) } : {}) },
    target: { kind: 'feature', i } as GardenTarget };
}

export function deleteFeature(doc: HouseDocument, i: number) {
  const h = read(doc), f = h.site.features![i];
  // the railings on a deck that goes stay where they stood (#762): at its top, by its level or above the garden's
  featuresOf(doc).forEach((e, k) => {
    if (!isObj(e) || e.type !== 'railing' || e.on !== f.uid) return;
    const r = h.site.features![k], lv = f.level ? h.floors.find((x) => x.id === f.level)?.z ?? h.site.grade : h.site.grade;
    doc.remove(['site', 'features', k, 'on']);
    if (f.level) doc.set(['site', 'features', k, 'level'], f.level);
    doc.set(['site', 'features', k, 'z'], r3(levelsOf(r, h).base - lv));
  });
  doc.remove(['site', 'features', i]);
  if (!featuresOf(doc).length) doc.remove(['site', 'features']);
  read(doc);
  return { op: 'feature.delete', id: f.uid, src: f.src, type: f.type, name: f.name };
}

// ---- gates --------------------------------------------------------------------------------------

function gateKeys(c: GardenCommand, len: Len): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, f: (v: unknown) => unknown) => { if (c[k] !== undefined) out[k] = c[k] === null ? null : f(c[k]); };
  put('at', (v) => r3(len(v, 'at')));
  put('width', (v) => r3(len(v, 'width')));
  put('height', (v) => r3(len(v, 'height')));
  put('swing', (v) => { if (typeof v !== 'number') fail('swing is degrees', 'swing'); return v; });
  put('open', (v) => { if (typeof v !== 'number') fail('open is degrees', 'open'); return v; });
  put('hinge', (v) => { if (v !== 'start' && v !== 'end') fail('hinge is start or end', 'hinge'); return v; });
  put('opens', (v) => { if (v !== 'left' && v !== 'right') fail('opens is left or right (looking along the line)', 'opens'); return v; });
  put('material', (v) => material(v, 'material'));
  put('name', (v) => { if (typeof v !== 'string' || !v.trim()) fail('name must be a non-empty string', 'name'); return v; });
  put('entity', (v) => { if (typeof v !== 'string' || !/^[a-z_]+\.[a-z0-9_]+$/.test(v)) fail(`entity is an HA entity id like binary_sensor.garden_gate, not ${JSON.stringify(v)}`, 'entity'); return v; });
  return out;
}

export function addGate(doc: HouseDocument, i: number, c: GardenCommand, len: Len) {
  const f = featuresOf(doc)[i];
  if (!['fence', 'wall', 'hedge'].includes(f.type)) fail(`gates go in a fence, wall or hedge, not a ${f.type}`, 'feature');
  if (c.at === undefined) fail('give at: metres along the line from its first point to the gate\'s middle', 'at');
  const g = gateKeys(c, len);
  for (const k of Object.keys(g)) if (g[k] === null) delete g[k];
  if (!Array.isArray(f.gates)) doc.set(['site', 'features', i, 'gates'], []);
  const k = (featuresOf(doc)[i].gates as unknown[]).length;
  doc.insert(['site', 'features', i, 'gates'], k, g);
  const h = read(doc, 'at').site.features![i];
  return { change: { op: 'gate.add', id: `${h.uid}:gate-${k + 1}`, src: `${h.src}.gates[${k}]`, feature: h.uid, at: g.at, width: h.gates![k].width }, target: { kind: 'feature', i, gate: k } as GardenTarget };
}

export function setGate(doc: HouseDocument, t: { i: number; k: number }, c: GardenCommand, len: Len) {
  const given = gateKeys(c, len);
  if (!Object.keys(given).length) fail(`give a key to change (${GATE_FIELDS.join(', ')})`, 'gate');
  write(doc, ['site', 'features', t.i, 'gates', t.k], given);
  const h = read(doc, 'gate').site.features![t.i];
  return { change: { op: 'gate.set', id: `${h.uid}:gate-${t.k + 1}`, src: `${h.src}.gates[${t.k}]`, fields: Object.keys(given) }, target: { kind: 'feature', i: t.i, gate: t.k } as GardenTarget };
}

export function deleteGate(doc: HouseDocument, t: { i: number; k: number }) {
  const h = read(doc).site.features![t.i];
  doc.remove(['site', 'features', t.i, 'gates', t.k]);
  if (!(featuresOf(doc)[t.i].gates as unknown[]).length) doc.remove(['site', 'features', t.i, 'gates']);
  read(doc);
  return { op: 'gate.delete', id: `${h.uid}:gate-${t.k + 1}`, feature: h.uid };
}

// ---- the command --------------------------------------------------------------------------------

/** Run one garden command: the change to report and the target for an alias. */
export function gardenCommand(doc: HouseDocument, c: GardenCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: GardenTarget } {
  switch (c.op) {
    case 'feature.add': return addFeature(doc, c, len);
    case 'ground.add': {
      if (c.surface !== 'grass' && c.surface !== 'gravel') fail('surface is grass or gravel', 'surface');
      const { surface, ...rest } = c;
      return addFeature(doc, { ...rest, type: surface === 'grass' ? 'lawn' : 'paving', ...(surface === 'gravel' ? { pattern: 'gravel' } : {}) } as GardenCommand, len);
    }
    case 'feature.set': return setFeature(doc, featureIndex(doc, c.feature, aliases), c, len);
    case 'feature.push': return pushFeature(doc, featureIndex(doc, c.feature, aliases), c, len);
    case 'feature.rotate': return rotateFeature(doc, featureIndex(doc, c.feature, aliases), c);
    case 'feature.delete': {
      const i = featureIndex(doc, c.feature, aliases);
      const change = deleteFeature(doc, i);
      for (const [k, t] of aliases) {
        if (t.kind !== 'feature') continue;
        if (t.i === i) aliases.delete(k); else if (t.i > i) aliases.set(k, { ...t, i: t.i - 1 });
      }
      return { change };
    }
    case 'gate.add': return addGate(doc, featureIndex(doc, c.feature, aliases), c, len);
    case 'gate.set': return setGate(doc, gateIndex(doc, c.gate, aliases), c, len);
    case 'gate.delete': {
      const t = gateIndex(doc, c.gate, aliases);
      const change = deleteGate(doc, t);
      for (const [k, a] of aliases) {
        if (a.kind !== 'feature' || a.i !== t.i || a.gate === undefined) continue;
        if (a.gate === t.k) aliases.delete(k); else if (a.gate > t.k) aliases.set(k, { ...a, gate: a.gate - 1 });
      }
      return { change };
    }
  }
  return fail(`unknown garden op ${c.op}`);
}
