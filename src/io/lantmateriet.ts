// Lantmäteriet's buildings and property lines for `geo fetch-context --source lantmateriet` and `geo fetch-boundary`
// (#694). What is asked and how the answers are read; the asking itself is in src/cli/geo-lm.ts. Pure: no file access,
// nothing leaves the computer. docs/map-sources.md says what of this is verified against Lantmäteriet's documentation.
//
// Buildings: Byggnad Direkt v3, a REST API (OpenAPI byggnad-3.0.3.yaml at namespace.lantmateriet.se): POST
// /referens/geometri finds the ids of the buildings round a geometry, POST / fetches up to 250 of them, their outlines
// in SWEREF 99 TM. Property lines: Fastighetsindelning Direkt, an OGC API Features service: /collections, then
// /collections/{id}/items?bbox=… in longitude and latitude (OGC API Features' default, CRS84).
import type { P2 } from '../core/spec.ts';
import { converter, systemOf } from './crs.ts';

/** Geotorget's access points for the two products (read from Geotorget's product cards, December 2026). */
export const LM_BUILDINGS_URL = 'https://api.lantmateriet.se/distribution/produkter/byggnad/v3';
export const LM_PARCELS_URL = 'https://api.lantmateriet.se/ogc-features/v1/fastighetsindelning';
export const LM_ATTRIBUTION = '© Lantmäteriet';
export const LM_LICENCE = 'CC BY 4.0 (creativecommons.org/licenses/by/4.0), with Lantmäteriet\'s terms of use for free geodata products';
/** Byggnad Direkt answers no area larger than 1 000 000 m²: a circle of 564 m. */
export const LM_MAX_RADIUS = 500;
/** ids in one request for buildings */
export const LM_BATCH = 250;

/** The products as Geotorget names them: services that answer at once, and files to download. Each is ordered alone. */
export const LM_BUILDINGS = 'Byggnad Direkt', LM_PARCELS = 'Fastighetsindelning Direkt', LM_HEIGHTS = 'Markhöjdmodell Nedladdning';
export const LM_BUILDING_FILES = 'Byggnad Nedladdning, vektor', LM_PARCEL_FILES = 'Fastighetsindelning Nedladdning, vektor', LM_PHOTOS = 'Ortofoto Nedladdning';
export type LmProduct = typeof LM_BUILDINGS | typeof LM_PARCELS | typeof LM_HEIGHTS | typeof LM_BUILDING_FILES | typeof LM_PARCEL_FILES | typeof LM_PHOTOS;
/** The STAC catalogues of the downloads: maps as vectors, and pictures (read from the APIs' own pages, December 2026). */
export const LM_VECTOR_STAC = 'https://api.lantmateriet.se/stac-vektor/v1', LM_PHOTO_STAC = 'https://api.lantmateriet.se/stac-bild/v1';
/** Whether a collection of the picture catalogue is ordinary aerial photos (one a district and year: orto-a2-2018), not
 *  the ones of the surface model (orto-dsm-cog), which is another product. */
export const isPhotoCollection = (id: unknown): boolean => typeof id === 'string' && /^orto-(?!dsm)/.test(id);

/** What to do without an account: the products are free, but Lantmäteriet grants each one after a review. */
export const lmHowTo = (product: LmProduct, file: string) =>
  `Lantmäteriet needs an account for this. Make a user on Geotorget (geotorget.lantmateriet.se), order the free product ` +
  `"${product}" there (Lantmäteriet reviews the order before it gives access), then enter the Geotorget username and ` +
  `password in the editor under Render > Surroundings > Advanced > Lantmäteriet, or in ${file} as {"username": "…", "password": "…"}.`;

const SWEREF = systemOf('EPSG:3006')!, LATLON = systemOf('EPSG:4326')!;
const toLonLat = converter(SWEREF, LATLON);
const round = (v: number) => Math.round(v * 1e8) / 1e8;

/** The body of POST /referens/geometri: the buildings within `radius` metres of a point in SWEREF 99 TM. */
export function buildingSearch(en: P2, radius: number): unknown {
  return { geometri: { type: 'Point', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3006' } }, coordinates: [round(en[0] * 1e5) / 1e5, round(en[1] * 1e5) / 1e5] },
    buffer: Math.round(radius) };
}

/** Building ids from the answer to /referens/geometri: an array of uuids. */
export function buildingIds(j: unknown): string[] {
  if (!Array.isArray(j)) throw new Error('Lantmäteriet answered with something that is not a list of buildings');
  return [...new Set(j.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
}

/** SWEREF 99 TM easting and northing in GeoJSON order; a pair the other way round (northing first, as EPSG:3006's
 *  own axis order is) is turned. */
const en = (c: unknown): P2 | null => {
  if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  const [a, b] = c as number[];
  return a > 3_000_000 && b < 3_000_000 ? [b, a] : [a, b];
};
const lonLatRing = (ring: unknown, sweref: boolean): P2[] | null => {
  if (!Array.isArray(ring)) return null;
  const out: P2[] = [];
  for (const c of ring) {
    const p = sweref ? en(c) : Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]) ? [c[0], c[1]] as P2 : null;
    if (!p) continue;
    const q = sweref ? toLonLat(p) : p;
    if (Number.isFinite(q[0]) && Number.isFinite(q[1])) out.push([round(q[0]), round(q[1])]);
  }
  return out.length >= 4 ? out : null;
};
/** The polygons (rings: outer first) of a GeoJSON Polygon or MultiPolygon, in longitude and latitude. */
function polygons(geom: any, sweref: boolean): P2[][][] {
  const list = geom?.type === 'Polygon' ? [geom.coordinates] : geom?.type === 'MultiPolygon' && Array.isArray(geom.coordinates) ? geom.coordinates : [];
  const out: P2[][][] = [];
  for (const poly of list) {
    if (!Array.isArray(poly)) continue;
    const rings = poly.map((r: unknown) => lonLatRing(r, sweref));
    if (rings[0]) out.push(rings.filter((r: P2[] | null): r is P2[] => !!r));
  }
  return out;
}
/** Whether a geometry's numbers are metres (SWEREF 99 TM) rather than degrees. */
const inMetres = (geom: any): boolean => {
  let c = geom?.coordinates;
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
  return Array.isArray(c) && (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90);
};

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
/** The building's main purpose in Lantmäteriet's words, e.g. "Bostad: Småhus friliggande". */
function purpose(p: any): string | undefined {
  const list = Array.isArray(p?.byggnadsandamal) ? p.byggnadsandamal : [];
  const a = list.find((x: any) => x?.huvudandamal) ?? list[0];
  return a?.typ ? `${a.typ}${a.andamal ? `: ${a.andamal}` : ''}` : undefined;
}
/** A height (m) or a number of storeys, where the answer has one. Byggnad Direkt v3's schema has neither; they are read
 *  if a later version (or another Lantmäteriet product) gives them. */
function heightProps(p: any): Record<string, number> {
  const out: Record<string, number> = {};
  const h = num(p?.hojd ?? p?.byggnadshojd ?? p?.height ?? p?.byggnadsattribut?.hojd);
  const lv = num(p?.antalVaningar ?? p?.vaningsantal ?? p?.byggnadsattribut?.antalVaningar);
  if (h) out.height = h;
  if (lv) out['building:levels'] = lv;
  return out;
}

export interface LmFeature { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown } }

/** Byggnad Direkt's FeatureCollection (includeData=basinformation,geometri) as the GeoJSON features `geo fetch-context`
 *  writes: Polygon or MultiPolygon outlines (outer rings) in longitude and latitude, with the building's purpose and,
 *  where there is one, its height or storeys. Buildings no longer registered (Avregistrerad) are left out. */
export function buildingsToFeatures(j: unknown): LmFeature[] {
  const fc = j as { type?: string; features?: any[] };
  if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Error('Lantmäteriet answered with something that is not a FeatureCollection of buildings');
  const out: LmFeature[] = [];
  for (const f of fc.features) {
    const p = f?.properties ?? {};
    if (p.objektstatus === 'Avregistrerad') continue;
    const parts: P2[][] = [];
    const geoms = [...(Array.isArray(p.byggnadsdel) ? p.byggnadsdel.map((d: any) => d?.byggnadsyta?.yta) : []), f?.geometry];
    for (const g of geoms) for (const poly of polygons(g, inMetres(g))) parts.push(poly[0]!);
    if (!parts.length) continue;
    const props: Record<string, unknown> = { lm_id: typeof f.id === 'string' ? f.id : undefined, building: purpose(p) ?? 'yes', ...heightProps(p) };
    if (p.byggnadsattribut?.huvudbyggnad === true) props.main = true;
    for (const k of Object.keys(props)) if (props[k] === undefined) delete props[k];
    out.push({ type: 'Feature', properties: props, geometry: parts.length === 1 ? { type: 'Polygon', coordinates: [parts[0]] } : { type: 'MultiPolygon', coordinates: parts.map((r) => [r]) } });
  }
  return out;
}

/** The collection of property areas (registerenhetsområden) among an OGC API Features service's /collections, or why
 *  there is none. `wanted`: the id the person gave. */
export function parcelCollection(j: unknown, wanted?: string): string {
  const list = ((j as { collections?: unknown[] })?.collections ?? []) as { id?: unknown; title?: unknown }[];
  const ids = list.map((c) => (typeof c?.id === 'string' ? c.id : '')).filter(Boolean);
  if (wanted) {
    if (ids.includes(wanted)) return wanted;
    throw new Error(`Lantmäteriet has no collection "${wanted}": it has ${ids.join(', ') || 'none'}`);
  }
  const text = (c: { id?: unknown; title?: unknown }) => `${c.id ?? ''} ${c.title ?? ''}`.toLowerCase();
  const score = (c: { id?: unknown; title?: unknown }) => {
    const s = text(c);
    if (/samf|fiske|punkt|text|linje|grans|gräns|3d|utrymme/.test(s)) return 0;
    return /registerenhetsomr|fastighetsomr|fastighetsyta|registerenhetsyta/.test(s) ? 2 : /registerenhet|fastighet/.test(s) ? 1 : 0;
  };
  const best = list.filter((c) => typeof c?.id === 'string' && score(c) > 0).sort((a, b) => score(b) - score(a));
  if (!best.length) throw new Error(`none of Lantmäteriet's collections looks like property areas: ${ids.join(', ') || 'none'}. Pass --collection with the right one`);
  return best[0]!.id as string;
}

/** The query of /collections/{id}/items for the parcels round a point: a box of `half` metres each way, in CRS84. */
export function parcelItemsQuery(lat: number, lon: number, half = 2): string {
  const dLat = half / 111_320, dLon = half / (111_320 * Math.cos(lat * Math.PI / 180));
  const box = [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((v) => v.toFixed(8)).join(',');
  return `bbox=${box}&limit=50&f=json`;
}

const inside = (p: P2, ring: P2[]): boolean => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
};

export interface ParcelFound { ring: P2[]; holes: number; designation?: string; candidates: number }

/** The property area that holds the point (longitude, latitude) among a FeatureCollection's features (CRS84, or SWEREF
 *  99 TM metres where the service sends those), or null. For a property in several parts, the part that holds it. */
export function parcelAt(j: unknown, at: P2): ParcelFound | null {
  const fc = j as { features?: any[] };
  const feats = Array.isArray(fc?.features) ? fc.features : [];
  for (const f of feats) {
    for (const poly of polygons(f?.geometry, inMetres(f?.geometry))) {
      if (!inside(at, poly[0]!) || poly.slice(1).some((h) => inside(at, h))) continue;
      const p = f.properties ?? {};
      const key = Object.keys(p).find((k) => /beteckning/i.test(k) && typeof p[k] === 'string');
      return { ring: poly[0]!, holes: poly.length - 1, ...(key ? { designation: p[key] } : {}), candidates: feats.length };
    }
  }
  return null;
}
