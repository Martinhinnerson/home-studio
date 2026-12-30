// Sun in the garden (#1015): for each bed and lawn, the hours of direct sun a day in each month, and whether that is full
// sun, part shade or shade in the growing season. Pure.
//
// MODELLED from the drawing, not measured: a clear sky all the time, and only what is drawn.
//  - Days and times: the sun table's grid (core/sun-table.ts): every 7th day of the year, every 15 minutes. The sun counts from
//    LOW_SUN degrees up: lower it is weak and nearly always behind something outside the drawing.
//  - Where: about a dozen points spread over the bed, just over its soil. A bed half in the sun counts half.
//  - In the way: what the sun table has (walls, roofs, the building round the home, site.context neighbours, the ground),
//    and trees, bushes (placed or planted by a brush) and hedges. Not fences, garden walls, sheds, pergolas, balconies or
//    trees outside the drawing.
//  - A crown is the solid of core/crowns.ts and lets nothing through in leaf. When a deciduous tree or bush is bare,
//    BARE_PASS of the sun comes through; the leaves come and go with the viewer's seasons (viewer/season.ts). Spruces, pines,
//    columns, balls of box and hedges stay solid all year.
//  - What grows in a bed does not shade that bed (its bushes and the hedge in it); a tree standing in it does.
//  - The class goes by the hours and by when they come: see sunClass.
//  - `patches` (garden-fit.ts): the same for a single plant or a row, at the middle of its crown. It does not shade itself,
//    nor does a bush or hedge about as low as it is: plants in a row or a group grow into each other and stand in the same light.
import type { ContextBuilding } from './geo.ts';
import { ball, crownHits, crownOf } from './crowns.ts';
import { toOwn } from './frame.ts';
import { sunPosition, sunVector } from './solar.ts';
import type { Gate, House, Item, P2, SiteFeature, Wall } from './spec.ts';
import { inPoly, prismHits, roomAt, shadowTest, terrainHits, wallHits } from './sun-study.ts';
import { DAY_STEP, DAYS, SLOT_MIN, SLOTS } from './sun-table.ts';
import { treeKind } from './tree-kind.ts';
import { standing } from '../geom/outdoor-level.ts';
import { plantingItems } from '../geom/planting.ts';
import { areaOf } from '../geom/site-shape.ts';
import { gridAt, terrainOf } from '../geom/terrain-mesh.ts';
import { leafSeason } from '../viewer/season.ts';

type V3 = [number, number, number];

/** The share of the direct sun that comes through a bare crown: a rule of thumb, not measured. */
export const BARE_PASS = 0.7;
/** Degrees over the horizon from which the sun counts. */
export const LOW_SUN = 5;
/** Hours of direct sun a day, on the average over the growing season, from which a place is in full sun and in part shade;
 *  below that it is in shade. The limits gardeners use (the RHS: over six hours, three to six). */
export const FULL_SUN = 6, PART_SHADE = 3;
/** The middle of the day: this many hours round the time the sun stands highest (about 10 to 16 by the sun). */
export const MIDDAY = 6;
/** Hours of sun a place needs in the middle of the day, on the average over the season, to be in full sun. Far north the
 *  summer sun rises in the north-east and sets in the north-west, so the north side of a house gets six hours and more of
 *  low morning and evening sun: gardeners call that part shade (docs/garden-plan.md, Sun classes, has the sources). A third
 *  of the middle of the day, not half: an east or west wall gets just half of it, and must not tip over by a few minutes. */
export const MIDDAY_FULL_SUN = 2;
/** A bush or hedge up to this many times as high as a single plant does not shade it (they grow side by side). */
const AS_LOW = 1.25;
/** May to August, when most things grow and the trees are in leaf; November to February in the south. */
export const seasonMonths = (latitude: number): number[] => (latitude < 0 ? [11, 12, 1, 2] : [5, 6, 7, 8]);

export type SunClass = 'full_sun' | 'part_shade' | 'shade';
/** Full sun: six hours a day or more, two or more of them in the middle of the day. Part shade: three hours or more. */
export const sunClass = (hours: number, midday: number): SunClass => (hours >= FULL_SUN && midday >= MIDDAY_FULL_SUN ? 'full_sun' : hours >= PART_SHADE ? 'part_shade' : 'shade');

export interface PlaceSun {
  id: string;
  src: string;
  name: string;
  kind: 'bed' | 'lawn';
  /** Square metres. */
  area: number;
  /** Hours of direct sun a day, January to December, on the average over its points. */
  months: number[];
  /** The same over the growing season, and its sunniest and its darkest point then. */
  season: number;
  least: number;
  most: number;
  /** The season's hours that fall in the middle of the day (of MIDDAY). */
  midday: number;
  /** What trees, bushes and hedges take of the season's hours. */
  plants_take: number;
  class: SunClass;
}
/** A plant or a row of them to have the sun worked out for. */
export interface SunPatch {
  /** The uid of the thing (a planting's id): it does not shade itself. */
  id: string;
  points: P2[];
  /** Metres over the ground: where the light is taken (the middle of its crown), and its top. */
  mid: number;
  top: number;
}
export interface PatchSun { id: string; season: number; midday: number; plants_take: number; class: SunClass }
export interface GardenSun {
  basis: 'modelled';
  year: number;
  season: number[];
  full_sun: number;
  part_shade: number;
  /** Of the hours of full sun, how many must fall in the middle of the day, and how long that is. */
  midday_full_sun: number;
  midday: number;
  /** Degrees over the horizon from which the sun counts. */
  low_sun: number;
  /** Hours a day the sun is that high, by month: the most there could be. */
  sun_up: number[];
  obstructions: string[];
  places: PlaceSun[];
  /** Only when asked for. */
  patches?: PatchSun[];
}
export interface GardenSunPlace { latitude: number; longitude: number; north: number }

/** Something that grows and shades: where it is, a ball round it, and whether it is bare in winter. */
interface Caster { what: 'trees' | 'bushes' | 'hedges'; /** the thing's uid, or its planting's */ id: string; /** its top over its foot */ top: number; at: V3; r: number; bare: boolean; hit: (o: V3, d: V3) => boolean; /** the ends or middle of what a bed can hold */ foot: P2[] }

const EVERGREEN_BUSHES = ['column', 'ball'];

/** About `want` points spread evenly over an outline, in rows along its longest side; `ok` leaves out what is covered. */
export function spread(poly: P2[], want: number, ok: (p: P2) => boolean = () => true): P2[] {
  let a: P2 = poly[0]!, b: P2 = poly[1]!;
  poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]!; if (Math.hypot(q[0] - p[0], q[1] - p[1]) > Math.hypot(b[0] - a[0], b[1] - a[1])) { a = p; b = q; } });
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, c = (b[0] - a[0]) / L, s = (b[1] - a[1]) / L;
  const us = poly.map(([x, y]) => x * c + y * s), vs = poly.map(([x, y]) => y * c - x * s);
  const u0 = Math.min(...us), v0 = Math.min(...vs), U = Math.max(...us) - u0, V = Math.max(...vs) - v0;
  let out: P2[] = [];
  // an outline that fills little of its box needs a finer net
  for (let n = want; n <= want * 64; n *= 2) {
    const nu = Math.max(1, Math.min(n, Math.round(Math.sqrt((n * U) / V)))), nv = Math.max(1, Math.round(n / nu));
    out = [];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u = u0 + ((i + 0.5) * U) / nu, v = v0 + ((j + 0.5) * V) / nv, p: P2 = [u * c - v * s, u * s + v * c];
      if (inPoly(p[0], p[1], poly) && ok(p)) out.push(p);
    }
    if (out.length >= want * 0.6) break;
  }
  return out;
}

/** The stretches of a hedge between its corners, its gates left out. */
export function stretches(points: P2[], closed: boolean, gates: Pick<Gate, 'at' | 'width'>[] = []): [P2, P2][] {
  const out: [P2, P2][] = [];
  let run = 0;
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const at = (s: number): P2 => [a[0] + ((b[0] - a[0]) * s) / L, a[1] + ((b[1] - a[1]) * s) / L];
    let from = 0;
    for (const g of [...gates].sort((x, y) => x.at - y.at)) {
      const g0 = g.at - g.width / 2 - run, g1 = g.at + g.width / 2 - run;
      if (g1 <= from || g0 >= L) continue;
      if (g0 > from + 0.01) out.push([at(from), at(g0)]);
      from = Math.max(from, g1);
    }
    if (from < L - 0.01) out.push([at(from), at(L)]);
    run += L;
  }
  return out;
}

/** A hedge's stretch as a block standing on `z`. */
function block(id: string, a: P2, b: P2, width: number, z: number, height: number): Caster {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]), h = width / 2;
  const wall = { origin: a, length, angle: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, thickness: width } as Wall;
  return { what: 'hedges', id, top: height, bare: false, foot: [a, b], hit: (o, d) => wallHits(o, d, wall, z, z + height),
    ...ball([[Math.min(a[0], b[0]) - h, Math.min(a[1], b[1]) - h, z], [Math.max(a[0], b[0]) + h, Math.max(a[1], b[1]) + h, z + height]]) };
}

/** A placed hedge's middle line, width and height (geom/furniture-shapes.ts draws it so). */
export function placedHedge(it: Item): { a: P2; b: P2; width: number; height: number } | null {
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d), rect = it.rect as number[] | undefined, size = Array.isArray(it.size) ? it.size : [];
  const w = rect ? rect[2]! - rect[0]! : num(size[0], 4), d = rect ? rect[3]! - rect[1]! : num(size[1], 0.6), height = num(size[2] ?? it.h, 1.2);
  const at: P2 | null = rect ? [(rect[0]! + rect[2]!) / 2, (rect[1]! + rect[3]!) / 2] : it.at ? [Number(it.at[0]), Number(it.at[1])] : null;
  if (!at || !(w > 0) || !(d > 0) || !(height > 0)) return null;
  const turn = ((num(it.rot, 0) + (w >= d ? 0 : 90)) * Math.PI) / 180, half = Math.max(w, d) / 2, u: P2 = [Math.cos(turn) * half, Math.sin(turn) * half];
  return { a: [at[0] - u[0], at[1] - u[1]], b: [at[0] + u[0], at[1] + u[1]], width: Math.min(w, d), height };
}

/** The trees, bushes and hedges of the garden as what stands in the sun's way. */
function casters(house: House, ground: (x: number, y: number) => number): Caster[] {
  const out: Caster[] = [];
  for (const raw of [...house.site.outdoor, ...plantingItems(house)]) {
    const it = standing(house, raw);
    if (it.type === 'hedge') {
      const h = placedHedge(it);
      if (h) out.push(block(it.uid, h.a, h.b, h.width, ground((h.a[0] + h.b[0]) / 2, (h.a[1] + h.b[1]) / 2) + Number(it.z ?? 0), h.height));
      continue;
    }
    const crown = it.at && crownOf(it);
    if (!crown) continue;
    const at: P2 = [Number(it.at![0]), Number(it.at![1])], z = ground(at[0], at[1]) + Number(it.z ?? 0), { r, cone } = crown, z0 = z + crown.z0, z1 = z + crown.z1;
    const kind = treeKind(it as { shape?: unknown }), bare = it.type === 'tree' ? kind === 'round' || kind === 'birch' : !EVERGREEN_BUSHES.includes(String((it as { shape?: unknown }).shape));
    out.push({ what: it.type === 'tree' ? 'trees' : 'bushes', id: String((it as { planting?: unknown }).planting ?? it.uid), top: crown.z1, bare, foot: [at], hit: (o, d) => crownHits(o, d, at, r, z0, z1, cone), ...ball([[at[0] - r, at[1] - r, z0], [at[0] + r, at[1] + r, z1]]) });
  }
  for (const f of house.site.features ?? []) {
    if (f.type !== 'hedge' || !f.height) continue;
    const floor = f.level ? house.floors.find((x) => x.id === f.level) : undefined;
    for (const [a, b] of stretches(f.points, f.closed, f.gates)) out.push(block(f.uid, a, b, f.width ?? 0.7, (floor ? floor.z : ground((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) + f.z, f.height));
  }
  return out;
}

const COVERS = new Set(['paving', 'deck', 'terrace', 'water', 'pool', 'bed']);

interface Target { points: V3[]; at: V3; r: number; casters: Caster[] }

const r1 = (v: number) => Math.round(v * 10) / 10 + 0;

/** The year's sun on every bed (and lawn, unless `lawns` is false), and on `patches`. `neighbours`: the footprints of site.context, read by the caller. */
export function gardenSun(house: House, place: GardenSunPlace, o: { neighbours?: readonly ContextBuilding[] | null; year?: number; lawns?: boolean; patches?: readonly SunPatch[] } = {}): GardenSun {
  const year = o.year ?? new Date().getUTCFullYear(), season = seasonMonths(place.latitude), features = house.site.features ?? [];
  const grid = terrainOf(house.site), grade = house.site.grade, ground = (x: number, y: number) => (grid ? gridAt(grid, x, y) : grade);
  const green = casters(house, ground), near = (o.neighbours ?? []).filter((b) => b.p.length > 2);
  const obstructions = ['walls', 'roofs', ...(house.site.within ? ['building'] : []), ...(near.length ? ['neighbours'] : []), ...(grid ? ['terrain'] : []), ...new Set(green.map((c) => c.what))];

  const covers = features.filter((f) => COVERS.has(f.type) && f.points.length > 2);
  const open = (p: P2) => !covers.some((f) => inPoly(p[0], p[1], f.points)) && !house.floors.some((f) => roomAt(f, toOwn(f.frame, p)) !== null);
  const targets: Target[] = [], drawn: SiteFeature[] = [];
  for (const f of features) {
    if ((f.type !== 'bed' && (f.type !== 'lawn' || o.lawns === false)) || f.points.length < 3) continue;
    const floor = f.level ? house.floors.find((x) => x.id === f.level) : undefined;
    const points = spread(f.points, f.type === 'bed' ? 12 : 24, f.type === 'lawn' ? open : undefined).map((p): V3 => [p[0], p[1], (floor ? floor.z : ground(p[0], p[1])) + f.z + (f.height ?? 0) + 0.1]);
    if (!points.length) continue;                       // a lawn wholly under the house and the paving
    const own = (c: Caster) => f.type === 'bed' && c.what !== 'trees' && c.foot.every((p) => inPoly(p[0], p[1], f.points));
    drawn.push(f);
    targets.push({ points, ...ball(points), casters: green.filter((c) => !own(c)) });
  }
  for (const p of o.patches ?? []) {
    const points = p.points.map(([x, y]): V3 => [x, y, ground(x, y) + p.mid]);
    targets.push({ points, ...ball(points), casters: green.filter((c) => c.id !== p.id && (c.what === 'trees' || c.top > p.top * AS_LOW)) });
  }

  const shaded = shadowTest(house);
  const blocks = near.map((b) => ({ b, ...ball(b.p.flatMap(([x, y]): V3[] => [[x, y, grade], [x, y, grade + b.h]])) }));
  const days = Array.from({ length: 12 }, () => 0), up = Array.from({ length: 12 }, () => 0);
  const sums = targets.map((t) => ({ months: Array.from({ length: 12 }, () => 0), points: t.points.map(() => 0), taken: 0, midday: 0 }));
  const slot = SLOT_MIN / 60, jan1 = Date.UTC(year, 0, 1);
  for (let d = 0; d < DAYS; d++) {
    const day = jan1 + Math.min(d * DAY_STEP + Math.floor(DAY_STEP / 2), 364) * 86400000, m = new Date(day).getUTCMonth(), growing = season.includes(m + 1);
    const pass = BARE_PASS * leafSeason(new Date(day + 43200000), place.latitude).winter;
    days[m]!++;
    const suns = Array.from({ length: SLOTS }, (_, s) => sunPosition(new Date(day + (s + 0.5) * SLOT_MIN * 60000), place.latitude, place.longitude));
    // the middle of the day is when the sun stands highest, whatever the clock says there
    const middle = new Set([...suns].sort((a, b) => b.elevation - a.elevation).slice(0, MIDDAY / slot));
    for (const sun of suns) {
      if (sun.elevation < LOW_SUN) continue;
      const noon = middle.has(sun);
      up[m]! += slot;
      const v = sunVector(sun, place.north);
      targets.forEach((t, i) => {
        // only what the place's sun rays can pass near
        const close = (c: { at: V3; r: number }) => {
          const x = c.at[0] - t.at[0], y = c.at[1] - t.at[1], z = c.at[2] - t.at[2], on = x * v[0] + y * v[1] + z * v[2], reach = c.r + t.r;
          return on > -reach && x * x + y * y + z * z - on * on <= reach * reach;
        };
        const plants = t.casters.filter(close), houses = blocks.filter(close), sum = sums[i]!, n = t.points.length;
        t.points.forEach((p, k) => {
          if (houses.some((b) => prismHits(p, v, b.b, grade)) || shaded(p, v) || (grid && terrainHits(p, v, grid))) return;
          let lit = 1;
          for (const c of plants) if (c.hit(p, v)) { lit = c.bare ? lit * pass : 0; if (!lit) break; }
          sum.months[m]! += (lit * slot) / n;
          if (growing && noon) sum.midday += (lit * slot) / n;
          if (growing) { sum.points[k]! += lit * slot; sum.taken += ((1 - lit) * slot) / n; }
        });
      });
    }
  }
  const grown = season.reduce((s, m) => s + days[m - 1]!, 0);
  const seasonOf = (i: number) => {
    const s = sums[i]!, per = s.points.map((h) => h / grown), mean = r1(per.reduce((a, b) => a + b, 0) / per.length), midday = r1(s.midday / grown);
    return { per, season: mean, midday, plants_take: r1(s.taken / grown), class: sunClass(mean, midday) };
  };
  return {
    basis: 'modelled', year, season, full_sun: FULL_SUN, part_shade: PART_SHADE, midday_full_sun: MIDDAY_FULL_SUN, midday: MIDDAY, low_sun: LOW_SUN, sun_up: up.map((h, m) => r1(h / days[m]!)), obstructions,
    places: drawn.map((f, i): PlaceSun => {
      const { per, ...s } = seasonOf(i);
      return { id: f.uid, src: f.src, name: f.name, kind: f.type as 'bed' | 'lawn', area: r1(areaOf([f.points])), months: sums[i]!.months.map((h, m) => r1(h / days[m]!)),
        season: s.season, least: r1(Math.min(...per)), most: r1(Math.max(...per)), midday: s.midday, plants_take: s.plants_take, class: s.class };
    }),
    ...(o.patches ? { patches: o.patches.map((p, k): PatchSun => { const { per: _, ...s } = seasonOf(drawn.length + k); return { id: p.id, ...s }; }) } : {}),
  };
}
