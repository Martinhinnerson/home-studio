// Where a boat floats (#852): the water's level at a spot, and a boat put at its waterline there.
import { pinTerrain, solveTerrain } from './terrain.ts';
import { toSite, type SiteFrame } from '../core/frame.ts';
import type { House, Item, SiteFeature } from '../core/spec.ts';
import type { ThingContext } from './furniture.ts';
import { boatDraft, isBoat } from './boats.ts';
import { LAKE, footprint, levels, waterOutline } from './site-features.ts';
import { areaOf, inside, type P } from './site-shape.ts';
import { lowestOnOutline } from './terrain-drape.ts';

/** The surface of a drawn pond, lake or pool, as buildFeature makes it. */
function surface(house: House, f: SiteFeature, ring: P[]): number {
  if (f.type === 'pool') return levels(f, house).base - 0.1;
  const ground = house.site.terrain && !f.level ? solveTerrain(house.site) : null;
  const base = ground ? lowestOnOutline(ground, footprint(f)[0] as P[]) + f.z : levels(f, house).base;
  return base - (areaOf([ring]) >= LAKE ? 0.04 : 0.1);
}

/** The level of the drawn water at (x, y), or null on land. A lake that reaches the plot's edge goes on past it. */
export function waterLevelAt(house: House, x: number, y: number): number | null {
  const p = house.site.plot, e = 0.01;
  const near: P = [Math.max(p[0] + e, Math.min(p[2] - e, x)), Math.max(p[1] + e, Math.min(p[3] - e, y))];
  let level: number | null = null;
  for (const f of house.site.features ?? []) {
    if (f.type !== 'water' && f.type !== 'pool') continue;
    const ring = (f.type === 'water' ? waterOutline(f, p) : footprint(f)[0]) as P[];
    if (ring?.length >= 3 && inside(f.type === 'water' ? near : [x, y], ring)) level = Math.max(level ?? -Infinity, surface(house, f, ring));
  }
  return level;
}

/** A boat and where it is built. In drawn water it lies at its waterline, whatever the ground's height there, and `z`
 *  lifts it from that. `afloat: true` floats it with no water drawn (the water's level is then the ground's), `afloat:
 *  false` stands it on the ground. Anything else, and a boat on land, comes back as it was. */
export function putAfloat(house: House, it: Item, ctx: ThingContext, frame?: SiteFrame): [Item, ThingContext] {
  if (!isBoat(it) || it.afloat === false || !it.at) return [it, ctx];
  const [x, y] = toSite(frame, it.at.map(Number)), done = pinTerrain(house.site);
  try {
    const level = waterLevelAt(house, x, y) ?? (it.afloat === true ? ctx.z + ctx.zBase : null);
    return level === null ? [it, ctx] : [{ ...it, afloat: true }, { ...ctx, zBase: level - boatDraft(it) - ctx.z }];
  } finally { done(); }
}
