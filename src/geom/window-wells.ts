// Window wells (#890): where the well of a window or door under the ground lies, how deep it gets, what is cut out of the
// ground for it, and its 3D: a retaining edge on three sides, a gravel floor and, when asked for, a grating. Wells that meet
// (two windows close together, or in an inner corner) are one hole with one edge. The well is a box square to the wall;
// its edge is cast level, `rise` over the highest ground beside it, so on a slope it stands higher at the low side.
// A house without wells gets nothing from here.
import type { House, Opening, P2, Wall } from '../core/spec.ts';
import { dirToSite, toSite } from '../core/frame.ts';
import { resolveOpening } from './openings.ts';
import { siteSurface } from './cut-fill.ts';
import { Mesh } from './mesh.ts';
import type { Materials } from './materials.ts';
import type { SceneNode } from './scene.ts';
import { solveTerrain } from './terrain.ts';
import { buildingHoles } from './terrain-mesh.ts';
import { areaMinus, areaOf, type P } from './site-shape.ts';
import { at, floorWells, outsideOf, shaped, wellGroups, wellPieces, type WellGroup as Group, type WellPlan } from './well-plan.ts';

const FLOOR = 0.1;             // m, the gravel on its floor
const FOOT = 0.1;              // m, the edge goes this far under that
const NEEDED = 0.02;           // m, ground no higher than this over the well's floor has nothing to be dug out of
const BAR = 0.008, BARS = 0.05, GRATE = 0.03;   // m, a grating's bars: thick, apart, high

/** A well with its heights (absolute): its floor, the lower edge of the window over it, and the ground beside it. */
export interface PlacedWell extends WellPlan { floor: string; building: string | null; z: number; sill: number; ground: { low: number; high: number } }
export type WellGroup = Group<PlacedWell>;

export const hasWells = (house: Pick<House, 'floors'>): boolean => house.floors.some((f) => f.walls.some((w) => w.outer && w.ops.some((o) => o.window_well && o.kind !== 'open')));

const EVERY = 0.25;
/** The lowest and highest ground along the three free sides of a ring round a well. */
function groundRound(w: Pick<WellPlan, 'o' | 'u' | 'n' | 'half' | 'spec'>, ground: (x: number, y: number) => number): { low: number; high: number } {
  const s = w.half + w.spec.thickness, d = w.spec.depth + w.spec.thickness, line: P[] = [at(w, -s, 0), at(w, -s, d), at(w, s, d), at(w, s, 0)];
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < 3; i++) {
    const [a, b] = [line[i]!, line[i + 1]!], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / EVERY));
    for (let j = 0; j <= k; j++) { const g = ground(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k); low = Math.min(low, g); high = Math.max(high, g); }
  }
  return { low, high };
}

type Ground = (x: number, y: number) => number;
/** Every window well of the house where it stands on the site, also those the ground does not reach (see `inGround`).
 *  `ground`: when it is not the site's own (a detached building looked at alone). */
export function placedWells(house: House, ground: Ground = siteSurface(house.site)): PlacedWell[] {
  if (!hasWells(house)) return [];
  const out: PlacedWell[] = [];
  for (const f of house.floors) {
    const heights = new Map(f.walls.flatMap((w) => w.ops.flatMap((o) => (o.window_well ? [[o.window_well, f.z + resolveOpening(o, f).sill] as const] : []))));
    for (const p of floorWells(f)) {
      const w = f.frame ? shaped({ ...p, o: toSite(f.frame, p.o), u: dirToSite(f.frame, p.u), n: dirToSite(f.frame, p.n) }) : p;
      const sill = heights.get(p.spec)!;
      out.push({ ...w, floor: f.id, building: f.building ?? null, sill, z: sill - p.spec.below, ground: groundRound(w, ground) });
    }
  }
  return out;
}
export const inGround = (w: PlacedWell): boolean => w.ground.high > w.z + NEEDED;

/** The wells that are dug out of the ground, in groups. */
export const dugWells = (house: House, ground?: Ground): WellGroup[] => (hasWells(house) ? wellGroups(placedWells(house, ground).filter(inGround)) : []);
/** A hole's floor (absolute): the lowest any of its windows asks for. */
export const holeFloor = (h: { wells: readonly PlacedWell[] }): number => Math.min(...h.wells.map((w) => w.z));
/** The top and foot (absolute) of the edge round a group. */
export function edgeHeights(g: WellGroup): { top: number; foot: number } {
  const floor = Math.min(...g.holes.map(holeFloor));
  return { top: Math.max(...g.wells.map((w) => w.ground.high + w.spec.rise)), foot: Math.min(floor - FLOOR, ...g.wells.map((w) => w.ground.low)) - FOOT };
}

/** What the wells cut out of the ground, the lawns and the planting, edges included. */
export const wellCuts = (house: House): P[][] => dugWells(house).flatMap((g) => g.outer);
/** The clear spaces with their floors, for what stands open to them (the cut earth and the foundation at the wall). */
export const wellSpaces = (house: House, ground?: Ground): { ring: P[]; z: number }[] => dugWells(house, ground).flatMap((g) => g.holes.flatMap((h) => h.rings.map((ring) => ({ ring, z: holeFloor(h) }))));

/** The bars of a grating over one ring of a hole, as strips: `n` the way they lie, clear of `taken`. */
function bars(w: WellPlan, q: P[], taken: P[][]): P[][] {
  const s = q.map((p) => (p[0] - w.o[0]) * w.u[0] + (p[1] - w.o[1]) * w.u[1]), d = q.map((p) => (p[0] - w.o[0]) * w.n[0] + (p[1] - w.o[1]) * w.n[1]);
  const [s0, s1, d0, d1] = [Math.min(...s), Math.max(...s), Math.min(...d), Math.max(...d)], b = BAR / 2, out: P[][] = [];
  const strip = (a0: number, a1: number, c0: number, c1: number) => { const c = [at(w, a0, c0), at(w, a1, c0), at(w, a1, c1), at(w, a0, c1)]; out.push(w.u[0] * w.n[1] - w.u[1] * w.n[0] > 0 ? c : c.reverse()); };
  const n = Math.max(1, Math.round((s1 - s0) / BARS)), k = Math.max(1, Math.round((d1 - d0) / 0.3));
  for (let i = 1; i < n; i++) { const c = s0 + (s1 - s0) * i / n; strip(c - b, c + b, d0, d1); }
  const across = out.length;
  for (let j = 0; j <= k; j++) { const c = Math.min(d1 - b, Math.max(d0 + b, d0 + (d1 - d0) * j / k)); strip(s0, s1, c - b, c + b); }
  return [...areaMinus(out.slice(across), taken), ...out.slice(0, across).flatMap((c) => areaMinus([c], [...taken, ...out.slice(across)]))];
}

/** The volume of the retaining edges round the house's own wells, m³, and how many there are. */
export function wellQuantities(house: House, ground?: Ground): { count: number; volume: number; concrete: number } | null {
  const groups = dugWells(house, ground).filter((g) => g.wells.some((w) => w.building === null));
  if (!groups.length) return null;
  const solid = buildingHoles(house);
  let volume = 0, concrete = 0;
  for (const g of groups) {
    const { top, foot } = edgeHeights(g), v = areaOf(wellPieces(g, solid).edge) * (top - foot);
    volume += v; if (g.wells[0]!.spec.material === 'concrete') concrete += v;
  }
  return { count: groups.reduce((n, g) => n + g.wells.length, 0), volume, concrete };
}

/** The wells in 3D, one node a group. `building`: only that building's (null: the house's). */
export function buildWells(house: House, mats: Materials, building?: string | null): SceneNode[] {
  const groups = dugWells(house).filter((g) => building === undefined || g.wells.some((w) => w.building === building));
  if (!groups.length) return [];
  const solid = buildingHoles(house);
  return groups.map((g) => {
    const mesh = new Mesh(), { top, foot } = edgeHeights(g), { edge, floors } = wellPieces(g, solid);
    const m = mats.get(g.wells[0]!.spec.material), gravel = mats.get('gravel');
    for (const p of edge) mesh.slab(p, foot, top, m);
    g.holes.forEach((h, i) => { const z = holeFloor(h); for (const p of floors[i]!) mesh.slab(p, z - FLOOR, z, gravel); });
    for (const h of g.holes) {
      const done: P[][] = [];
      if (h.wells.some((w) => w.spec.grating)) h.rings.forEach((q, i) => {
        const w = h.wells[i] ?? h.wells[0]!;                     // the strip between two is after the wells' own
        for (const p of bars(w, q, [...done, ...solid])) mesh.slab(p, top - GRATE, top, mats.get('steel'));
        done.push(q);
      });
    }
    return { name: 'Window well', mesh, loc: [0, 0, 0], extras: { role: 'ground_item', src: g.wells[0]!.spec.src, feature: 'window_well' } };
  });
}

/** A window or door under the ground outside it: how far, and whether it has a well. `at` is on the site. */
export interface BuriedOpening { floor: string; building: string | null; wall: Wall; op: Opening; at: P2; sill: number; ground: number; well: boolean }
/** The windows of outer walls whose sill is under the ground outside (sampled along the opening, 5 cm out), and with
 *  `doors` the doors. `wall`: only that one's. */
export function buriedOpenings(house: House, o: { doors?: boolean; wall?: string; ground?: (x: number, y: number) => number } = {}): BuriedOpening[] {
  const ground = o.ground ?? siteSurface(house.site), out: BuriedOpening[] = [], g = solveTerrain(house.site), highest = g ? Math.max(...g.h) : house.site.grade;
  for (const f of house.floors) {
    if (!o.ground && f.z > highest) continue;
    for (const w of f.walls) if (w.outer && (!o.wall || w.src === o.wall)) for (const op of w.ops) {
      if (op.kind === 'open' || (op.kind === 'door' && !o.doors)) continue;
      const sill = f.z + resolveOpening(op, f).sill;
      const p = outsideOf(f, w, op), spots = [-1, 0, 1].map((k): P2 => toSite(f.frame, [p.o[0] + p.u[0] * p.half * k + p.n[0] * 0.05, p.o[1] + p.u[1] * p.half * k + p.n[1] * 0.05]));
      const high = Math.max(...spots.map((q) => ground(q[0], q[1])));
      if (high > sill + NEEDED) out.push({ floor: f.id, building: f.building ?? null, wall: w, op, at: spots[1]!, sill, ground: high, well: !!op.window_well });
    }
  }
  return out;
}

