// Ground heights in a file (#162, #385): an ESRI ASCII grid, a GeoTIFF, or contours and spot heights in GeoJSON. Read
// here for `terrain import` and for the editor. Pure: no file access, nothing leaves the computer.
import type { P2, Rect } from '../core/spec.ts';
import { geoJsonSystem } from './crs.ts';
import { HeightFileError, readAsciiGrid, type SurveyFeature, type SurveyGrid } from './terrain-grid.ts';
import { parseGeoTiff } from './terrain-tiff.ts';

export type HeightFile = { kind: 'grid'; grid: SurveyGrid; /** the file says it is in metres */ metres?: true; epsg?: number } | { kind: 'lines'; features: SurveyFeature[]; /** the coordinate system the file names */ crs?: string };

/** The largest file that is read. */
export const MAX_FILE = 64 * 1024 * 1024;
/** What the files that can be read are called. */
export const HEIGHT_FILES = ['.asc', '.tif', '.tiff', '.geojson', '.json'] as const;

/** The names a height goes by in contour files, looked for when none is given. */
const HEIGHT_KEYS = ['elev', 'elevation', 'height', 'hojd', 'höjd', 'z', 'ele', 'contour', 'level', 'niva', 'nivå', 'altitude'];

/** Contours and spot heights: Points and LineStrings, each with its height in the property `field`, else in one with a
 *  usual name or as the third coordinate. `strict`: only `field`, and any other shape is refused. */
export const readContours = (text: string, field?: string, strict = false): SurveyFeature[] => contoursOf(parsed(text), field, strict);
function parsed(text: string): any {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw new HeightFileError(/end|unterminated|EOF/i.test((e as Error).message) ? 'truncated' : 'format', `not JSON: ${(e as Error).message}`); }
}
function contoursOf(data: any, field?: string, strict = false): SurveyFeature[] {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new HeightFileError('format', 'expected a GeoJSON FeatureCollection');
  const out: SurveyFeature[] = [];
  data.features.forEach((feature: any, i: number) => {
    const label = `feature ${i + 1}`, bad = (what: string) => new HeightFileError('format', what);
    const num = (x: unknown, name: string): number => { if (typeof x !== 'number' || !Number.isFinite(x)) throw bad(`${name} must be a finite number`); return x; };
    const geometry = feature?.geometry, type = geometry?.type;
    if (feature?.type !== 'Feature' || !(strict ? ['Point', 'LineString'] : ['Point', 'LineString', 'MultiPoint', 'MultiLineString']).includes(type)) {
      if (strict) throw bad(`${label} must be a Point or LineString Feature`);
      return;
    }
    const c = geometry.coordinates;
    if (!Array.isArray(c)) throw bad(`${label} has missing coordinates`);
    const parts: any[][] = type === 'Point' ? [[c]] : type === 'LineString' ? [c] : type === 'MultiPoint' ? c.map((p: unknown) => [p]) : c;
    const props = feature.properties ?? {}, keys = Object.keys(props);
    const key = field ?? (strict ? 'elev' : HEIGHT_KEYS.map((k) => keys.find((x) => x.toLowerCase() === k)).find((k) => k !== undefined && Number.isFinite(heightOf(props[k]))));
    for (const part of parts) {
      if (!Array.isArray(part) || part.length < (type.endsWith('Point') ? 1 : 2)) throw bad(`${label} has missing coordinates`);
      const points = part.map((p: unknown) => {
        if (!Array.isArray(p) || p.length < 2) throw bad(`${label} needs east and north coordinates`);
        return [num(p[0], label), num(p[1], label)] as P2;
      });
      const own = key !== undefined && Object.hasOwn(props, key) ? props[key] : strict || field !== undefined ? undefined : part[0][2];
      out.push({ points, height: num(strict ? own : heightOf(own), `${label} property ${key ?? 'elev'}`) });
    }
  });
  return out;
}
const heightOf = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN);

/** Reads a height file by what it holds, else by its name. Throws a HeightFileError. */
export async function readHeights(name: string, bytes: Uint8Array, field?: string): Promise<HeightFile> {
  if (bytes.length > MAX_FILE) throw new HeightFileError('size', 'the file is larger than 64 MB');
  if (!bytes.length) throw new HeightFileError('empty', 'the file is empty');
  if ((bytes[0] === 73 && bytes[1] === 73) || (bytes[0] === 77 && bytes[1] === 77)) {
    let read: Awaited<ReturnType<typeof parseGeoTiff>>;
    try { read = await parseGeoTiff(bytes); } catch (e) {
      if (e instanceof RangeError) throw new HeightFileError('truncated', 'GeoTIFF: truncated TIFF data');
      throw e;
    }
    const { integer: _, ...grid } = read;
    return { kind: 'grid', metres: true, ...grid };
  }
  const start = new TextDecoder().decode(bytes.subarray(0, 400)).replace(/^\uFEFF/, '').trimStart();
  const json = start.startsWith('{') || /\.(geo)?json$/i.test(name);
  if (!json && !/^(ncols|nrows)\s/i.test(start)) throw new HeightFileError('format', 'expected ESRI ASCII grid (.asc), GeoTIFF (.tif or .tiff), or contour GeoJSON (.geojson or .json)');
  const text = new TextDecoder().decode(bytes);
  if (!json) return { kind: 'grid', grid: readAsciiGrid(text.replace(/^\uFEFF/, '')) };
  const data = parsed(text), features = contoursOf(data, field), crs = geoJsonSystem(data);
  if (!features.length) throw new HeightFileError('empty', 'the file has no contour lines or spot heights');
  return { kind: 'lines', features, ...(crs ? { crs } : {}) };
}

/** What a file holds, without its heights. `extent` is in the file's own coordinates. */
export interface HeightSummary { kind: 'grid' | 'lines'; extent: Rect; count: number; metres?: true; epsg?: number; /** the coordinate system the file is in, by its own words or its format */ crs?: string; /** latitude and longitude */ degrees: boolean }

export function summaryOf(file: HeightFile): HeightSummary {
  if (file.kind === 'grid') {
    const { west, north, dx, dy, width, height } = file.grid;
    const extent: Rect = [west - dx / 2, north - (height - 0.5) * dy, west + (width - 0.5) * dx, north + dy / 2];
    // no survey has samples closer than this; degrees do
    return { kind: 'grid', extent, count: width * height, ...(file.metres ? { metres: true as const } : {}), ...(file.epsg ? { epsg: file.epsg, crs: `EPSG:${file.epsg}` } : {}), degrees: !file.metres && dx < 0.02 && onGlobe(extent) };
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, count = 0;
  for (const f of file.features) for (const [x, y] of f.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); count++; }
  const extent: Rect = [x0, y0, x1, y1];
  // GeoJSON that names no system is in latitude and longitude (RFC 7946), when its numbers can be that
  const degrees = Math.max(x1 - x0, y1 - y0) < 1 && onGlobe(extent), crs = file.crs ?? (degrees ? 'EPSG:4326' : undefined);
  return { kind: 'lines', extent, count, ...(crs ? { crs } : {}), degrees };
}
const onGlobe = ([x0, y0, x1, y1]: Rect) => x0 >= -180 && x1 <= 180 && y0 >= -90 && y1 <= 90;
