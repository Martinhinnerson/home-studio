// A building's figures and the owner's limits on them (#687, docs/design/building-designs.md). Pure: a normalized
// house in. The footprint and plot edges are geom/setbacks.ts, the ground geom/settle.ts, the roofs geom/roof.ts.
// What cannot be worked out is null with a reason in `unknown`, never a guess.
import type { House, Floor, P2 } from '../core/spec.ts';
import { lenRaw, areaRaw } from '../core/display-units.ts';
import type { SiteLimit } from '../core/limits.ts';
import { roomArea } from '../core/compare-alts.ts';
import { encroachments, houseFootprints, inRing, polySegDistance, signedArea, type Footprint } from './setbacks.ts';
import { groundFloorOf, stackFloors } from './settle.ts';
import { groundAt, solveTerrain } from './terrain.ts';
import { roofHeights } from './roof.ts';
import { roofFloor } from './site.ts';

export type GroundUsed = 'average' | 'grade' | 'written';
export interface BuildingDistance {
  /** null: the main house */
  building: string | null;
  distance: number | null;
  /** only when `distance` is null: it is at least this much */
  atLeast?: number;
}
export interface BuildingFigures {
  building: string | null;
  /** m², the rooms of all its floors */
  floorArea: number;
  /** m², inside the outer faces of the outer walls, all its floors */
  grossArea: number | null;
  /** m², the outline setbacks use: outer walls, with the eaves when `eavesCounted` */
  footprint: number | null;
  /** only when `footprint` is null: it is at most this much */
  footprintAtMost?: number;
  eavesCounted: boolean;
  /** the level heights are measured from, in metres */
  ground: { level: number; used: GroundUsed } | null;
  /** metres above `ground`: the top of the roof at its highest (chimneys and dormers not counted) */
  ridgeHeight: number | null;
  /** metres above `ground`: where the top of the main roof meets the outer face of the wall */
  eavesHeight: number | null;
  distances: BuildingDistance[];
  /** each side of the property line with its setback; null without a line or an exact outline */
  edges: { edge: number; distance: number; setback: number; short: number }[] | null;
  /** why something above is not known */
  unknown: string[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const slanted = (f: Floor) => f.walls.some((w) => w.outer && (w.angle !== undefined || w.arc !== undefined));
/** What a building is called in a message. */
export const buildingLabel = (b: string | null): string => b ?? 'the house';

/** The buildings with floors: null (the main house) first, then the detached ones in file order. */
export function buildingNames(house: House): (string | null)[] {
  const names = [...new Set(house.floors.map((f) => f.building ?? null))];
  return names.sort((a, b) => Number(a !== null) - Number(b !== null));
}

/** The footprint of a building as setbacks have it; `exact` false: walls at an angle are measured round their boxes. */
function footprintsOf(house: House): Map<string | null, Footprint & { poly: P2[]; exact: boolean }> {
  const eaves = !!house.site.parcel?.setbacks.count_eaves;
  return new Map(houseFootprints(house, { eaves }).map((f) => {
    return [f.building, { ...f, poly: f.poly!, exact: !stackFloors(house.floors, f.building).filter((x) => x.z >= groundFloorOf(house.floors, f.building, house.site)!.z - 1e-6).some(slanted) }];
  }));
}

/** The average ground under a polygon given in site coordinates, weighted by area: flat sites give site.grade. */
function averageGround(site: House['site'], poly: P2[]): number {
  const grid = solveTerrain(site);
  if (!grid) return site.grade;
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const nx = Math.min(400, Math.max(1, Math.ceil(w / 0.2))), ny = Math.min(400, Math.max(1, Math.ceil(h / 0.2)));
  let sum = 0, n = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + ((i + 0.5) * w) / nx, y = y0 + ((j + 0.5) * h) / ny;
    if (!inRing([x, y], poly)) continue;
    sum += groundAt(grid, x, y); n++;
  }
  return n ? sum / n : groundAt(grid, x0 + w / 2, y0 + h / 2);
}

function between(a: P2[], b: P2[]): number {
  if (inRing(a[0]!, b)) return 0;
  return r3(Math.min(...b.map((p, i) => polySegDistance(a, p, b[(i + 1) % b.length]!))));
}

/** The written level of the first limit that has one and names the building. */
export const writtenLevel = (house: House, building: string | null): number | undefined =>
  building === null ? undefined : house.site.limits?.find((l) => l.height_from !== undefined && l.buildings.includes(building))?.height_from;

/** A building's figures, or null when the house has no such building. `from`: measure heights from this level
 *  (default: the level a limit writes for the building, else the average ground under its footprint). */
export function buildingFigures(house: House, building: string | null, o: { from?: number | null } = {}): BuildingFigures | null {
  const floors = stackFloors(house.floors, building);
  if (!floors.length) return null;
  const unknown: string[] = [];
  const all = footprintsOf(house), own = all.get(building);
  const eavesCounted = !!house.site.parcel?.setbacks.count_eaves;

  let gross: number | null = 0;
  for (const f of floors) {
    if (!f.walls.some((w) => w.outer)) { if (f.rooms.length) gross = null; continue; }
    if (slanted(f)) gross = null;
    const outline = houseFootprints({ ...house, floors: [f] })[0]?.poly;
    if (gross !== null && outline) gross += Math.abs(signedArea(outline));
  }
  if (gross === null) unknown.push('gross area: a floor has no outer walls, or walls at an angle');

  let footprint: number | null = null, atMost: number | undefined;
  if (!own) unknown.push('footprint: it has no walls');
  else if (own.exact) footprint = r3(Math.abs(signedArea(own.poly)));
  else { atMost = r3(Math.abs(signedArea(own.poly))); unknown.push('footprint: its outer walls stand at an angle to each other'); }

  const from = o.from === undefined ? writtenLevel(house, building) : o.from ?? undefined;
  let ground: BuildingFigures['ground'] = null;
  if (from !== undefined) ground = { level: from, used: 'written' };
  else if (!house.site.terrain) ground = { level: house.site.grade, used: 'grade' };
  else if (own?.exact) ground = { level: r3(averageGround(house.site, own.poly)), used: 'average' };
  else unknown.push('ground: the footprint is not known');

  // heights
  let ridge: number | null = null, eaves: number | null = null;
  const roofs = house.site.roofs.filter((r) => { const f = roofFloor(r, house); return !!f && (f.building ?? null) === building; });
  const heights = roofHeights(house, roofs);
  const top = floors.filter((f) => f.walls.length).at(-1);
  if (!roofs.length) unknown.push('height: it has no roof');
  else if (heights.some((h) => !h)) unknown.push('height: a roof of it has no outline');
  else {
    const hs = heights as NonNullable<(typeof heights)[number]>[];
    const high = Math.max(...hs.map((h) => h.ridge));
    if (top && !hs.some((h) => h.floor === top.id) && high < top.z + top.height - 0.01) unknown.push('height: its top floor has no roof');
    else if (ground) {
      const onTop = hs.filter((h) => h.floor === top?.id), main = (onTop.length ? onTop : hs).reduce((a, h) => (h.area > a.area ? h : a));
      ridge = r3(high - ground.level);
      eaves = r3(main.eaves - ground.level);
    }
  }

  const distances: BuildingDistance[] = buildingNames(house).filter((b) => b !== building).map((b) => {
    const other = all.get(b);
    if (!own || !other) return { building: b, distance: null };
    const d = between(own.poly, other.poly);
    return own.exact && other.exact ? { building: b, distance: d } : { building: b, distance: null, ...(d > 0 ? { atLeast: d } : {}) };
  });

  const parcel = house.site.parcel;
  const edges = parcel && own?.exact ? encroachments(parcel, [own])[0]!.edges.map((e) => ({ edge: e.edge, distance: e.distance, setback: e.setback, short: e.short })) : null;

  return {
    building, floorArea: r3(floors.reduce((s, f) => s + f.rooms.reduce((a, r) => a + roomArea(f, r), 0), 0)),
    grossArea: gross === null ? null : r3(gross), footprint, ...(atMost !== undefined ? { footprintAtMost: atMost } : {}), eavesCounted,
    ground, ridgeHeight: ridge, eavesHeight: eaves, distances, edges, unknown,
  };
}

export type LimitStatus = 'met' | 'not-met' | 'unknown';
export interface LimitFinding {
  rule: 'size' | 'height' | 'distance' | 'missing';
  status: 'not-met' | 'unknown' | 'missing';
  /** the buildings it is about */
  buildings: string[];
  message: string;
}
export interface LimitResult {
  name: string;
  status: LimitStatus;
  /** the limit's buildings that are in the house */
  buildings: string[];
  missing: string[];
  /** the rules the limit has, each met or not */
  rules: { size?: LimitStatus; height?: LimitStatus; distance?: LimitStatus };
  findings: LimitFinding[];
}

const worst = (list: LimitStatus[]): LimitStatus => (list.includes('not-met') ? 'not-met' : list.includes('unknown') ? 'unknown' : 'met');
const and = (s: string[]) => (s.length < 2 ? s.join('') : `${s.slice(0, -1).join(', ')} and ${s.at(-1)}`);
const measuredFrom = (g: NonNullable<BuildingFigures['ground']>) =>
  g.used === 'written' ? `the level written on the limit, ${lenRaw(g.level)}` : g.used === 'grade' ? `the ground at ${lenRaw(g.level)}` : `the average ground at ${lenRaw(g.level)}`;
const why = (f: BuildingFigures, what: string) => f.unknown.find((u) => u.startsWith(what))?.slice(what.length + 2) ?? 'not known';

function checkLimit(house: House, limit: SiteLimit, names: Set<string | null>): LimitResult {
  const here = limit.buildings.filter((b) => names.has(b)), missing = limit.buildings.filter((b) => !names.has(b));
  const figures = here.map((b) => buildingFigures(house, b, { from: limit.height_from ?? null })!);
  const findings: LimitFinding[] = [], rules: LimitResult['rules'] = {};
  const tell = (rule: LimitFinding['rule'], status: LimitFinding['status'], buildings: string[], text: string) => findings.push({ rule, status, buildings, message: `limit ${limit.name}: ${text}` });
  for (const b of missing) tell('missing', 'missing', [b], `there is no building ${b}, so it does not count (not built yet, renamed or deleted)`);

  if (limit.options) {
    const each = limit.options.map((o): LimitStatus => {
      if (figures.length > o.count) return 'not-met';
      return worst(figures.map((f): LimitStatus => {
        const size = f.footprint ?? f.footprintAtMost;
        if (size === undefined || size === null) return 'unknown';
        return size <= o.footprint_each + 1e-6 ? 'met' : f.footprint === null ? 'unknown' : 'not-met';
      }));
    });
    rules.size = each.includes('met') ? 'met' : each.includes('unknown') ? 'unknown' : 'not-met';
    if (rules.size !== 'met') {
      const allowed = limit.options.map((o) => `${o.count === 1 ? '1 building' : `up to ${o.count} buildings`} of at most ${areaRaw(o.footprint_each)}${o.count === 1 ? '' : ' each'}`).join(', or ');
      const have = and(figures.map((f) => `${f.building} covers ${f.footprint !== null ? areaRaw(f.footprint) : 'an unknown area'}`));
      tell('size', rules.size, here, rules.size === 'not-met' ? `${have}, but it allows ${allowed}` : `the sizes cannot be checked (${have}); it allows ${allowed}`);
    }
  }
  if (limit.height_max !== undefined) {
    const max = limit.height_max;
    rules.height = worst(figures.map((f): LimitStatus => {
      const b = f.building!;
      if (f.ridgeHeight === null) { tell('height', 'unknown', [b], `the height of ${b} cannot be checked: ${why(f, f.unknown.some((u) => u.startsWith('height')) ? 'height' : 'ground')}`); return 'unknown'; }
      if (f.ridgeHeight <= max + 5e-4) return 'met';
      tell('height', 'not-met', [b], `${b} is ${lenRaw(f.ridgeHeight)} high, ${lenRaw(r3(f.ridgeHeight - max))} over the limit of ${lenRaw(max)}, measured from ${measuredFrom(f.ground!)}`);
      return 'not-met';
    }));
  }
  if (limit.distance_min !== undefined) {
    const min = limit.distance_min, seen = new Set<string>(), results: LimitStatus[] = [];
    for (const f of figures) for (const d of f.distances) {
      const b = f.building!, pair = JSON.stringify([b, d.building].map(String).sort());
      if (seen.has(pair)) continue;
      seen.add(pair);
      const about = d.building === null ? [b] : [b, d.building];
      if (d.distance !== null && d.distance >= min - 5e-4) results.push('met');
      else if (d.distance !== null) { results.push('not-met'); tell('distance', 'not-met', about, `${b} is ${lenRaw(d.distance)} from ${buildingLabel(d.building)}, ${lenRaw(r3(min - d.distance))} closer than the limit of ${lenRaw(min)}`); }
      else if ((d.atLeast ?? -1) >= min) results.push('met');
      else { results.push('unknown'); tell('distance', 'unknown', about, `the distance from ${b} to ${buildingLabel(d.building)} cannot be checked against the limit of ${lenRaw(min)}: walls at an angle, or no walls`); }
    }
    rules.distance = worst(results);
  }
  return { name: limit.name, status: worst(Object.values(rules)), buildings: here, missing, rules, findings };
}

/** Each of the owner's limits (site.limits) against the house as it is. */
export function checkLimits(house: House): LimitResult[] {
  const names = new Set(buildingNames(house));
  return (house.site.limits ?? []).map((l) => checkLimit(house, l, names));
}
