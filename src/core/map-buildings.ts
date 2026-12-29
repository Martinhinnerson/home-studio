// The building outlines of a map, for placing the house on them (#742): read from GeoJSON (the context file, or what
// Overpass answered), chosen by id or by a point, and fitted. Pure; `geo fit` and "Place on the map…" share it.
import type { P2 } from './spec.ts';
import { latLonToModel, metresPerDegree, type SiteGeo } from './geo.ts';
import { beyond, boxRound, cleanRing, clearlyLarger, fitInside, fitOutline, inOutline, middle, placed, sameShape, sizeOf, type FitOptions, type FitResult, type Placement, type Pose } from './map-fit.ts';
import type { HouseShape } from '../geom/house-outline.ts';

/** A building of the map: its outline as [lat, lon], and where they are known OpenStreetMap's way number and what the
 *  map says of it (height, building:levels). */
export interface MapBuilding { id?: number; ring: [number, number][]; tags?: Record<string, string> }

/** Where the maths is done: metres east and north of a point on the ground. */
export const frameAt = (lat: number, lon: number): SiteGeo => ({ lat, lon, north: 0, anchor: [0, 0] });
export const toFrame = (f: SiteGeo, lat: number, lon: number): P2 => latLonToModel(f, lat, lon);
export const fromFrame = (f: SiteGeo, p: P2): [number, number] => {
  const k = metresPerDegree(f.lat);
  return [f.lat + p[1] / k.lat, f.lon + p[0] / k.lon];
};
export const ringIn = (f: SiteGeo, b: MapBuilding): P2[] => b.ring.map(([lat, lon]) => toFrame(f, lat, lon));

/** What a map may say of how high a building is and of its roof: read here only, into a building's `tags`. */
const TOLD = ['height', 'building:height', 'building:levels', 'roof:shape', 'roof:height'];
/** The outlines of a GeoJSON FeatureCollection's polygons (outer rings). Anything else in it is left out. */
export function buildingsOf(geojson: unknown): MapBuilding[] {
  const features = (geojson as { features?: unknown })?.features;
  if (!Array.isArray(features)) return [];
  return features.flatMap((f): MapBuilding[] => {
    const g = f?.geometry, id = Number(f?.properties?.osm_id);
    const said = Object.entries(f?.properties ?? {}).filter(([k, v]) => TOLD.includes(k) && (typeof v === 'string' || typeof v === 'number')).map(([k, v]) => [k, String(v)]);
    const polys: unknown[] = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' && Array.isArray(g.coordinates) ? g.coordinates : [];
    return polys.flatMap((poly): MapBuilding[] => {
      const outer = Array.isArray(poly) ? poly[0] : null;
      if (!Array.isArray(outer)) return [];
      const ring = cleanRing(outer.filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[1]) <= 90).map((c) => [c[1], c[0]] as P2).map((p) => [p[0] * 1e5, p[1] * 1e5] as P2))
        .map((p) => [p[0] / 1e5, p[1] / 1e5] as [number, number]);
      return ring.length < 3 ? [] : [{ ...(id > 0 && Number.isSafeInteger(id) ? { id } : {}), ring, ...(said.length ? { tags: Object.fromEntries(said) } : {}) }];
    });
  });
}

/** `more` added to `have`: the same way, or an outline with the same middle, is not added twice. */
export function addBuildings(have: MapBuilding[], more: readonly MapBuilding[]): MapBuilding[] {
  const mid = (b: MapBuilding) => middle(b.ring as P2[]);
  const out = [...have], ids = new Set(have.map((b) => b.id)), seen = out.map(mid);
  for (const b of more) {
    const m = mid(b);
    if ((b.id !== undefined && ids.has(b.id)) || seen.some((s) => Math.abs(s[0] - m[0]) < 1e-5 && Math.abs(s[1] - m[1]) < 2e-5)) continue;
    out.push(b); seen.push(m); ids.add(b.id);
  }
  return out;
}

/** The building a point stands on (the smallest, where one lies in another), else the nearest within `reach` metres
 *  of its middle; -1 for none. */
export function buildingAt(rings: readonly P2[][], p: P2, reach = 0): number {
  const area = (r: P2[]) => Math.abs(r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0));
  let best = -1, size = Infinity;
  rings.forEach((r, i) => { if (inOutline(p, r) && area(r) < size) { best = i; size = area(r); } });
  if (best >= 0 || !reach) return best;
  let near = reach;
  rings.forEach((r, i) => { const m = middle(r), d = Math.hypot(m[0] - p[0], m[1] - p[1]); if (d <= near) { near = d; best = i; } });
  return best;
}

/** What of the house fitted the building. */
export interface Matched {
  eaves: boolean;
  /** the terrace and porch roofs taken in, by name */
  roofs: string[];
  /** without the bays and steps */
  simple: boolean;
  /** the rectangle round it, against a building drawn as a plain rectangle */
  box: boolean;
}
export interface Fit extends FitResult {
  same: number;
  matched: Matched;
  /** the building is larger than the house: it was laid inside, and this is what the building has past each side */
  larger: { bearing: number; by: number }[][] | null;
}
/** How much better than the walls another outline must fit to be taken (each adds a freedom, and a chance to be wrong). */
const penalty = (m: Matched) => (m.eaves ? 0.05 : 0) + 0.03 * m.roofs.length + (m.simple ? 0.03 : 0) + (m.box ? 0.15 : 0);

/** Whether the entrance looks towards the nearest street, placed so. Streets are lines in the frame. */
export function facesStreet(main: readonly P2[], door: P2 | undefined, streets: readonly P2[][], anchor: P2): ((p: Pose) => boolean) | undefined {
  if (!door || !streets.length) return undefined;
  // the way out of the door: square to the nearest wall, away from the house
  let out: P2 = [0, 0], near = Infinity;
  main.forEach((a, i) => {
    const b = main[(i + 1) % main.length]!, dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const u = Math.max(0, Math.min(1, ((door[0] - a[0]) * dx + (door[1] - a[1]) * dy) / (l * l)));
    const d = Math.hypot(door[0] - a[0] - u * dx, door[1] - a[1] - u * dy);
    if (d >= near) return;
    near = d;
    out = [dy / l, -dx / l];
    if (inOutline([door[0] + out[0] * (d + 0.3), door[1] + out[1] * (d + 0.3)], main)) out = [-out[0], -out[1]];
  });
  return (pose) => {
    const p = placed(door, pose, anchor), q = placed([door[0] + out[0], door[1] + out[1]], pose, anchor);
    let to: P2 | null = null, best = 80;
    for (const line of streets) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!, b = line[i]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const x = a[0] + u * dx, y = a[1] + u * dy, d = Math.hypot(p[0] - x, p[1] - y);
      if (d < best) { best = d; to = [x, y]; }
    }
    return !!to && ((q[0] - p[0]) * (to[0] - p[0]) + (q[1] - p[1]) * (to[1] - p[1])) / (best || 1) > 0.5;
  };
}

const TRIES = 12;
/** The house fitted on building `target` of `rings` (metres in one frame): each outline of the house is tried (walls,
 *  eaves, terrace and porch roofs, without bays; and where the building is a plain rectangle, the rectangle round each)
 *  and the one that fits best is told. The other rings break ties and are counted when they have the same shape. A
 *  clearly larger building takes the house inside it. */
export function fitBuilding(house: Pick<HouseShape, 'main' | 'variants' | 'others' | 'doors'>, anchor: P2, rings: readonly P2[][], target: number, o: { prefer?: number; streets?: readonly P2[][] } = {}): Fit | null {
  const b = rings[target];
  if (!house.main || !b) return null;
  const around = rings.filter((_, i) => i !== target);
  const options: FitOptions = { anchor, others: house.others, around, prefer: o.prefer,
    faces: facesStreet(house.main, house.doors.length === 1 ? house.doors[0] : undefined, o.streets ?? [], anchor) };
  const candidates = house.variants.map((v) => ({ ring: v.ring, matched: { eaves: v.eaves, roofs: v.roofs, simple: v.simple, box: false } }));
  if (areaOf(b) > 0.93 * areaOf(boxRound(b))) {                 // the map may have drawn a plain rectangle of any shape
    const seen: [number, number][] = [];
    for (const v of house.variants) {
      const ring = boxRound(v.ring), size = sizeOf(ring);
      if (areaOf(v.ring) > 0.98 * areaOf(ring) || seen.some((s) => Math.abs(s[0] - size[0]) < 0.1 && Math.abs(s[1] - size[1]) < 0.1)) continue;
      seen.push(size);
      candidates.push({ ring, matched: { eaves: v.eaves, roofs: v.roofs, simple: v.simple, box: true } });
    }
  }
  // each try costs a tenth of a second or so: the walls, and the outlines nearest the building's size
  const [long, short] = sizeOf(b);
  const off = (r: readonly P2[]) => { const [l, s] = sizeOf(r); return Math.abs(l - long) + Math.abs(s - short) + Math.abs(areaOf(r) - areaOf(b)) / 10; };
  const near = candidates.map((v, i) => ({ v, i, off: off(v.ring) })).sort((x, y) => x.off - y.off || x.i - y.i).slice(0, TRIES).map((x) => x.v);
  if (!near.includes(candidates[0]!)) near.push(candidates[0]!);
  const tried = near.flatMap((v) => {
    const found = fitOutline(v.ring, b, options);
    return found ? [{ ...v, found, score: found.directions[0]!.rms + penalty(v.matched) }] : [];
  }).sort((x, y) => x.score - y.score);
  if (!tried[0]) return null;
  const { found, matched } = tried[0], same = sameShape(b, around);
  // the largest outline of the house the building still has room to spare round
  const big = house.variants.reduce((m, v) => (areaOf(v.ring) > areaOf(m.ring) ? v : m));
  if (found.verdict === 'other' && clearlyLarger(big.ring, b)) {
    const inside = fitInside(big.ring, b, options);
    if (inside) return { ...found, directions: inside.directions, tied: inside.tied, byStreet: inside.byStreet, byOthers: false, house: sizeOf(big.ring), same,
      matched: { eaves: big.eaves, roofs: big.roofs, simple: big.simple, box: false },
      larger: inside.directions.map((d) => beyond(big.ring, b, d, anchor)) };
  }
  return { ...found, matched, same, larger: null };
}
const areaOf = (r: readonly P2[]) => Math.abs(r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]!; return s + (a[0] - r[0]![0]) * (b[1] - r[0]![1]) - (b[0] - r[0]![0]) * (a[1] - r[0]![1]); }, 0)) / 2;

/** The streets of an Overpass answer (not paths or drives), as [lat, lon] lines. */
export function streetsOf(answer: unknown): [number, number][][] {
  const els = (answer as { elements?: { tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[] })?.elements ?? [];
  return els.filter((e) => /^(residential|living_street|unclassified|tertiary|secondary|primary|trunk|road|pedestrian)$/.test(e.tags?.highway ?? '') && Array.isArray(e.geometry))
    .map((e) => e.geometry!.map((p) => [p.lat, p.lon] as [number, number]));
}
/** The buildings of an Overpass answer alone. */
export const onlyBuildings = (answer: unknown): { elements: unknown[] } =>
  ({ elements: ((answer as { elements?: { tags?: Record<string, string> }[] })?.elements ?? []).filter((e) => e.tags?.building !== undefined) });
/** Overpass: the buildings and the streets round a point. */
export const placeQuery = (lat: number, lon: number, radius: number): string => {
  const around = `(around:${Math.round(radius)},${lat},${lon})`;
  return `[out:json][timeout:25];(way["building"]${around};way["highway"]${around};);out tags geom;`;
};

/** site.geo's numbers for a placement in frame `f`. */
export function geoOf(f: SiteGeo, p: Pick<Placement, 'north' | 'at'>, anchor: P2): { lat: number; lon: number; north_deg: number; anchor?: P2 } {
  const [lat, lon] = fromFrame(f, p.at), r7 = (v: number) => Math.round(v * 1e7) / 1e7;
  return { lat: r7(lat), lon: r7(lon), north_deg: Math.round(p.north * 10) / 10 % 360, ...(anchor[0] || anchor[1] ? { anchor } : {}) };
}

/** The pose that puts the middle of the house's outline at `at`, facing `north`. */
export function poseAtMiddle(main: readonly P2[], anchor: P2, north: number, at: P2): { north: number; at: P2 } {
  const [e, n] = placed(middle(main), { north, at: [0, 0] }, anchor);
  return { north, at: [at[0] - e, at[1] - n] };
}

/** Whether the outlines a context file holds reach round [lat, lon]: inside their box, with 20 m to spare. */
export function covers(buildings: readonly MapBuilding[], lat: number, lon: number): boolean {
  if (!buildings.length) return false;
  const lats = buildings.flatMap((b) => b.ring.map((p) => p[0])), lons = buildings.flatMap((b) => b.ring.map((p) => p[1]));
  const k = metresPerDegree(lat), dLat = 20 / k.lat, dLon = 20 / k.lon;
  return lat >= Math.min(...lats) - dLat && lat <= Math.max(...lats) + dLat && lon >= Math.min(...lons) - dLon && lon <= Math.max(...lons) + dLon;
}

/** The Overpass query for one building by its way number. */
export const overpassWayQuery = (id: number): string => `[out:json][timeout:25];way(${Math.round(id)});out tags geom;`;
