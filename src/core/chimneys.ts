// A chimney that is one thing through the house (#859). In the file it is written once, on the floor where it starts:
//
//   floors:
//     - id: basement
//       chimneys:
//         - {name: Stack, at: [4, 3], size: [0.9, 0.6], material: brick, openings: [{floor: main, side: s, at: [0.15, 0.3], size: [0.6, 0.6], depth: 0.35}]}
//
// It goes up through every floor of its building that lies over it (`to`: only as far as that floor) and, when there is
// no floor above the last, out through the roof (`above`: how far over it). On each floor it passes, normalize puts a
// solid block (#87) with the chimney's own `src`, from that floor up to the next: so the plan, the rooms round it, the
// checks and the 3D floor see it as they see a block, and a click on any of them is the one chimney. What stands above
// the last floor, and a chimney outside the walls seen from outside, is geom/chimney.ts. Pure.
import { cutVolumes, rectOutline, type CutVolume } from '../geom/block-solid.ts';
import { stackOf } from './outbuild.ts';
import type { Block, Floor, P2, Rect, Side } from './spec.ts';

/** A fireplace opening: a recess in one side on one floor. `at` is [along the side from its left end seen from outside,
 *  above that floor], `size` [width, height]. */
export interface ChimneyOpening { floor: string; side: Side; at: P2; size: P2; depth: number }
export interface Chimney {
  id?: string;
  name: string | null;
  at: P2;                  // its middle
  size: P2;                // along x and y
  material: string;
  to: string | null;       // the last floor it goes through; null: as high as the building goes there
  above: number | null;    // metres over the roof; null: 0.7 above the roof there, or above 0.3 under the ridge
  openings: ChimneyOpening[];
  floors: string[];        // the floors it passes, from below (derived)
  through: boolean;        // no floor above the last: it goes on through the roof (derived)
  src: string;
}

export const CHIMNEY_DEFAULTS = { size: [0.6, 0.6] as P2, material: 'chimney', above: 0.7 };
/** A floor lies over (or beside) a chimney when the box round its outer walls, this much larger, has its middle in it. */
const NEAR = 1;
const SIDES: Side[] = ['n', 's', 'e', 'w'];
type Fail = (m: string) => never;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const given = (v: unknown) => v !== undefined && v !== null;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

export const chimneyRect = (c: Pick<Chimney, 'at' | 'size'>): Rect => [r6(c.at[0] - c.size[0] / 2), r6(c.at[1] - c.size[1] / 2), r6(c.at[0] + c.size[0] / 2), r6(c.at[1] + c.size[1] / 2)];

type Level = Pick<Floor, 'id' | 'z' | 'walls'> & { building?: string | null };
/** Whether the floor's walls reach the point (a floor without outer walls does everywhere). */
export function reaches(f: Pick<Floor, 'walls'>, p: P2, by = NEAR): boolean {
  const o = f.walls.filter((w) => w.outer).map((w) => w.rect);
  if (!o.length) return true;
  return p[0] >= Math.min(...o.map((r) => r[0])) - by && p[0] <= Math.max(...o.map((r) => r[2])) + by
    && p[1] >= Math.min(...o.map((r) => r[1])) - by && p[1] <= Math.max(...o.map((r) => r[3])) + by;
}

/** The floors a chimney on `start` can go through, from below, the start first; one at each level. */
export function chimneyFloors<F extends Level>(floors: F[], start: F, at: P2): F[] {
  const out: F[] = [start];
  for (const f of stackOf(floors, start).filter((o) => o !== start && o.z > start.z + 0.0015 && reaches(o, at)).sort((a, b) => a.z - b.z)) {
    if (f.z > out.at(-1)!.z + 0.0015) out.push(f);
  }
  return out;
}

function pair(v: unknown, where: string, fail: Fail): P2 {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return fail(`${where} is two numbers in metres`);
  return [v[0], v[1]];
}

const KEYS = ['id', 'name', 'at', 'size', 'material', 'to', 'above', 'openings'];
const OPENING_KEYS = ['floor', 'side', 'at', 'size', 'depth'];

function parse(c: unknown, i: number, floor: Floor, floors: Floor[], fail: Fail, warn: (m: string) => void): Chimney {
  const where = `floor ${floor.id}, chimneys ${i + 1}`;
  if (!isObj(c)) return fail(`${where}: a chimney is {at: [x, y], size: [w, d], material, to, above, openings}`);
  for (const k of Object.keys(c)) if (!KEYS.includes(k)) warn(`${where}: unknown key '${k}'`);
  const at = pair(c.at, `${where} at`, fail), size = given(c.size) ? pair(c.size, `${where} size`, fail) : [...CHIMNEY_DEFAULTS.size] as P2;
  if (!(size[0] > 0.05 && size[1] > 0.05)) fail(`${where}: size is [w, d], more than 5 cm each`);
  if (given(c.id) && (typeof c.id !== 'string' || !c.id)) fail(`${where}: id must be a non-empty string`);
  const above = given(c.above) ? Number(c.above) : null;
  if (above !== null && !(typeof c.above === 'number' && above >= 0)) fail(`${where}: above is metres over the roof, 0 or more`);
  const all = chimneyFloors(floors, floor, at);
  let last = all.length - 1;
  const to = given(c.to) ? String(c.to) : null;
  if (to !== null) {
    const end = floors.find((f) => f.id === to);
    if (!end) fail(`${where}: to: there is no floor '${to}'`);
    if (!stackOf(floors, floor).includes(end!)) fail(`${where}: to: '${to}' is not a floor of the same building`);
    if (end!.z < floor.z - 0.0015) fail(`${where}: to: '${to}' lies below the floor the chimney starts on`);
    last = all.reduce((n, f, k) => (f.z <= end!.z + 0.0015 ? k : n), 0);
  }
  const passed = all.slice(0, last + 1).map((f) => f.id);
  if (given(c.openings) && !Array.isArray(c.openings)) fail(`${where}: openings is a list of {floor, side, at, size, depth}`);
  const openings = ((c.openings ?? []) as unknown[]).map((o, k): ChimneyOpening => {
    const w = `${where}, opening ${k + 1}`;
    if (!isObj(o)) return fail(`${w}: an opening is {floor, side, at: [x, y], size: [width, height], depth}`);
    for (const key of Object.keys(o)) if (!OPENING_KEYS.includes(key)) warn(`${w}: unknown key '${key}'`);
    const on = given(o.floor) ? String(o.floor) : floor.id;
    if (!floors.some((f) => f.id === on)) fail(`${w}: there is no floor '${on}'`);
    if (!passed.includes(on)) warn(`${w}: the chimney does not go through floor ${on}; the opening is left out`);
    if (!SIDES.includes(o.side)) fail(`${w}: side is n, s, e or w`);
    if (typeof o.depth !== 'number' || !Number.isFinite(o.depth)) fail(`${w}: depth is metres into the chimney`);
    return { floor: on, side: o.side, at: pair(o.at, `${w} at`, fail), size: pair(o.size, `${w} size`, fail), depth: o.depth };
  });
  return { ...(given(c.id) ? { id: String(c.id) } : {}), name: given(c.name) ? String(c.name) : null, at, size,
    material: String(c.material ?? CHIMNEY_DEFAULTS.material), to, above, openings, floors: passed, through: last === all.length - 1, src: `${floor.id}.chimneys[${i}]` };
}

/** Reads every floor's `chimneys:` and gives each floor passed its part as a block, after the file's own blocks (whose
 *  numbers stay). `raw[k]` is the file's entry of `floors[k]`. A house without chimneys is left as it was. */
export function addChimneys(floors: Floor[], raw: any[], fail: Fail, warn: (m: string) => void): void {
  const found = floors.flatMap((f, k) => {
    const list = raw[k]?.chimneys;
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) return fail(`floor ${f.id}: chimneys is a list of {at: [x, y], size, material, to, above, openings}`);
    if (!list.length) return [];
    f.chimneys = list.map((c, i) => parse(c, i, f, floors, fail, warn));
    return f.chimneys;
  });
  for (const c of found) {
    c.floors.forEach((id, k) => {
      const f = floors.find((x) => x.id === id)!;
      const height = chimneyPart(floors, c, k);
      const rect = chimneyRect(c);
      const own = c.openings.flatMap((o, n) => (o.floor === id ? [{ o, n }] : []));
      const cuts = cutVolumes(rectOutline(rect), height, own.map((x) => x.o));
      if (!Array.isArray(cuts)) return fail(`${c.src}, opening ${own[cuts.cut]!.n + 1}: ${cuts.problem}`);
      const block: Block = { points: rectOutline(rect), rect, height, material: c.material, name: c.name ?? 'Chimney', ...(cuts.length ? { cuts } : {}), chimney: true, src: c.src };
      (f.blocks ??= []).push(block);
    });
  }
}

/** How high the part on the k-th floor it passes is: up to the next floor it passes, the last one to its ceiling. */
export function chimneyPart(floors: Pick<Floor, 'id' | 'z' | 'height'>[], c: Pick<Chimney, 'floors'>, k: number): number {
  const f = floors.find((x) => x.id === c.floors[k])!, next = c.floors[k + 1] ? floors.find((x) => x.id === c.floors[k + 1])! : null;
  return r6(next ? next.z - f.z : f.height);
}

/** Every chimney of the house, in the file's order. */
export const chimneysOf = (house: { floors: Pick<Floor, 'chimneys'>[] }): Chimney[] => house.floors.flatMap((f) => f.chimneys ?? []);
/** The chimney with this `src`. */
export const chimneyAt = (house: { floors: Pick<Floor, 'chimneys'>[] }, src: string | undefined | null): Chimney | undefined => (src ? chimneysOf(house).find((c) => c.src === src) : undefined);
export const CHIMNEY_SRC = /^([^.\s]+)\.chimneys\[(\d+)\]$/;
export type { CutVolume };
