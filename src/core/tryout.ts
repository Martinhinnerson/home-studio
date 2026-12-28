// Trying houses on the plot (#748). A spot is a building that only designs have (core/designs.ts): today's state of
// it is "nothing here", each design is one house to try there, and nothing is in the house file until one is chosen.
// Pure: texts and normalized houses in; nothing is read or written.
import { stringify } from 'yaml';
import { chooseIn, bring, sourceOf } from './ops/building-import.ts';
import { toSite } from './frame.ts';
import { HOUSE } from './belongs.ts';
import { writeCarried } from './ops/belongs-copy.ts';
import { HouseDocument } from './document.ts';
import { loadHouse } from './index.ts';
import type { House, P2 } from './spec.ts';
import type { SiteLimit } from './limits.ts';
import { floorBox, groundFloorOf, highestGround } from '../geom/settle.ts';
import { distPointSeg, houseFootprints, inRing, polySegDistance } from '../geom/setbacks.ts';

type Obj = Record<string, any>;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The detached buildings of a house file (its floors' `building:`). */
export const buildingsIn = (raw: any): string[] => [...new Set<string>((raw?.floors ?? []).map((f: Obj) => f?.building).filter((b: unknown): b is string => typeof b === 'string' && !!b))];

/** The spots being tried: buildings that designs name and the house does not have. */
export function spotsOf<A extends { building?: string }>(raw: unknown, designs: A[]): { name: string; choices: A[] }[] {
  const have = new Set(buildingsIn(raw)), out = new Map<string, A[]>();
  for (const d of designs) {
    const b = (d as { building?: string }).building;
    if (b && !have.has(b)) out.set(b, [...(out.get(b) ?? []), d]);
  }
  return [...out].map(([name, choices]) => ({ name, choices }));
}

/** `want`, or "want 2", "want 3"..., that no building, floor or spot has. */
export function freeSpotName(raw: any, taken: string[], want: string): string {
  const used = new Set([...taken, ...(raw?.floors ?? []).flatMap((f: Obj) => [f?.building, f?.id, f?.name])].filter(Boolean).map((s) => String(s).toLowerCase()));
  const stem = want.trim() || 'House';
  if (!used.has(stem.toLowerCase())) return stem;
  let n = 2;
  while (used.has(`${stem} ${n}`.toLowerCase())) n++;
  return `${stem} ${n}`;
}

/** One building of a house file (null: its main house) as a house file of its own, at [0, 0] with its ground floor
 *  at level 0: what "My houses" keeps. Home Assistant entities and the plot stay behind. */
export function houseFileOf(text: string, building: string | null, name: string): string {
  const src = sourceOf({ op: 'building.import', text });
  const ch = chooseIn(src, building, 'building', 'text');
  const mid: P2 = [(ch.box[0] + ch.box[2]) / 2, (ch.box[1] + ch.box[3]) / 2];
  // what belongs to it comes, about the same point (#857)
  const was = toSite(ch.base.frame, mid);
  const got = bring({ floors: [] }, src, ch, { name, f: { q: 0, k: [r3(-mid[0]), r3(-mid[1])] }, raised: r3(-ch.base.z), keep: false, prefix: '',
    move: { c: [r3(was[0]), r3(was[1])], deg: -(ch.base.frame?.rot ?? 0), by: [r3(-was[0]), r3(-was[1])] } });
  const floors: Obj[] = got.floors.map((f) => { const { building: _, ...rest } = f; return rest; });
  if (got.roofs.length) floors.push({ id: floors.some((f) => f.id === 'roof') ? 'roof_level' : 'roof', kind: 'roof', roofs: got.roofs });
  const out: Obj = { house: name, floors };
  for (const [kind, id, v] of got.defs) (out[kind] ??= {})[id] = v;
  if (got.things.length) {
    // here the building is the house itself. Its garden level says how high its floors stand over the ground.
    out.site = { grade: r3(highestGround(src.house.site, ch.box, ch.base.frame) - ch.base.z) };
    for (const x of got.things) x.value.building = HOUSE;
  }
  let yaml = stringify(out, { collectionStyle: 'any', lineWidth: 0 });
  if (got.things.length) { const doc = HouseDocument.parse(yaml); writeCarried(doc, got.things); yaml = doc.toString(); }
  loadHouse(yaml, { lenient: true });       // it must open
  return yaml;
}

export interface StandingHouse { building: string; at: P2; rot: number; size: [number, number] }
/** Where each detached building of a house stands: the middle of its ground floor on the site, its angle and size. */
export function standing(house: House): StandingHouse[] {
  return buildingsIn({ floors: house.floors }).filter((b) => house.floors.some((f) => f.building === b && f.walls.length)).map((b) => {
    const base = groundFloorOf(house.floors, b, house.site)!, box = floorBox(base)!;
    const at = toSite(base.frame, [(box[0]! + box[2]!) / 2, (box[1]! + box[3]!) / 2]);
    return { building: b, at: [r3(at[0]), r3(at[1])], rot: base.frame?.rot ?? 0, size: [r3(box[2]! - box[0]!), r3(box[3]! - box[1]!)] };
  });
}

/** The buildings `other` has and `current` does not: what an old whole-house alternative adds (#748). */
export function addedHouses(current: string, other: string): StandingHouse[] {
  const now = loadHouse(current, { lenient: true }).house, then = loadHouse(other, { lenient: true }).house;
  const have = new Set(now.floors.map((f) => f.building).filter(Boolean));
  return standing(then).filter((s) => !have.has(s.building));
}

/** Two footprints that share ground: houses that cannot both stand. */
export function overlaps(a: StandingHouse, b: StandingHouse): boolean {
  const ring = (s: StandingHouse) => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y]) => toSite({ at: s.at, rot: s.rot }, [(x * s.size[0]) / 2, (y * s.size[1]) / 2]) as P2);
  const A = ring(a), B = ring(b);
  if (A.some((p) => inRing(p, B)) || B.some((p) => inRing(p, A)) || inRing(a.at, B) || inRing(b.at, A)) return true;
  return A.some((p, i) => polySegDistance(B, p, A[(i + 1) % 4]!) < 1e-6);
}

/** The edge of the plot: the property line, else the plot's rectangle. */
export function plotEdge(site: House['site']): P2[] {
  if (site.parcel) return site.parcel.outline;
  const [x0, y0, x1, y1] = site.plot;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** How far a building is from the plot's edge; negative when any of it is outside. Null without walls. */
export function edgeDistance(house: House, building: string): number | null {
  const own = houseFootprints(house).find((f) => f.building === building);
  if (!own?.poly) return null;
  const ring = plotEdge(house.site), poly = own.poly;
  const d = Math.min(...ring.map((a, i) => polySegDistance(poly, a, ring[(i + 1) % ring.length]!)));
  const out = poly.filter((p) => !inRing(p, ring));
  if (!out.length) return r3(d);
  return r3(-Math.max(...out.map((p) => Math.min(...ring.map((a, i) => distPointSeg(p, a, ring[(i + 1) % ring.length]!))))));
}

/** The house with each tried house that no limit names counted by every limit: the limits say which buildings they
 *  are about, and a house only being tried cannot be among them yet. Returns the limits that counted one. */
export function countTried(house: House, spots: string[]): { house: House; counted: Map<string, string[]> } {
  const limits: SiteLimit[] = house.site.limits ?? [], counted = new Map<string, string[]>();
  const free = spots.filter((s) => !limits.some((l) => l.buildings.includes(s)));
  if (!free.length || !limits.length) return { house, counted };
  const next = limits.map((l) => { counted.set(l.name, free); return { ...l, buildings: [...l.buildings, ...free] }; });
  return { house: { ...house, site: { ...house.site, limits: next } }, counted };
}

/** The footprints of these buildings together, m². */
export function totalFootprint(house: House, buildings: string[]): number {
  return r3(houseFootprints(house).filter((f) => f.building !== null && buildings.includes(f.building) && f.poly).reduce((s, f) => {
    const p = f.poly!;
    return s + Math.abs(p.reduce((a, q, i) => { const n = p[(i + 1) % p.length]!; return a + q[0] * n[1] - n[0] * q[1]; }, 0)) / 2;
  }, 0));
}
