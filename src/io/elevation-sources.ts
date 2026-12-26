// Ground heights for a plot from open elevation data (#727, `geo fetch-heights`): Lantmäteriet's Markhöjdmodell (1 m,
// bare ground, through their STAC API) and Copernicus GLO-30 (30 m, a surface model, open on AWS). What is asked and
// how the answers are put on one grid; the asking itself is in src/cli/geo-heights.ts. Pure: nothing leaves the
// computer. docs/map-sources.md says what of this is verified.
import type { P2, Rect } from '../core/spec.ts';
import { converter, systemOf, type System } from './crs.ts';
import type { SurveyGrid } from './terrain-grid.ts';

/** Lantmäteriet's STAC API for heights and the collection of Markhöjdmodell's 1 m grid (read from the API's own
 *  /collections, December 2026). */
export const LM_STAC_URL = 'https://api.lantmateriet.se/stac-hojd/v1';
export const LM_DTM_COLLECTION = 'dtm-cog';
/** Copernicus DEM GLO-30 on AWS Open Data (registry.opendata.aws/copernicus-dem). */
export const COPERNICUS_URL = 'https://copernicus-dem-30m.s3.amazonaws.com';
export const COPERNICUS_ATTRIBUTION = 'Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA';
/** The most metres from the plot's middle that is asked. */
export const MAX_HEIGHTS_RADIUS = 1000;
/** EPSG numbers of the height systems: RH 2000 (Lantmäteriet), EGM2008 (Copernicus). */
export const RH2000 = 5613, EGM2008 = 3855;

/** Copernicus' name for the 1° tile that holds a place: its south-west corner, e.g. Copernicus_DSM_COG_10_N58_00_E015_00_DEM. */
export function copernicusTile(lat: number, lon: number): string {
  const la = Math.floor(lat), lo = Math.floor(lon);
  const ns = `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}`, ew = `${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
  return `Copernicus_DSM_COG_10_${ns}_00_${ew}_00_DEM`;
}
export const copernicusUrl = (tile: string, base = COPERNICUS_URL) => `${base.replace(/\/+$/, '')}/${tile}/${tile}.tif`;
/** The tiles a box in longitude and latitude touches. */
export function copernicusTiles([lon0, lat0, lon1, lat1]: Rect): string[] {
  const out: string[] = [];
  for (let la = Math.floor(lat0); la <= Math.floor(lat1); la++) for (let lo = Math.floor(lon0); lo <= Math.floor(lon1); lo++) out.push(copernicusTile(la + 0.5, lo + 0.5));
  return out;
}

/** The query of GET /search for the items of the 1 m grid that meet a box in longitude and latitude. */
export function stacSearchQuery(lonLat: Rect, collection = LM_DTM_COLLECTION): string {
  return `collections=${encodeURIComponent(collection)}&bbox=${lonLat.map((v) => v.toFixed(7)).join(',')}&limit=100`;
}

export interface StacTile { id: string; href: string; crs?: string }
/** The GeoTIFFs of a STAC ItemCollection: each item's `data` asset (else its first GeoTIFF). EPSG:5845 (SWEREF 99 TM
 *  + RH 2000) is read as its horizontal part, SWEREF 99 TM. */
export function stacTiles(j: unknown): StacTile[] {
  const fc = j as { type?: string; features?: any[] };
  if (!fc || !Array.isArray(fc.features)) throw new Error('Lantmäteriet answered with something that is not a list of STAC items');
  const out: StacTile[] = [];
  for (const f of fc.features) {
    const assets = f?.assets ?? {};
    const a = assets.data ?? Object.values(assets).find((x: any) => /tiff/i.test(x?.type ?? '') || /\.tiff?$/i.test(x?.href ?? ''));
    if (typeof a?.href !== 'string') continue;
    const code = String(f?.properties?.['proj:code'] ?? (f?.properties?.['proj:epsg'] ? `EPSG:${f.properties['proj:epsg']}` : ''));
    const crs = code === 'EPSG:5845' ? 'EPSG:3006' : systemOf(code)?.tm ? code : undefined;
    out.push({ id: typeof f.id === 'string' ? f.id : a.href, href: a.href, ...(crs ? { crs } : {}) });
  }
  return out;
}

/** The box round a set of points. */
export const boxOf = (p: P2[]): Rect => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
/** Points along a box's edges, so that a box in another system holds all of it. */
export function edgeOf([x0, y0, x1, y1]: Rect, n = 8): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < n; i++) { const t = i / n; out.push([x0 + (x1 - x0) * t, y0], [x1, y0 + (y1 - y0) * t], [x1 - (x1 - x0) * t, y1], [x0, y1 - (y1 - y0) * t]); }
  return out;
}
/** A box in system `from` as a box in `to`. */
export const boxIn = (box: Rect, from: System, to: System): Rect => boxOf(edgeOf(box).map(converter(from, to)));

/** The output grid: cells `step` metres apart over the box, their middles on odd half-steps so a 1 m grid falls on
 *  Lantmäteriet's own cells. */
export function gridOver([x0, y0, x1, y1]: Rect, step: number): SurveyGrid {
  const a = Math.floor(x0 / step), b = Math.floor(y0 / step), c = Math.ceil(x1 / step), d = Math.ceil(y1 / step);
  const width = c - a, height = d - b;
  return { width, height, west: (a + 0.5) * step, north: (d - 0.5) * step, dx: step, dy: step, values: new Float64Array(width * height).fill(NaN) };
}

/** A height from a grid at a point in its system: bilinear between the four cells round it, the nearest cell when
 *  some of them have none, NaN off the grid. */
export function sampleAt(g: SurveyGrid, x: number, y: number): number {
  const fx = (x - g.west) / g.dx, fy = (g.north - y) / g.dy;
  if (fx < -0.5 || fy < -0.5 || fx > g.width - 0.5 || fy > g.height - 0.5) return NaN;
  const i = Math.max(0, Math.min(g.width - 1, Math.floor(fx))), j = Math.max(0, Math.min(g.height - 1, Math.floor(fy)));
  const i1 = Math.min(g.width - 1, i + 1), j1 = Math.min(g.height - 1, j + 1), tx = Math.max(0, Math.min(1, fx - i)), ty = Math.max(0, Math.min(1, fy - j));
  const at = (c: number, r: number) => g.values[r * g.width + c]!;
  const v = (1 - ty) * ((1 - tx) * at(i, j) + tx * at(i1, j)) + ty * ((1 - tx) * at(i, j1) + tx * at(i1, j1));
  if (Number.isFinite(v)) return v;
  return at(Math.max(0, Math.min(g.width - 1, Math.round(fx))), Math.max(0, Math.min(g.height - 1, Math.round(fy))));
}

/** Fills `out` (in system `to`) from windows of the source files, each in its own system; the first that has a
 *  height wins. Returns the share of cells that got one. */
export function fillGrid(out: SurveyGrid, to: System, sources: { grid: SurveyGrid; system: System }[]): number {
  const runs = sources.map((s) => ({ grid: s.grid, back: converter(to, s.system) }));
  let filled = 0;
  for (let r = 0; r < out.height; r++) for (let c = 0; c < out.width; c++) {
    const p: P2 = [out.west + c * out.dx, out.north - r * out.dy];
    let v = NaN;
    for (const s of runs) { const q = s.back(p); v = sampleAt(s.grid, q[0], q[1]); if (Number.isFinite(v)) break; }
    out.values[r * out.width + c] = v;
    if (Number.isFinite(v)) filled++;
  }
  return out.width * out.height ? filled / (out.width * out.height) : 0;
}

/** The lowest and highest height of a grid, or null when it has none. */
export function rangeOf(g: SurveyGrid): { lo: number; hi: number } | null {
  let lo = Infinity, hi = -Infinity;
  for (const v of g.values) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return lo <= hi ? { lo, hi } : null;
}
