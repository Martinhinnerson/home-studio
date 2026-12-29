// The building the home is in (#917, `site.within`): an apartment house round a flat, as context. Pure: the format read,
// the level of the ground it gives, its storeys and their heights, moving the home about in it, and the guesses for what
// nobody has said. Its shape in 3D is src/geom/within.ts.
//
// - The home never moves: its floors keep their numbers. The ground (site.grade) follows from the storey it is on, and
//   moving the home in the building moves the outline (and the house's place on the map) the other way.
// - Side i of the outline runs from corner i to corner i+1, numbered as in the file.
import type { Floor, House, P2, Within } from './spec.ts';
import { bearing } from './geo.ts';
import { cleanRing, fitInside, middle, placed, poseOf, type FitOptions, type Pose } from './map-fit.ts';
import { spotsInside, type Look } from './within-lay.ts';
import { mainFloors } from './outbuild.ts';
import { outlineProblem } from '../geom/setbacks.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** What a building takes where the file says nothing. */
export const WITHIN_DEFAULTS = {
  floor_height: 2.9, plinth: 0, roof_height: 3, overhang: 0.4,
  windows: { spacing: 3, width: 1.4, height: 1.4, sill: 0.8 }, color: '#f4f3ef',
} as const;
/** The keys of `site.within`, in the order they are written. */
export const WITHIN_KEYS = ['name', 'outline', 'floors', 'on_floor', 'floor_height', 'ground_height', 'plinth', 'roof', 'windows', 'color', 'guessed'] as const;
export const WITHIN_ROOFS = ['flat', 'gable', 'hip'] as const;
/** How the building is shown: whole; see-through; without what is above the home; not at all. A view choice, never in
 *  the file. Where one floor is shown the building ends under that floor's ceiling in every mode. */
export const WITHIN_MODES = ['whole', 'through', 'cut', 'off'] as const;
export type WithinMode = typeof WITHIN_MODES[number];
/** The most storeys a building may have. */
export const MOST_STOREYS = 120;

/** `site.within` as the rest of the program reads it. `fail` throws with a plain message. */
export function parseWithin(v: unknown, fail: (m: string) => never): Within {
  const at = 'site.within';
  if (!isObj(v)) fail(`${at} must be a mapping {outline, floors, on_floor ...}: the building the home is in`);
  const o = v as Record<string, any>;
  for (const k of Object.keys(o)) if (!(WITHIN_KEYS as readonly string[]).includes(k)) fail(`${at}.${k}: unknown key (${WITHIN_KEYS.join(', ')})`);
  const num = (x: unknown, where: string, min: number, max: number): number => {
    if (typeof x !== 'number' || !Number.isFinite(x)) fail(`${at}.${where} must be a number of metres`);
    if ((x as number) < min || (x as number) > max) fail(`${at}.${where} must be from ${min} to ${max} m, not ${x}`);
    return x as number;
  };
  const given = (k: string) => o[k] !== undefined && o[k] !== null;
  if (!Array.isArray(o.outline)) fail(`${at}.outline: a list of [x, y] corners, in the home's own metres`);
  const outline = (o.outline as unknown[]).map((p, i): P2 => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === 'number' && Number.isFinite(n))) fail(`${at}.outline[${i}] must be [x, y]`);
    return [r3((p as P2)[0]), r3((p as P2)[1])];
  });
  const why = outlineProblem(outline);
  if (why) fail(`${at}.outline ${why}`);
  if (!Number.isInteger(o.floors) || o.floors < 1 || o.floors > MOST_STOREYS) fail(`${at}.floors: the number of floors above the ground, 1 to ${MOST_STOREYS}`);
  if (!Number.isInteger(o.on_floor) || o.on_floor < 0) fail(`${at}.on_floor: the floor the home is on, 0 for the ground floor`);
  if (o.on_floor >= o.floors) fail(`${at}.on_floor is ${o.on_floor}, but the building has ${o.floors} floor${o.floors === 1 ? '' : 's'}: 0 (the ground floor) to ${o.floors - 1}`);
  let roof: Within['roof'] = { type: 'flat', height: 0, overhang: 0 };
  if (given('roof')) {
    const r = typeof o.roof === 'string' ? { type: o.roof } : o.roof;
    if (!isObj(r)) fail(`${at}.roof must be {type: flat, gable or hip, height, overhang}`);
    for (const k of Object.keys(r)) if (!['type', 'height', 'overhang'].includes(k)) fail(`${at}.roof.${k}: unknown key (type, height, overhang)`);
    const type = r.type ?? 'flat';
    if (!(WITHIN_ROOFS as readonly string[]).includes(type)) fail(`${at}.roof.type must be flat, gable or hip, not ${JSON.stringify(type)}`);
    if (type !== 'flat') roof = { type, height: num(r.height ?? WITHIN_DEFAULTS.roof_height, 'roof.height', 0.2, 40), overhang: num(r.overhang ?? WITHIN_DEFAULTS.overhang, 'roof.overhang', 0, 3) };
  }
  let windows: Within['windows'] = { ...WITHIN_DEFAULTS.windows, sides: {} };
  if (o.windows === false) windows = false;
  else if (given('windows') && o.windows !== true) {
    const w = o.windows;
    if (!isObj(w)) fail(`${at}.windows must be {spacing, width, height, sill, sides}, or false for none`);
    for (const k of Object.keys(w)) if (!['spacing', 'width', 'height', 'sill', 'sides'].includes(k)) fail(`${at}.windows.${k}: unknown key (spacing, width, height, sill, sides)`);
    const d = WITHIN_DEFAULTS.windows, sides: Record<number, boolean> = {};
    if (w.sides !== undefined && w.sides !== null) {
      if (!isObj(w.sides)) fail(`${at}.windows.sides must be a mapping of side number to true or false`);
      for (const [k, on] of Object.entries(w.sides)) {
        const i = Number(k);
        if (!Number.isInteger(i) || i < 0 || i >= outline.length) fail(`${at}.windows.sides.${k}: a side is 0 to ${outline.length - 1} (side i runs from outline corner i to i+1)`);
        if (typeof on !== 'boolean') fail(`${at}.windows.sides.${k} must be true or false`);
        if (!on) sides[i] = false;
      }
    }
    windows = { spacing: num(w.spacing ?? d.spacing, 'windows.spacing', 0.5, 50), width: num(w.width ?? d.width, 'windows.width', 0.2, 20), height: num(w.height ?? d.height, 'windows.height', 0.2, 10), sill: num(w.sill ?? d.sill, 'windows.sill', 0, 5), sides };
  }
  if (given('color') && !(typeof o.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.color))) fail(`${at}.color: a colour is #rrggbb`);
  if (given('name') && typeof o.name !== 'string') fail(`${at}.name must be a text`);
  if (given('guessed') && !(Array.isArray(o.guessed) && o.guessed.every((k: unknown) => typeof k === 'string' && k !== 'guessed' && (WITHIN_KEYS as readonly string[]).includes(k)))) fail(`${at}.guessed: a list of the keys that are guesses (${WITHIN_KEYS.slice(0, -1).join(', ')})`);
  return {
    ...(given('name') && o.name.trim() ? { name: o.name.trim() } : {}),
    outline, floors: o.floors, on_floor: o.on_floor,
    floor_height: num(o.floor_height ?? WITHIN_DEFAULTS.floor_height, 'floor_height', 1.8, 12),
    ...(given('ground_height') ? { ground_height: num(o.ground_height, 'ground_height', 1.8, 15) } : {}),
    plinth: num(o.plinth ?? WITHIN_DEFAULTS.plinth, 'plinth', -3, 6),
    roof, windows, color: given('color') ? o.color.toLowerCase() : WITHIN_DEFAULTS.color,
    guessed: given('guessed') ? [...new Set(o.guessed as string[])] : [],
  };
}

/** The storeys below the home, together (m). */
const under = (w: Within): number => (w.on_floor ? (w.ground_height ?? w.floor_height) + (w.on_floor - 1) * w.floor_height : 0);

/** The ground's level (site.grade) in the home's own numbers, `homeZ` its lowest floor's. */
export const withinGrade = (w: Within, homeZ: number): number => r3(homeZ - w.plinth - under(w));

/** The level of the home's lowest floor: detached buildings and the roof level left out. */
export function lowestHomeZ(floors: readonly { z: number; building?: string | null }[]): number {
  const own = mainFloors([...floors]);
  return own.length ? Math.min(...own.map((f) => f.z)) : 0;
}

/** The ground's level from a house file as data: what `site.within` gives, else `site.grade`, else 0. Everything that
 *  reads the raw file asks here; a House has it in site.grade. */
export function rawGrade(raw: unknown): number {
  const h = isObj(raw) ? raw : {}, site = isObj(h.site) ? h.site : {};
  if (isObj(site.within)) {
    try {
      const w = parseWithin(site.within, (m) => { throw new Error(m); });
      const floors = (Array.isArray(h.floors) ? h.floors : []).filter((f) => isObj(f) && f.kind !== 'roof').map((f) => ({ z: Number(f.z ?? 0), building: f.building || null }));
      return withinGrade(w, lowestHomeZ(floors));
    } catch { return 0; }
  }
  return Number(site.grade ?? 0);
}

export interface WithinStorey {
  index: number;            // 0 is the ground floor
  z: number; height: number;   // in the home's own numbers, floor to floor
  /** the home's floors on this storey (ids); none: only the building */
  home: string[];
  /** above the building's floors: the home reaches up into the roof here, and the building has no storey */
  attic?: true;
}
type Level = Pick<Floor, 'id' | 'z' | 'height'> & { building?: string | null };
/** Two of the home's floors nearer each other than this are half levels of one storey. */
const HALF_LEVEL = 1.5;

/** The building's storeys, bottom up. The home's storeys follow its own floors' levels; the others the file's heights. */
export function withinStoreys(w: Within, floors: readonly Level[]): WithinStorey[] {
  const own = mainFloors([...floors]).sort((a, b) => a.z - b.z), groups: Level[][] = [];
  for (const f of own) { const g = groups.at(-1); if (g && f.z - g[0]!.z < HALF_LEVEL) g.push(f); else groups.push([f]); }
  if (!groups.length) groups.push([]);
  const base = own[0]?.z ?? 0, tall = (i: number) => (i === 0 ? w.ground_height ?? w.floor_height : w.floor_height);
  const out: WithinStorey[] = [];
  let z = r3(base - under(w));
  for (let i = 0; i < w.on_floor; i++) { out.push({ index: i, z, height: tall(i), home: [] }); z = r3(z + tall(i)); }
  groups.forEach((g, k) => {
    const i = w.on_floor + k, from = g[0]?.z ?? base, next = groups[k + 1]?.[0]?.z;
    const height = next !== undefined ? r3(next - from) : r3(Math.max(tall(i), ...g.map((f) => f.z + f.height + 0.1 - from)));
    out.push({ index: i, z: from, height, home: g.map((f) => f.id), ...(i >= w.floors ? { attic: true as const } : {}) });
    z = r3(from + height);
  });
  for (let i = out.length; i < w.floors; i++) { out.push({ index: i, z, height: tall(i), home: [] }); z = r3(z + tall(i)); }
  return out;
}

/** How the home's own floors meet the rest of the building: someone else's flat under the lowest, over the highest. */
export function closedBy(w: Within, floors: readonly Level[]): { below: boolean; above: boolean } {
  return { below: w.on_floor > 0, above: withinStoreys(w, floors).at(-1)!.home.length === 0 };
}

// ---- where the home is in it ----------------------------------------------------------------------

/** A move of the home in its building: `by` metres along the home's own axes, and `turn` degrees counter-clockwise about `about`. */
export interface HomeMove { by?: P2; turn?: number; about?: P2 }
/** Points of the building after the home moved: the home stays where it is in the file, so they move the other way. */
export function outlineAfter(points: readonly P2[], m: HomeMove): P2[] {
  const [dx, dy] = m.by ?? [0, 0], [ax, ay] = m.about ?? [0, 0], q = (((m.turn ?? 0) % 360) + 360) % 360, a = -q * Math.PI / 180;
  const c = q % 90 ? Math.cos(a) : [1, 0, -1, 0][q / 90]!, s = q % 90 ? Math.sin(a) : [0, -1, 0, 1][q / 90]!;
  return points.map((p) => { const x = p[0] - dx - ax, y = p[1] - dy - ay; return [r3(ax + x * c - y * s), r3(ay + x * s + y * c)]; });
}
/** What one `site.set` writes for a move: the outline, and the house's place on the map so that the building stays
 *  where it stands. One undo step. */
export function moveHome(site: Pick<House['site'], 'within' | 'geo'>, m: HomeMove): { within: { outline: P2[] }; geo?: { anchor: P2; north_deg?: number } } {
  if (!site.within) throw new Error('the home is in no building (site.within)');
  const turn = m.turn ?? 0, geo = site.geo;
  return { within: { outline: outlineAfter(site.within.outline, m) },
    ...(geo ? { geo: { anchor: outlineAfter([geo.anchor], m)[0]!, ...(turn ? { north_deg: Math.round(bearing(geo.north - turn) * 1000) / 1000 } : {}) } } : {}) };
}

/** `flush`: the share of the home's outer walls on the building's; `inside`: wholly inside, with the number of its windows
 *  that look into the building. Not `inside`: it fits nowhere that way round, and stands where the outlines agree best. */
export interface Laid extends Pose { flush: number; inside: boolean; inward: number; outline: P2[] }
export interface LayOptions extends Pick<FitOptions, 'anchor' | 'prefer'> { windows?: readonly Look[] }
/** The home laid in a building, the best way first: wholly inside, then most windows looking out, then most wall against
 *  the building's, then as `prefer` says. `building` in metres east and north of a point on the ground (a map), or in the
 *  home's own metres. `outline` is the building in the home's metres; `north` and `at` are what site.geo becomes
 *  (map-buildings.ts geoOf). Null when either is no outline. */
export function layHome(home: readonly P2[], building: readonly P2[], o: LayOptions = {}): Laid[] | null {
  const anchor = o.anchor ?? [0, 0], fit = fitInside(home, building, { anchor, prefer: o.prefer });
  if (!fit) return null;
  const h = cleanRing(home), from = middle(h), apart = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
  const ways = spotsInside(home, building, from, o.windows).flatMap((s) => (s ? [{ ...poseOf({ theta: s.theta, c: s.at }, h, anchor), flush: s.flush, inside: true, inward: s.inward }] : []));
  const top = (w: { inward: number }) => Math.max(...ways.filter((x) => x.inward === w.inward).map((x) => x.flush));
  const most = (w: typeof ways[number]) => (w.flush >= top(w) - 0.03 ? 1 : 0), off = (w: Pose) => (o.prefer === undefined ? 0 : apart(w.north, o.prefer));
  ways.sort((a, b) => a.inward - b.inward || most(b) - most(a) || off(a) - off(b) || b.flush - a.flush);
  // a way round in which it fits nowhere comes last, as the outlines have it
  const rest = fit.directions.filter((d) => ways.every((w) => apart(w.north, d.north) > 45)).map((d) => ({ north: d.north, at: d.at, flush: d.flush, inside: false, inward: 0 }));
  return [...ways, ...rest].map((d) => {
    const pose = { ...d, north: r3(d.north) % 360 };
    const zero = placed([0, 0], pose, anchor), px = placed([1, 0], pose, anchor), py = placed([0, 1], pose, anchor);
    const ux: P2 = [px[0] - zero[0], px[1] - zero[1]], uy: P2 = [py[0] - zero[0], py[1] - zero[1]];
    return { ...pose, outline: building.map((p): P2 => { const x = p[0] - zero[0], y = p[1] - zero[1]; return [r3(x * ux[0] + y * ux[1]), r3(x * uy[0] + y * uy[1])]; }) };
  });
}

/** A plain rectangle round the home, `width` along x and `depth` along y, the home in its middle. */
export function rectangleRound(home: readonly P2[], width: number, depth: number): P2[] {
  const xs = home.map((p) => p[0]), ys = home.map((p) => p[1]), mid = (v: number[]) => (v.length ? (Math.min(...v) + Math.max(...v)) / 2 : 0);
  const x = mid(xs), y = mid(ys), a = width / 2, b = depth / 2;
  return [[r3(x - a), r3(y - b)], [r3(x + a), r3(y - b)], [r3(x + a), r3(y + b)], [r3(x - a), r3(y + b)]];
}

// ---- guesses --------------------------------------------------------------------------------------

/** What a map says of a building (OpenStreetMap's tags), and guesses for the rest: `guessed` names those. `homeFloor` is
 *  the storey the home is on, when known: the building has at least that many. */
export function guessWithin(tags: Record<string, unknown> | null | undefined, homeFloor = 0): Pick<Within, 'floors' | 'floor_height' | 'guessed'> & { roof: { type: 'flat' | 'gable' | 'hip'; height?: number } } {
  const t = tags ?? {}, guessed: string[] = [];
  const num = (k: string): number | null => { const n = parseFloat(String(t[k] ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
  const shape = String(t['roof:shape'] ?? '').toLowerCase();
  const type = ['gabled', 'half-hipped', 'gambrel', 'saltbox'].includes(shape) ? 'gable' : ['hipped', 'pyramidal', 'mansard'].includes(shape) ? 'hip' : 'flat';
  if (!shape) guessed.push('roof');
  const high = num('height') ?? num('building:height'), told = num('building:levels'), least = homeFloor + 1;
  const roofHigh = type === 'flat' ? 0 : num('roof:height') ?? WITHIN_DEFAULTS.roof_height;
  let floors = told !== null ? Math.round(told) : high !== null ? Math.round((high - roofHigh) / WITHIN_DEFAULTS.floor_height) : Math.max(3, least);
  floors = Math.min(MOST_STOREYS, Math.max(1, floors));
  if (told === null) guessed.push('floors');
  if (floors < least) { floors = Math.min(MOST_STOREYS, least); if (!guessed.includes('floors')) guessed.push('floors'); }
  const each = high !== null && told !== null ? (high - roofHigh) / floors : NaN;
  const fits = each >= 2.4 && each <= 4.5;
  if (!fits) guessed.push('floor_height');
  return { floors, floor_height: fits ? Math.round(each * 100) / 100 : WITHIN_DEFAULTS.floor_height, roof: { type, ...(type === 'flat' ? {} : { height: roofHigh }) }, guessed: guessed.sort() };
}
