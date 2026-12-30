// Everything planted in a house (#1014): one row per tree, bush, hedge, flowerbed, planter and planting, and one per
// plant listed in a drawn bed, with the plant it is (null: not said yet) and the bed it stands in. Pure and read only;
// what the garden's year is worked out from.
import type { House, Item, P2, SiteFeature } from './spec.ts';
import { isPlantType, PLANT_TYPES, type BedPlant } from './plant-identity.ts';
import { obstacles, plantInstances } from '../geom/planting.ts';
import { areaOf, inside } from '../geom/site-shape.ts';
import { middleOf } from '../geom/turn-outline.ts';

export type PlantedKind = (typeof PLANT_TYPES)[number] | 'planting' | 'bed';

export interface PlantedThing {
  /** The thing's uid; for a plant listed in a bed, the bed's. */
  uid: string;
  /** Its place in the file: "site.outdoor[3]", "site.features[2].plants[0]". */
  src: string;
  /** `bed`: a plant listed under a drawn bed's `plants`. */
  kind: PlantedKind;
  name: string;
  /** The uid of the drawn bed it stands in or is listed in; null: in none. */
  bed: string | null;
  plant: string | null;
  cultivar: string | null;
  /** As written: a year, YYYY-MM or YYYY-MM-DD. */
  planted: string | null;
  /** How many: 1 for a tree or bush, what a planting grows, what a bed's list says; null: not known. */
  count: number | null;
  /** Its middle on the plot. */
  at: P2;
}

const text = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v));
const identity = (o: Record<string, unknown>) => ({ plant: text(o.plant), cultivar: text(o.cultivar), planted: text(o.planted) });

/** The drawn bed a point lies in, the smallest where they overlap. */
function bedAt(beds: { f: SiteFeature; area: number }[], p: P2): string | null {
  let best: { f: SiteFeature; area: number } | null = null;
  for (const b of beds) if (inside(p, b.f.points) && (!best || b.area < best.area)) best = b;
  return best?.f.uid ?? null;
}

const middle = (it: Item): P2 | null => (Array.isArray(it.at) ? [Number(it.at[0]), Number(it.at[1])]
  : Array.isArray(it.rect) ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : null);

/** Everything planted, in the file's order: placed things, drawn hedges and beds' lists, then plantings. */
export function plantedThings(house: House): PlantedThing[] {
  const { outdoor, features = [], plantings = [] } = house.site, out: PlantedThing[] = [];
  const beds = features.filter((f) => f.type === 'bed').map((f) => ({ f, area: areaOf([f.points]) }));
  for (const it of outdoor) {
    const at = isPlantType(it.type) ? middle(it) : null;
    if (at) out.push({ uid: it.uid, src: it.src, kind: it.type as PlantedKind, name: text(it.name) ?? it.uid, bed: bedAt(beds, at), ...identity(it), count: it.type === 'tree' || it.type === 'bush' ? 1 : null, at });
  }
  for (const f of features) {
    if (f.type !== 'hedge' && f.type !== 'bed') continue;
    const at = middleOf(f.points, f.shape === 'area', f.closed);
    if (f.type === 'hedge') out.push({ uid: f.uid, src: f.src, kind: 'hedge', name: f.name, bed: bedAt(beds, at), ...identity(f), count: null, at });
    else (f.plants ?? []).forEach((p: BedPlant, i) => out.push({ uid: f.uid, src: `${f.src}.plants[${i}]`, kind: 'bed', name: f.name, bed: f.uid, ...identity({ ...p }), count: p.count ?? null, at }));
  }
  const obs = plantings.length ? obstacles(house) : undefined;
  for (const p of plantings) {
    const pts = p.area ?? p.stroke!.points, at: P2 = pts.length === 1 ? pts[0]! : middleOf(pts, !!p.area);
    out.push({ uid: p.id, src: p.src, kind: 'planting', name: p.name ?? p.id, bed: bedAt(beds, at), ...identity({ ...p }), count: plantInstances(house, p, obs).instances.length, at });
  }
  return out.map((x) => ({ ...x, at: [Math.round(x.at[0] * 1000) / 1000 + 0, Math.round(x.at[1] * 1000) / 1000 + 0] }));
}
