// Outbuildings (#122): detached buildings, canopy posts and ramps, read from the house file.
//
// A detached building is a set of ordinary floors with `building: <name>`: walls, openings, rooms,
// roofs and the editor's tools work on it as on any floor. Its floors stack only among themselves:
// the house is the floors without a `building`, and the house's base floor, top floor, footprint and
// next-floor-up are found among those (mainFloors, stackOf).
// A canopy is a roof with `posts`; a ramp is an entry of `site.ramps`.
import type { P2, Posts, Ramp, Rect, Roof, Side } from './spec.ts';
import { slug } from './normalize.ts';

type Fail = (m: string) => never;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The house's own floors: those without a `building` (all of them when every floor has one). */
export function mainFloors<F extends { building?: string | null }>(floors: F[]): F[] {
  const own = floors.filter((f) => !f.building);
  return own.length ? own : floors;
}

/** The floors a floor stacks with: the same building's (the house's for a floor without one). */
export function stackOf<F extends { building?: string | null }>(floors: F[], f: F): F[] {
  return f.building ? floors.filter((o) => o.building === f.building) : mainFloors(floors);
}

/** The room a floor structure takes between a ceiling and the next floor. Up to this the façade reaches the next
 *  floor and nothing is said; a larger gap is shown as one (#775). */
export const SLAB_MAX = 0.5;

/** The lowest floor of the same building that is higher than `f` and lies over it in plan (their walls' boxes share
 *  more than 0.5 m both ways; a floor without walls counts). A floor beside it, at a split level, does not. */
export function floorOver<F extends { building?: string | null; z: number; walls: { rect: Rect }[] }>(floors: F[], f: F): F | undefined {
  const box = (x: F) => x.walls.length ? [Math.min(...x.walls.map((w) => w.rect[0])), Math.min(...x.walls.map((w) => w.rect[1])),
    Math.max(...x.walls.map((w) => w.rect[2])), Math.max(...x.walls.map((w) => w.rect[3]))] as const : null;
  const mine = box(f);
  const over = (x: F) => { const b = box(x); return !mine || !b || (Math.min(mine[2], b[2]) - Math.max(mine[0], b[0]) > 0.5 && Math.min(mine[3], b[3]) - Math.max(mine[1], b[1]) > 0.5); };
  return stackOf(floors, f).filter((o) => o.z > f.z + 0.0015 && over(o)).sort((a, b) => a.z - b.z)[0];
}

/** The level of the base floor among those `f` stacks with: the lowest at or above ground (`grade` for a detached
 *  building, 0 for the house), else the lowest of all. Floors under it are cellars. */
export function baseLevel<F extends { building?: string | null; z: number }>(floors: F[], f: F, grade: number): number {
  const zs = stackOf(floors, f).map((x) => x.z);
  const ground = zs.filter((z) => z >= (f.building ? grade : 0) - 1e-6);
  return Math.min(...(ground.length ? ground : zs));
}

/** The detached buildings: name -> their floors, bottom up. */
export function buildings<F extends { building?: string | null; z: number }>(floors: F[]): Map<string, F[]> {
  const out = new Map<string, F[]>();
  for (const f of floors) if (f.building) out.set(f.building, [...(out.get(f.building) ?? []), f]);
  for (const v of out.values()) v.sort((a, b) => a.z - b.z);
  return out;
}

/** A floor's name where floors of several buildings stand in one list (#604): 'Cottage 2, Upstairs'; the house's own by name. */
export function floorTitle(f: { id: string; name?: string; building?: string | null }): string {
  const name = f.name || f.id;
  return f.building && !name.toLowerCase().includes(f.building.toLowerCase()) ? `${f.building}, ${name}` : name;
}

/** A floor's `building` key: a non-empty name, or null. */
export function buildingOf(fl: Record<string, any>, id: string): string | null {
  if (fl.building === undefined || fl.building === null || fl.building === false) return null;
  if (typeof fl.building !== 'string' || !fl.building.trim()) throw new Error(`floor ${id} building: the name of the detached building it belongs to (a garage)`);
  return fl.building.trim();
}

// ---- canopy posts -----------------------------------------------------------------------------------

/** Where a canopy's posts go by default: under the rect's corners off the `against` sides, inset by half
 *  a post, and no more than `spacing` apart along a free side. */
export function postSpots(rect: Rect, against: Side[] = [], size = 0.12, spacing = 3.0): P2[] {
  const [x0, y0, x1, y1] = rect, h = size / 2;
  const a = new Set(against);
  const X0 = x0 + h, X1 = x1 - h, Y0 = y0 + h, Y1 = y1 - h;
  const out: P2[] = [];
  const add = (p: P2) => { if (!out.some((q) => Math.abs(q[0] - p[0]) < 1e-6 && Math.abs(q[1] - p[1]) < 1e-6)) out.push([r3(p[0]), r3(p[1])]); };
  // a side is free when it is not against a wall; a corner stands free when both its sides are
  const corners: [P2, Side, Side][] = [[[X0, Y0], 's', 'w'], [[X1, Y0], 's', 'e'], [[X1, Y1], 'n', 'e'], [[X0, Y1], 'n', 'w']];
  for (const [p, s1, s2] of corners) if (!a.has(s1) && !a.has(s2)) add(p);
  const along = (p: P2, q: P2) => {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.ceil(L / spacing - 1e-6);
    for (let k = 1; k < n; k++) add([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  };
  if (!a.has('s') && !a.has('w') && !a.has('e')) along([X0, Y0], [X1, Y0]);
  if (!a.has('n') && !a.has('w') && !a.has('e')) along([X0, Y1], [X1, Y1]);
  if (!a.has('w') && !a.has('s') && !a.has('n')) along([X0, Y0], [X0, Y1]);
  if (!a.has('e') && !a.has('s') && !a.has('n')) along([X1, Y0], [X1, Y1]);
  return out;
}

/** A roof's `posts`: true (under its free corners), a list of [x, y], or {at, size, material, base}. */
export function postsOf(v: unknown, roof: Roof, src: string, grade: number, floorZ: number | null, fail: Fail): Posts | null {
  if (v === undefined || v === null || v === false) return null;
  const o: Record<string, any> = v === true ? {} : Array.isArray(v) ? { at: v } : isObj(v) ? v : fail(`${src}.posts: true, a list of [x, y], or {at, size, material, base}`);
  for (const k of Object.keys(o)) if (!['at', 'size', 'material', 'base'].includes(k)) fail(`${src}.posts: '${k}' is not a key (at, size, material, base)`);
  const size = o.size ?? 0.12;
  if (typeof size !== 'number' || !(size >= 0.04 && size <= 1)) fail(`${src}.posts.size: a post's side in metres, 0.04 to 1`);
  let at: P2[];
  if (o.at === undefined || o.at === true) {
    if (!roof.rect) fail(`${src}.posts: a roof on posts needs its rect (it stands over open ground)`);
    at = postSpots(roof.rect!, roof.against ?? [], size);
  } else {
    if (!Array.isArray(o.at) || !o.at.length) fail(`${src}.posts.at: a list of [x, y]`);
    at = (o.at as unknown[]).map((p, k) => {
      if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => typeof x === 'number' && Number.isFinite(x))) fail(`${src}.posts.at[${k}]: [x, y] in metres`);
      return [Number((p as number[])[0]), Number((p as number[])[1])] as P2;
    });
  }
  if (o.material !== undefined && (typeof o.material !== 'string' || !o.material)) fail(`${src}.posts.material: a material id or "#rrggbb"`);
  if (o.base !== undefined && (typeof o.base !== 'number' || !Number.isFinite(o.base))) fail(`${src}.posts.base: metres above the roof's floor`);
  return { at, size, material: o.material ?? 'white', base: o.base ?? r3(grade - (floorZ ?? 0)) };
}

// ---- ramps --------------------------------------------------------------------------------------

const RAMP_KEYS = ['id', 'name', 'points', 'levels', 'from', 'to', 'width', 'material', 'walls', 'entity', 'kind'];

/** site.ramps: each {name, points (its centre line), levels (or from, to), width, material, walls}. */
export function ramps(v: unknown, fail: Fail): Ramp[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail('site.ramps: a list of ramps ({name, points, levels, width, walls})');
  const taken = new Set<string>();
  return (v as unknown[]).map((e, i) => {
    const src = `site.ramps[${i}]`;
    const f: Fail = (m) => fail(`${src}: ${m}`);
    if (!isObj(e)) f('a ramp is {name, points, levels, width, walls}');
    for (const k of Object.keys(e as object)) if (!RAMP_KEYS.includes(k)) f(`'${k}' is not a key of a ramp (${RAMP_KEYS.join(', ')})`);
    const r = e as Record<string, any>;
    if (!Array.isArray(r.points) || r.points.length < 2) f('points: its centre line, at least two [x, y], from the top end down');
    const points = (r.points as unknown[]).map((p, k) => {
      if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => typeof x === 'number' && Number.isFinite(x))) f(`points[${k}]: [x, y] in metres`);
      return [Number((p as number[])[0]), Number((p as number[])[1])] as P2;
    });
    for (let k = 1; k < points.length; k++) if (Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]) < 0.05) f(`points[${k}] is on points[${k - 1}]`);
    let levels: number[];
    if (r.levels !== undefined) {
      if (r.from !== undefined || r.to !== undefined) f('give levels, or from and to, not both');
      if (!Array.isArray(r.levels) || r.levels.length !== points.length || !r.levels.every((x: unknown) => typeof x === 'number' && Number.isFinite(x))) {
        f(`levels: one height per point (${points.length}), metres above the garden's level`);
      }
      levels = r.levels.map(Number);
    } else {
      const from = r.from ?? 0, to = r.to;
      if (typeof from !== 'number' || typeof to !== 'number') f('give levels (a height per point), or to (and from): the ends\' heights above the garden\'s level');
      const cum = [0];
      for (let k = 1; k < points.length; k++) cum.push(cum[k - 1] + Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]));
      levels = cum.map((c) => r3(from + ((to - from) * c) / cum[cum.length - 1]));
    }
    const width = r.width ?? 3;
    if (typeof width !== 'number' || !(width >= 0.5)) f('width: metres between the walls, at least 0.5');
    let walls: Ramp['walls'] = { height: 0.3, thickness: 0.2, material: 'concrete', sides: 'both' };
    if (r.walls === false || r.walls === null) walls = null;
    else if (r.walls !== undefined && r.walls !== true) {
      if (!isObj(r.walls)) f('walls: {height, thickness, material, sides}, or false for none');
      for (const k of Object.keys(r.walls)) if (!['height', 'thickness', 'material', 'sides'].includes(k)) f(`walls: '${k}' is not a key (height, thickness, material, sides)`);
      const w = r.walls;
      if (w.height !== undefined && (typeof w.height !== 'number' || w.height < 0)) f('walls.height: metres above the ground beside it, 0 or more');
      if (w.thickness !== undefined && (typeof w.thickness !== 'number' || !(w.thickness >= 0.05))) f('walls.thickness: metres, at least 0.05');
      if (w.sides !== undefined && !['both', 'left', 'right'].includes(w.sides)) f('walls.sides: both, left or right (looking down the ramp)');
      if (w.material !== undefined && (typeof w.material !== 'string' || !w.material)) f('walls.material: a material id or "#rrggbb"');
      walls = { height: w.height ?? 0.3, thickness: w.thickness ?? 0.2, material: w.material ?? 'concrete', sides: w.sides ?? 'both' };
    }
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : 'Ramp';
    let uid = r.id !== undefined && r.id !== null && r.id !== '' ? String(r.id) : `site:ramp:${slug(name) || 'ramp'}`;
    if (taken.has(uid)) { if (r.id) f(`id '${uid}' is given twice`); let n = 2; while (taken.has(`${uid}-${n}`)) n++; uid = `${uid}-${n}`; }
    taken.add(uid);
    const out: Ramp = { uid, src, name, points, levels, width, material: typeof r.material === 'string' && r.material ? r.material : 'pavers', walls };
    for (const k of ['entity', 'kind']) if (r[k] !== undefined) out[k] = r[k];
    return out;
  });
}

/** A ramp's centre line with a level per point, and its total length. */
export function rampLength(r: Pick<Ramp, 'points'>): number {
  let L = 0;
  for (let k = 1; k < r.points.length; k++) L += Math.hypot(r.points[k][0] - r.points[k - 1][0], r.points[k][1] - r.points[k - 1][1]);
  return L;
}

/** Its steepest part, in percent (rise over run). */
export function rampSlope(r: Pick<Ramp, 'points' | 'levels'>): number {
  let s = 0;
  for (let k = 1; k < r.points.length; k++) {
    const run = Math.hypot(r.points[k][0] - r.points[k - 1][0], r.points[k][1] - r.points[k - 1][1]);
    s = Math.max(s, Math.abs(r.levels[k] - r.levels[k - 1]) / (run || 1));
  }
  return r3(s * 100);
}
