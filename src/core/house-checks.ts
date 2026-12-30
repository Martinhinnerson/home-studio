// Checks on a house that loads but cannot be what was meant (#580): a thing far off the plot (or the house), and two floors of
// one building in the same height. Warnings, never refusals. `check`, `edit`, `health` and the editor's House tab show them.
import type { Floor, House, P2, Rect, Wall } from './spec.ts';
import { leafHeight } from '../geom/openings.ts';
import { roomGeometry, tidyOutline } from '../geom/room-geometry.ts';
import { inWells } from '../geom/stairwell.ts';
import { stackOf } from './outbuild.ts';
import { boxOnSite, rectRing, ringToSite, toSite } from './frame.ts';
import { showLength } from './display-units.ts';
import { normalize } from './normalize.ts';
import { followProblem, robotsOf } from './robot-house.ts';
import type { RobotDoubt } from './robot-track.ts';

export interface FarOff {
  code: 'far-off';
  id: string;
  /** its place in the file, for what is not an item (a wall, a site line or area) */
  src?: string;
  kind: 'thing' | 'wall';
  floor: string;           // a floor id, or "site"
  at: P2;
  /** what it is far from: the plot, or (no plot given) the house */
  of: 'plot' | 'house';
  margin: number;          // how far outside is still fine
  limit: Rect;             // the plot or house grown by the margin
  message: string;
}

export interface FloorOverlap {
  code: 'floor-overlap';
  lower: string;
  upper: string;
  upperZ: number;
  lowerTop: number;
  message: string;
}

/** What Live last heard of a robot's map, when that says that it is in doubt (#957); only the editor knows it. */
export type HeardDoubt = (id: string) => RobotDoubt | null | undefined;
/** A followed robot that cannot be shown. `geo`: it says where it is on the globe, and the house does not (#950); `map`: its
 *  own map is not lined up with the drawing (#953); `doubt`: it was, and what the robot tells no longer agrees (#957). */
export interface RobotPlace { code: 'robot-place'; why: 'geo' | 'map' | 'doubt'; doubt?: RobotDoubt; id: string; name: string; floor: string; at?: P2; message: string }

export type HouseCheck = FarOff | FloorOverlap | RobotPlace;

const union = (rects: Rect[]): Rect | null => rects.length
  ? [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))]
  : null;
const boxOf = (points: number[][]): Rect | null => union(points.map((p) => [p[0], p[1], p[0], p[1]] as Rect));
const same = (a: Rect, b: Rect) => a.every((v, i) => Math.abs(v - b[i]) < 1e-3);

/** The walls that hang together with the most others: the house, when no room says where it is. */
function mainWalls(rects: Rect[]): Rect[] {
  const GAP = 1;
  const group = rects.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    if (a[0] <= b[2] + GAP && b[0] <= a[2] + GAP && a[1] <= b[3] + GAP && b[1] <= a[3] + GAP) group[root(j)] = root(i);
  }
  const size = new Map<number, number>();
  rects.forEach((_, i) => size.set(root(i), (size.get(root(i)) ?? 0) + 1));
  const best = [...size].sort((a, b) => b[1] - a[1])[0]?.[0];
  return rects.filter((_, i) => root(i) === best);
}

/** The area things are measured against, and how far outside it is still fine. Both come from the plot's and the house's
 *  own size: half the plot's longer side (10 m at least), or without a plot twice the house's (30 m at least). */
export function placementLimit(house: House): { of: 'plot' | 'house'; margin: number; limit: Rect } | null {
  const rooms = union(house.floors.flatMap((f) => f.rooms.flatMap((r) => r.rects.map((q) => boxOnSite(f.frame, q) as Rect))));
  // a house file without a plot gets one 10 m round its outer walls, which follows a stray wall: that one says nothing
  const fp = house.site.footprint;
  const given = house.site.plot && !(fp && same(house.site.plot, [fp[0] - 10, fp[1] - 10, fp[2] + 10, fp[3] + 10])) ? house.site.plot : null;
  const home = rooms ?? union(mainWalls(house.floors.flatMap((f) => f.walls.map((w) => boxOnSite(f.frame, w.rect) as Rect))));
  const core = union([given, home].filter((r): r is Rect => !!r));
  if (!core) return null;
  const side = Math.max(core[2] - core[0], core[3] - core[1]);
  const margin = Math.round(given ? Math.max(10, side / 2) : Math.max(30, side * 2));
  return { of: given ? 'plot' : 'house', margin, limit: [core[0] - margin, core[1] - margin, core[2] + margin, core[3] + margin] };
}

const num = (v: number) => Math.round(v * 100) / 100 + 0;

function farOff(house: House): FarOff[] {
  const area = placementLimit(house);
  if (!area) return [];
  const { of, margin, limit } = area;
  const past = ([x, y]: P2) => Math.max(limit[0] - x, x - limit[2], limit[1] - y, y - limit[3]);
  const out: FarOff[] = [];
  const frames = new Map(house.floors.map((f) => [f.id, f.frame]));          // a turned building's things, on the site (#603)
  const add = (kind: FarOff['kind'], id: string, floor: string, p: P2, src?: string) => {
    const at: P2 = [num(p[0]), num(p[1])];
    const where = `[${showLength(at[0])}, ${showLength(at[1])}]`;
    out.push({ code: 'far-off', kind, ...(src ? { src } : {}), id, floor, at, of, margin, limit,
      message: `${id} at ${where} is far off the ${of}: more than ${showLength(margin)} outside it (limit: x ${showLength(limit[0])} to ${showLength(limit[2])}, y ${showLength(limit[1])} to ${showLength(limit[3])})` });
  };
  const centre = (r: Rect): P2 => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
  const thing = (id: string, floor: string, it: { at?: number[]; rect?: Rect; points?: unknown }) => {
    const box = it.at ? null : it.rect ?? (Array.isArray(it.points) ? boxOf(it.points as number[][]) : null);
    const p = it.at ? [it.at[0], it.at[1]] as P2 : box ? centre(box) : null;
    const q = p && toSite(frames.get(floor), p);
    if (q && past(q) > 0) add('thing', id, floor, q);
  };
  for (const f of house.floors) {
    for (const w of f.walls) {
      // the farthest corner of its footprint: a wall with one end stretched away is wrong too
      const far = ([...ringToSite(f.frame, rectRing(w.rect))] as P2[]).sort((a, b) => past(b) - past(a))[0];
      if (past(far) > 0) add('wall', w.src, f.id, far, w.src);
    }
    for (const it of [...f.furniture, ...f.devices, ...f.lamps]) thing(it.uid, f.id, it);
  }
  for (const it of house.site.outdoor) thing(it.uid, 'site', it);
  // lines and areas may run on past the plot (a road, a path to the neighbour): only one wholly outside is warned about
  for (const s of [...(house.site.features ?? []), ...(house.site.ramps ?? [])]) {
    const b = boxOf(s.points);
    if (b && (b[2] < limit[0] || b[0] > limit[2] || b[3] < limit[1] || b[1] > limit[3])) add('thing', s.uid, 'site', centre(b), s.src);
  }
  return out;
}

/** Heights closer than this are the same. */
const Z_TOL = 0.02;
/** Room to stand, under a mezzanine and on it. */
const STAND = 1.8;
/** A mezzanine covers no more than this of the floor below it. */
const MEZZANINE = 0.75;
/** Less floor than this over the floor below is a matter of where the rooms' edges were drawn. */
const MIN_AREA = 0.5;
const STEP = 0.25;

/** Plan area (m2) of `upper`'s floor that lies over `lower`'s rooms, and the lower rooms' own area, by sampling. */
function shared(lower: Floor, upper: Floor): { over: number; below: number } {
  const geoms = (f: Floor) => f.rooms.flatMap((r) => { try { return [roomGeometry(r)]; } catch { return []; } });
  const a = geoms(lower), b = geoms(upper);
  const box = union(a.map((g) => g.bounds as Rect));
  if (!box || !b.length) return { over: 0, below: 0 };
  const holes = upper.wells ?? [];
  let over = 0, below = 0;
  for (let x = box[0] + STEP / 2; x < box[2]; x += STEP) for (let y = box[1] + STEP / 2; y < box[3]; y += STEP) {
    if (!a.some((g) => g.contains([x, y]))) continue;
    below++;
    if (!inWells([x, y], holes) && b.some((g) => g.contains([x, y]))) over++;
  }
  return { over: over * STEP * STEP, below: below * STEP * STEP };
}

function floorOverlaps(house: House): FloorOverlap[] {
  const out: FloorOverlap[] = [];
  const floors = house.floors;
  for (let i = 0; i < floors.length; i++) for (let j = i + 1; j < floors.length; j++) {
    if (!stackOf(floors, floors[i]).includes(floors[j])) continue;   // a detached building stacks only with itself
    const [lower, upper] = floors[i].z <= floors[j].z ? [floors[i], floors[j]] : [floors[j], floors[i]];
    const top = lower.z + lower.height;
    if (upper.z >= top - Z_TOL) continue;
    const { over, below } = shared(lower, upper);
    if (over < MIN_AREA) continue;                                    // split levels: side by side in plan
    // a mezzanine: a tall floor with a smaller one in it, room to stand under it and on it
    if (upper.z - lower.z >= STAND && top - upper.z >= STAND && over < below * MEZZANINE) continue;
    out.push({ code: 'floor-overlap', lower: lower.id, upper: upper.id, upperZ: upper.z, lowerTop: num(top),
      message: `floors ${lower.id} and ${upper.id} overlap in height: ${upper.id} is at z ${showLength(upper.z)}, below the top of ${lower.id} (z ${showLength(lower.z)} + height ${showLength(lower.height)} = ${showLength(top)})` });
  }
  return out;
}

/** Followed robots that cannot be shown: with GPS in a house without site.geo (#950), or with a map not lined up (#953). */
function robotPlaces(house: House, heard?: HeardDoubt): RobotPlace[] {
  return robotsOf(house).flatMap((r) => {
    const doubt = heard?.(r.id) ?? undefined, why = followProblem(house, r) ?? (doubt ? 'doubt' as const : null), name = r.name ?? r.id;
    return why ? [{ code: 'robot-place' as const, why, ...(why === 'doubt' && { doubt }), id: r.id, name, floor: r.floor, ...(r.at && { at: r.at }),
      message: why === 'geo' ? `${name} says where it is by GPS, but the house has no place on the map (site.geo), so it is not shown where it drives`
        : why === 'doubt' ? `${name} tells of its map something else than when it was lined up (${doubt}), so it is not shown where it drives`
        : `${name} has a map of its own that is not lined up with the drawing (track.map), so it is not shown where it drives` }] : [];
  });
}

/** Every check, the floors first. */
export function houseChecks(house: House, heard?: HeardDoubt): HouseCheck[] {
  return [...floorOverlaps(house), ...farOff(house), ...robotPlaces(house, heard)];
}

/** The messages a change brought: what the house after it says that the house before it did not (both as raw house data).
 *  What was already far off and was not touched is not said again. */
export function newChecks(before: () => unknown, after: unknown, dir?: string): string[] {
  const of = (raw: unknown) => { try { return houseChecks(normalize(raw as Parameters<typeof normalize>[0], { dir })).map((c) => c.message); } catch { return []; } };
  const now = of(after);
  if (!now.length) return now;
  let was: string[] = [];
  try { was = of(before()); } catch { /* a seed: nothing before */ }
  return now.filter((m) => !was.includes(m));
}

/** A room's outline as one string, however it was written (points either way round, or rectangles): its corners,
 *  area and length, to the millimetre. Null for a shape that is none. */
function outlineKey(room: { points?: P2[]; rects?: Rect[] }): string | null {
  let g: ReturnType<typeof roomGeometry>;
  try { g = roomGeometry(room); } catch { return null; }
  const mm = (v: number) => Math.round(v * 1000) + 0, corners: string[] = [];
  if (room.points) {
    const p = tidyOutline(room.points);
    p.forEach((b, i) => {
      const a = p[(i + p.length - 1) % p.length]!, c = p[(i + 1) % p.length]!;
      if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-6) corners.push(`${mm(b[0])},${mm(b[1])}`);
    });
  } else {
    // a corner of the rectangles together: an odd number of the four squares round the point is covered
    const xs = [...new Set(room.rects!.flatMap((r) => [r[0], r[2]]))], ys = [...new Set(room.rects!.flatMap((r) => [r[1], r[3]]))], d = 1e-5;
    const covered = (x: number, y: number) => room.rects!.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
    for (const x of xs) for (const y of ys) {
      if ([covered(x - d, y - d), covered(x + d, y - d), covered(x - d, y + d), covered(x + d, y + d)].filter(Boolean).length % 2) corners.push(`${mm(x)},${mm(y)}`);
    }
  }
  return `${corners.sort().join(' ')} ${mm(g.area)} ${mm(g.perimeter)}`;
}

/** Rooms of one floor drawn with the same outline (#862): one finding for each such set. Nothing is removed. */
export function sameOutlines(house: House): { floor: string; message: string; ids: string[] }[] {
  return house.floors.flatMap((f) => {
    const by = new Map<string, string[]>();
    for (const r of f.rooms) {
      const key = outlineKey(r);
      if (key) by.set(key, [...(by.get(key) ?? []), r.key]);
    }
    return [...by.values()].filter((keys) => keys.length > 1).map((ids) => ({ floor: f.id, ids,
      message: `floor ${f.id}: rooms ${ids.join(' and ')} have the same outline: delete the one that is not meant (room.delete)` }));
  });
}

/** Two openings in one wall whose spans along it AND whose heights (sill to head) overlap by more than a millimetre (#625).
 *  Stacked windows are fine. A check error (`check`, `health`), never a load error, so the house still opens to be repaired. */
export function openingOverlaps(house: House): { floor: string; wall: string; message: string; ids: string[] }[] {
  const out: { floor: string; wall: string; message: string; ids: string[] }[] = [];
  const tol = 1e-3;
  for (const f of house.floors) for (const w of f.walls) {
    const id = (w as { id?: string }).id ?? w.src;
    const span = (o: Wall['ops'][number]): [number, number] => [
      o.sill ?? (o.kind === 'window' ? f.sill : 0),
      o.kind === 'window' ? o.head ?? f.head : o.kind === 'door' ? leafHeight(o.head, f) : o.head ?? f.door_height,
    ];
    w.ops.forEach((p, i) => w.ops.slice(i + 1).forEach((q, k) => {
      if (!(p.a < q.b - tol && q.a < p.b - tol)) return;
      const [ps, ph] = span(p), [qs, qh] = span(q);
      if (!(ps < qh - tol && qs < ph - tol)) return;
      const n1 = `opening ${i + 1} (${p.kind})`, n2 = `opening ${i + k + 2} (${q.kind})`;
      out.push({ floor: f.id, wall: id, ids: [id], message: `floor ${f.id}, ${id}: ${n1} and ${n2} overlap (${p.a.toFixed(2)}..${p.b.toFixed(2)} and ${q.a.toFixed(2)}..${q.b.toFixed(2)} along the wall, heights ${ps.toFixed(2)}..${ph.toFixed(2)} and ${qs.toFixed(2)}..${qh.toFixed(2)})` });
    }));
  }
  return out;
}
