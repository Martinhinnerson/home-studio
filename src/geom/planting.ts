// The plants of a planting (#254): generated from its area, species, spacing, density and seed, never stored.
// Places lie on a hexagonal grid `spacing` apart, anchored at the area's corner and numbered row by row; each
// place has its own random stream (seed and index), so whether it gets a plant, how far it strays (jitter), its
// species, size and turn do not depend on any other place. A place's index therefore stays the same when
// something else in the garden changes, which is what overrides key on. A place is left empty when the plant
// would stand on the house (or another building), a path, road, driveway, paving, deck, terrace, pond, pool,
// garden wall, hedge or fence, a ramp, outside the plot, or too close to a garden thing placed by hand (which
// never moves). Too many places for the area are thinned by widening the spacing (with a warning).
import { lenRaw } from '../core/display-units.ts';
import type { House, Item, P2 } from '../core/spec.ts';
import { SPECIES, type Planting } from '../core/plantings.ts';
import { footprint, houseHoles, itemFootprint } from './site-features.ts';
import { rampCuts } from './outbuild.ts';
import { wellCuts } from './window-wells.ts';
import { buildings } from '../core/outbuild.ts';
import { ringToSite } from '../core/frame.ts';
import { areaOf, boundsOf, inside, type P } from './site-shape.ts';

/** At most this many plants per planting; a denser one is thinned (warned). */
export const MAX_PLANTS = 400;
/** Features plants keep off; lawns, beds and edging are planted over. */
const KEEP_OFF = new Set(['path', 'road', 'driveway', 'paving', 'deck', 'terrace', 'water', 'pool', 'wall', 'hedge', 'fence', 'rail', 'kerb']);
const HOUSE_MARGIN = 0.2;

export interface PlantInstance { index: number; at: P2; species: string; scale: number; r: number; rot: number; overridden?: boolean }
export interface Obstacles { hard: P[][]; house: P[][]; plants: { at: P; r: number }[]; plot: [number, number, number, number] }

/** What plants keep off in this house. */
export function obstacles(house: House): Obstacles {
  const hard: P[][] = [];
  for (const f of house.site.features ?? []) if (KEEP_OFF.has(f.type)) hard.push(...footprint(f));
  hard.push(...(rampCuts(house) as P[][]), ...wellCuts(house));
  const plants: { at: P; r: number }[] = [];
  for (const it of house.site.outdoor) {
    if ((it.type === 'tree' || it.type === 'bush') && it.at) plants.push({ at: [Number(it.at[0]), Number(it.at[1])], r: Number(it.r ?? SPECIES[it.type === 'tree' ? 'tree' : 'shrub'].r) });
    else { const q = itemFootprint(it); if (q) hard.push(q); else if (it.at) plants.push({ at: [Number(it.at[0]), Number(it.at[1])], r: 0.4 }); }
  }
  // the house's walls and rooms, and the box round its outer walls (a house drawn without rooms) and each building's
  const rect = (q: number[]): P[] => [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]];
  const homes = [...houseHoles(house), rect(house.site.footprint)];
  for (const [, fs] of buildings(house.floors)) {
    const b = boundsOf(fs[0].walls.filter((w) => w.outer).map((w) => rect(w.rect)));
    if (b) homes.push(ringToSite(fs[0].frame, rect(b)) as P[]);
  }
  return { hard, house: homes, plants, plot: house.site.plot as [number, number, number, number] };
}

/** A small, fast seeded generator (mulberry32) for one place. */
function stream(seed: number, index: number): () => number {
  let a = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Is `p` inside `poly` or closer than `d` to it? */
function near(p: P, poly: P[], d: number): boolean {
  if (inside(p, poly)) return true;
  if (d <= 0) return false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (segDist(p, poly[j], poly[i]) < d) return true;
  return false;
}

/** The planting's region: is a point in it, its bounds and its area. */
function region(p: Planting): { has: (pt: P) => boolean; bounds: [number, number, number, number]; area: number } {
  if (p.area) return { has: (pt) => inside(pt, p.area as P[]), bounds: boundsOf([p.area as P[]])!, area: areaOf([p.area as P[]]) };
  const { points, width } = p.stroke!, h = width / 2;
  const [x0, y0, x1, y1] = boundsOf([points as P[]])!;
  let len = 0;
  for (let i = 1; i < points.length; i++) len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  const has = (pt: P) => points.length === 1 ? Math.hypot(pt[0] - points[0][0], pt[1] - points[0][1]) <= h
    : points.some((q, i) => i > 0 && segDist(pt, points[i - 1] as P, q as P) <= h);
  return { has, bounds: [x0 - h, y0 - h, x1 + h, y1 + h], area: len * width + Math.PI * h * h };
}

/** Pick from a weighted mix with u in [0, 1). */
function pick(mix: Planting['mix'], u: number): string {
  const total = mix.reduce((s, m) => s + m.weight, 0);
  let acc = 0;
  for (const m of mix) { acc += m.weight / total; if (u < acc) return m.species; }
  return mix[mix.length - 1].species;
}

/** The plants of one planting with its overrides applied (removed ones left out). `warning` says when it was thinned. */
export function plantInstances(house: House, p: Planting, obs: Obstacles = obstacles(house)): { instances: PlantInstance[]; generated: PlantInstance[]; spacing: number; warning?: string } {
  const reg = region(p);
  let s = p.spacing, warning: string | undefined;
  const expected = (reg.area / (s * s * 0.866)) * p.density;
  if (expected > MAX_PLANTS) {
    s = Math.round(s * Math.sqrt(expected / MAX_PLANTS) * 1000) / 1000;
    warning = `${p.src} (${p.id}): about ${Math.round(expected)} plants is more than ${MAX_PLANTS}; spacing widened to ${lenRaw(s)}`;
  }
  const [bx0, by0, bx1, by1] = reg.bounds, dy = s * Math.sqrt(3) / 2;
  const cols = Math.floor((bx1 - bx0) / s) + 2, rows = Math.floor((by1 - by0) / dy) + 1;
  const [px0, py0, px1, py1] = obs.plot;
  const generated: PlantInstance[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const index = row * cols + col, rnd = stream(p.seed, index);
      if (rnd() >= p.density) continue;
      const ang = rnd() * Math.PI * 2, dist = rnd() * p.jitter * s;
      const at: P = [bx0 + col * s + (row % 2 ? s / 2 : 0) + Math.cos(ang) * dist, by0 + row * dy + Math.sin(ang) * dist];
      const species = pick(p.mix, rnd());
      const [lo, hi] = p.scale_range, scale = lo + (hi - lo) * rnd(), rot = Math.round(rnd() * 360);
      const r = SPECIES[species].r * scale;
      if (!reg.has(at) || at[0] < px0 || at[0] > px1 || at[1] < py0 || at[1] > py1) continue;
      const clear = Math.min(r, 0.5);
      if (obs.house.some((q) => near(at, q, r + HOUSE_MARGIN))) continue;
      if (obs.hard.some((q) => near(at, q, clear))) continue;
      if (obs.plants.some((m) => Math.hypot(at[0] - m.at[0], at[1] - m.at[1]) < m.r + r * 0.5)) continue;   // not under a hand-placed plant
      generated.push({ index, at: [round(at[0]), round(at[1])], species, scale: round(scale), r: round(r), rot });
    }
  }
  const instances: PlantInstance[] = [];
  for (const g of generated) {
    const o = p.overrides[g.index];
    if (!o) { instances.push(g); continue; }
    if (o.removed) continue;
    const species = o.species ?? g.species, scale = o.scale ?? g.scale;
    instances.push({ ...g, at: o.at ?? g.at, species, scale, r: round(SPECIES[species].r * scale), overridden: true });
  }
  return { instances, generated, spacing: s, ...(warning ? { warning } : {}) };
}

const round = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** Every planting's plants as garden things (trees and bushes) for the builder. */
export function plantingItems(house: House, warn?: (m: string) => void): Item[] {
  const list = house.site.plantings ?? [];
  if (!list.length) return [];
  const obs = obstacles(house), out: Item[] = [];
  for (const p of list) {
    const r = plantInstances(house, p, obs);
    if (r.warning) warn?.(r.warning);
    for (const g of r.instances) {
      const sp = SPECIES[g.species];
      out.push({ uid: `${p.id}:${g.index}`, src: `${p.src}#${g.index}`, type: sp.type, name: `${p.name ?? p.id} ${g.index}`, at: g.at, rot: g.rot, r: g.r, shape: sp.shape, seed: g.index, planting: p.id, ...(p.planted ? { planted: p.planted } : {}) });
    }
  }
  return out;
}
