// Where the house is on the earth (#406): site.geo {lat, lon, north_deg, anchor}. Pure maths, no file or network
// access, so the viewer (vendored into the Home Assistant card) can use it too.
//
// - model metres <-> WGS84 latitude/longitude on a local tangent plane at the anchor (good to centimetres over a few
//   hundred metres, which is all a plot and its neighbourhood need)
// - web map tiles (the "slippy map" z/x/y scheme): which tiles cover an area, their corners, the zoom for a size
// - transverse Mercator (SWEREF 99 TM, ETRS89 UTM zones) <-> WGS84, for `geo from-registration`
// - building footprints from GeoJSON (or Overpass JSON) as model-metre polygons for the neighbourhood context
import type { P2 } from './spec.ts';

/** site.geo, normalized. `north`: the compass bearing (degrees clockwise from true north) of the model's +y axis;
 *  0 when +y is north. `anchor`: the model point [x, y] that stands at lat/lon (default the origin). */
export interface SiteGeo { lat: number; lon: number; north: number; anchor: P2 }

const RAD = Math.PI / 180;
// WGS84 (GRS80 differs from it by 0.1 mm in the minor axis: the same here)
const A = 6378137, F = 1 / 298.257222101, E2 = F * (2 - F);

/** Metres per degree of latitude and of longitude at a latitude (the ellipsoid's radii of curvature). */
export function metresPerDegree(lat: number): { lat: number; lon: number } {
  const s = Math.sin(lat * RAD), w = 1 - E2 * s * s;
  const m = A * (1 - E2) / Math.pow(w, 1.5), n = A / Math.sqrt(w);
  return { lat: m * RAD, lon: n * Math.cos(lat * RAD) * RAD };
}

/** Model metres -> east/north metres from the anchor (the plan turned by `north`). */
export function modelToEN(g: SiteGeo, p: P2): P2 {
  const dx = p[0] - g.anchor[0], dy = p[1] - g.anchor[1], c = Math.cos(g.north * RAD), s = Math.sin(g.north * RAD);
  return [dx * c + dy * s, -dx * s + dy * c];
}
/** East/north metres from the anchor -> model metres. */
export function enToModel(g: SiteGeo, en: P2): P2 {
  const c = Math.cos(g.north * RAD), s = Math.sin(g.north * RAD);
  return [en[0] * c - en[1] * s + g.anchor[0], en[0] * s + en[1] * c + g.anchor[1]];
}
/** Model metres -> [lat, lon]. */
export function modelToLatLon(g: SiteGeo, p: P2): [number, number] {
  const [e, n] = modelToEN(g, p), k = metresPerDegree(g.lat);
  return [g.lat + n / k.lat, g.lon + e / k.lon];
}
/** [lat, lon] -> model metres. */
export function latLonToModel(g: SiteGeo, lat: number, lon: number): P2 {
  const k = metresPerDegree(g.lat);
  let dl = lon - g.lon;
  if (dl > 180) dl -= 360; else if (dl < -180) dl += 360;
  return enToModel(g, [dl * k.lon, (lat - g.lat) * k.lat]);
}

/** What is wrong with a geo placement, or null. */
export function geoProblem(lat: number, lon: number, north = 0): string | null {
  if (!Number.isFinite(lat) || lat < -85 || lat > 85) return `latitude ${lat}: a number from -85 to 85`;
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) return `longitude ${lon}: a number from -180 to 180`;
  if (!Number.isFinite(north)) return `north_deg ${north}: a number of degrees`;
  return null;
}
/** A bearing in [0, 360). */
export const bearing = (d: number) => ((d % 360) + 360) % 360;

// ------------------------------------------------------------------------------------------------ web map tiles

export interface Tile { z: number; x: number; y: number }

/** [lat, lon] -> fractional tile coordinates at zoom z (web Mercator). */
export function latLonToTile(lat: number, lon: number, z: number): { x: number; y: number } {
  const n = 2 ** z, r = lat * RAD;
  return { x: (lon + 180) / 360 * n, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n };
}
/** Fractional tile coordinates -> [lat, lon] (the north-west corner of tile x, y). */
export function tileToLatLon(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z;
  return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / RAD, x / n * 360 - 180];
}
/** Ground metres per pixel of a 256 px tile at a latitude and zoom. */
export function metresPerPixel(lat: number, z: number): number {
  return 2 * Math.PI * A * Math.cos(lat * RAD) / (256 * 2 ** z);
}
/** The highest zoom (sharpest) that covers a square of `radius` metres round lat with at most `maxTiles` tiles. */
export function zoomFor(lat: number, radius: number, maxTiles = 36, maxZoom = 19): number {
  for (let z = maxZoom; z > 1; z--) {
    const span = 2 * radius / (metresPerPixel(lat, z) * 256);
    if ((Math.ceil(span) + 1) ** 2 <= maxTiles) return z;
  }
  return 1;
}

/** The tiles that cover `radius` metres round the anchor at zoom z, each with its corners in model metres
 *  (nw, ne, se, sw). */
export function tilesAround(g: SiteGeo, radius: number, z: number): { tile: Tile; corners: [P2, P2, P2, P2] }[] {
  const k = metresPerDegree(g.lat), dLat = radius / k.lat, dLon = radius / k.lon;
  const a = latLonToTile(g.lat + dLat, g.lon - dLon, z), b = latLonToTile(g.lat - dLat, g.lon + dLon, z);
  const out: { tile: Tile; corners: [P2, P2, P2, P2] }[] = [];
  const at = (x: number, y: number) => { const [la, lo] = tileToLatLon(x, y, z); return latLonToModel(g, la, lo); };
  for (let y = Math.floor(a.y); y <= Math.floor(b.y); y++) for (let x = Math.floor(a.x); x <= Math.floor(b.x); x++)
    out.push({ tile: { z, x, y }, corners: [at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)] });
  return out;
}

/** A tile's URL from a template with {z}, {x}, {y} and optionally {s} (a, b or c, spread over the tiles). */
export function tileUrl(template: string, t: Tile): string {
  return template.replace(/\{z\}/g, String(t.z)).replace(/\{x\}/g, String(t.x)).replace(/\{y\}/g, String(t.y))
    .replace(/\{s\}/g, 'abc'[(t.x + t.y) % 3]);
}

// ------------------------------------------------------------------------------------------------ transverse Mercator

export interface TmParams { lon0: number; k0: number; fe: number; fn: number }
/** Projected systems `geo from-registration` knows (GRS80/ETRS89, the same as WGS84 to well under a metre). */
export const CRS: Record<string, TmParams> = {
  sweref99tm: { lon0: 15, k0: 0.9996, fe: 500000, fn: 0 },
  ...Object.fromEntries([28, 29, 30, 31, 32, 33, 34, 35, 36, 37].map((z) => [`utm${z}n`, { lon0: z * 6 - 183, k0: 0.9996, fe: 500000, fn: 0 }])),
};

const N_ = F / (2 - F), AHAT = A / (1 + N_) * (1 + N_ ** 2 / 4 + N_ ** 4 / 64);

/** [lat, lon] -> [E, N] (Gauss-Krüger, Lantmäteriet's formulas). */
export function latLonToTm(lat: number, lon: number, p: TmParams): P2 {
  const e4 = E2 * E2, e6 = e4 * E2, e8 = e6 * E2, n = N_;
  const Aa = E2, B = (5 * e4 - e6) / 6, C = (104 * e6 - 45 * e8) / 120, D = 1237 * e8 / 1260;
  const phi = lat * RAD, s = Math.sin(phi), c = Math.cos(phi), s2 = s * s;
  const ps = phi - s * c * (Aa + B * s2 + C * s2 * s2 + D * s2 * s2 * s2);
  const dl = (lon - p.lon0) * RAD;
  const xi = Math.atan(Math.tan(ps) / Math.cos(dl)), eta = Math.atanh(Math.cos(ps) * Math.sin(dl));
  const b = [n / 2 - 2 * n ** 2 / 3 + 5 * n ** 3 / 16 + 41 * n ** 4 / 180, 13 * n ** 2 / 48 - 3 * n ** 3 / 5 + 557 * n ** 4 / 1440,
    61 * n ** 3 / 240 - 103 * n ** 4 / 140, 49561 * n ** 4 / 161280];
  let x = xi, y = eta;
  b.forEach((bi, i) => { const k = 2 * (i + 1); x += bi * Math.sin(k * xi) * Math.cosh(k * eta); y += bi * Math.cos(k * xi) * Math.sinh(k * eta); });
  return [p.k0 * AHAT * y + p.fe, p.k0 * AHAT * x + p.fn];
}
/** [E, N] -> [lat, lon]. */
export function tmToLatLon(e: number, nn: number, p: TmParams): [number, number] {
  const e4 = E2 * E2, e6 = e4 * E2, e8 = e6 * E2, n = N_;
  const xi = (nn - p.fn) / (p.k0 * AHAT), eta = (e - p.fe) / (p.k0 * AHAT);
  const d = [n / 2 - 2 * n ** 2 / 3 + 37 * n ** 3 / 96 - n ** 4 / 360, n ** 2 / 48 + n ** 3 / 15 - 437 * n ** 4 / 1440,
    17 * n ** 3 / 480 - 37 * n ** 4 / 840, 4397 * n ** 4 / 161280];
  let x = xi, y = eta;
  d.forEach((di, i) => { const k = 2 * (i + 1); x -= di * Math.sin(k * xi) * Math.cosh(k * eta); y -= di * Math.cos(k * xi) * Math.sinh(k * eta); });
  const ps = Math.asin(Math.sin(x) / Math.cosh(y)), dl = Math.atan(Math.sinh(y) / Math.cos(x));
  const As = E2 + e4 + e6 + e8, Bs = -(7 * e4 + 17 * e6 + 30 * e8) / 6, Cs = (224 * e6 + 889 * e8) / 120, Ds = -4279 * e8 / 1260;
  const s = Math.sin(ps), s2 = s * s;
  const phi = ps + s * Math.cos(ps) * (As + Bs * s2 + Cs * s2 * s2 + Ds * s2 * s2 * s2);
  return [phi / RAD, p.lon0 + dl / RAD];
}

/** site.geo from a survey registration: `toSurvey` maps model metres to projected E/N metres. The anchor's lat/lon
 *  and the true bearing of the model's +y (grid bearing plus the meridian convergence, measured, not approximated). */
export function geoFromProjected(toSurvey: (p: P2) => P2, crs: TmParams, anchor: P2 = [0, 0]): SiteGeo {
  const [e0, n0] = toSurvey(anchor), [e1, n1] = toSurvey([anchor[0], anchor[1] + 10]);
  const [lat, lon] = tmToLatLon(e0, n0, crs), [lat1, lon1] = tmToLatLon(e1, n1, crs);
  const k = metresPerDegree(lat);
  const north = bearing(Math.atan2((lon1 - lon) * k.lon, (lat1 - lat) * k.lat) / RAD);
  return { lat: r7(lat), lon: r7(lon), north: Math.round(north * 1000) / 1000, anchor };
}
const r7 = (v: number) => Math.round(v * 1e7) / 1e7;

// ------------------------------------------------------------------------------------------------ neighbourhood

/** A neighbouring building for the viewer: its outline in model metres and its height (m). */
export interface ContextBuilding { p: P2[]; h: number }

const LEVEL = 2.8, DEFAULT_H = 6;
/** A neighbour's height (m) from its GeoJSON properties (#691): `height`, else `building:levels` (or `levels`) x 2.8 m
 *  plus a metre for the roof, else 6 m; at most 200 m. */
export function contextHeight(props: Record<string, unknown> | null | undefined): number {
  const p = props || {};
  const h = parseFloat(String(p.height ?? ''));
  if (Number.isFinite(h) && h > 0) return Math.min(h, 200);
  const lv = parseFloat(String(p['building:levels'] ?? p.levels ?? ''));
  if (Number.isFinite(lv) && lv > 0) return Math.min(lv * LEVEL + 1, 200);   // a metre for the roof
  return DEFAULT_H;
}
const inRect = (q: P2, r: readonly number[]) => q[0] > r[0] && q[0] < r[2] && q[1] > r[1] && q[1] < r[3];
function centroid(ring: P2[]): P2 {
  let x = 0, y = 0;
  for (const p of ring) { x += p[0]; y += p[1]; }
  return [x / ring.length, y / ring.length];
}

/** Building footprints from a GeoJSON FeatureCollection (Polygon, MultiPolygon: outer rings) as model-metre outlines
 *  within `radius` of the anchor. Footprints whose middle lies on the plot are left out: that is the house itself (and
 *  its sheds), which the model draws; the context is only the neighbours. Rounded to centimetres. */
export function contextBuildings(geojson: unknown, g: SiteGeo, opts: { radius?: number; plot?: readonly number[] } = {}): ContextBuilding[] {
  const fc = geojson as { type?: string; features?: { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }[] };
  if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Error('a GeoJSON FeatureCollection was expected');
  const radius = opts.radius ?? 300, out: ContextBuilding[] = [];
  for (const f of fc.features) {
    const geom = f && f.geometry;
    if (!geom) continue;
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? (geom.coordinates as unknown[]) : [];
    for (const poly of polys as number[][][][]) {
      const outer = Array.isArray(poly) ? poly[0] : null;
      if (!Array.isArray(outer) || outer.length < 4) continue;
      const ring = outer.filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map((c) => latLonToModel(g, c[1], c[0])).map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] as P2);
      const a = ring[0], b = ring[ring.length - 1];
      if (ring.length > 1 && a[0] === b[0] && a[1] === b[1]) ring.pop();
      if (ring.length < 3) continue;
      const c = centroid(ring);
      if (Math.hypot(c[0] - g.anchor[0], c[1] - g.anchor[1]) > radius) continue;
      if (opts.plot && inRect(c, opts.plot)) continue;
      out.push({ p: ring, h: Math.round(contextHeight(f.properties) * 10) / 10 });
    }
  }
  return out;
}

/** The Overpass API query for building outlines within `radius` metres of a point. */
export function overpassQuery(lat: number, lon: number, radius: number): string {
  return `[out:json][timeout:25];(way["building"](around:${Math.round(radius)},${lat},${lon}););out tags geom;`;
}
/** Overpass JSON (`out geom`) -> a GeoJSON FeatureCollection of building Polygons with height and level tags. */
export function overpassToGeoJSON(j: unknown): { type: 'FeatureCollection'; features: unknown[] } {
  const els = ((j as { elements?: unknown[] })?.elements ?? []) as { type?: string; id?: number; geometry?: { lat: number; lon: number }[]; tags?: Record<string, string> }[];
  const features: unknown[] = [];
  for (const e of els) {
    if (e.type !== 'way' || !Array.isArray(e.geometry) || e.geometry.length < 4) continue;
    const ring = e.geometry.map((p) => [Math.round(p.lon * 1e7) / 1e7, Math.round(p.lat * 1e7) / 1e7]);
    const t = e.tags || {}, props: Record<string, unknown> = { osm_id: e.id };
    for (const k of ['building', 'height', 'building:height', 'building:levels', 'roof:shape', 'roof:height']) if (t[k] !== undefined) props[k] = t[k];
    features.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring] } });
  }
  return { type: 'FeatureCollection', features };
}
