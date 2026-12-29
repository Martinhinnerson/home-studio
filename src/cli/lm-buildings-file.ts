// The buildings of Lantmäteriet's download product (#928, "Byggnad Nedladdning, vektor"), for `geo fetch-context` when
// Byggnad Direkt is not ordered: one zipped GeoPackage a municipality. A GeoPackage is an SQLite file, which Bun reads
// itself (bun:sqlite), so no dependency is needed; its shapes are well-known binary with a short header, read here.
// Lantmäteriet's own description of the file could not be read: the names of the file and its columns are those a
// public import script uses (docs/map-sources.md). A file that looks otherwise is refused with what it holds.
import { Database } from 'bun:sqlite';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CRS, contextBuildings, latLonToTm, tmToLatLon, type SiteGeo } from '../core/geo.ts';
import type { P2, Rect } from '../core/spec.ts';
import { unpackOne } from '../io/archive.ts';
import { converter, systemOf, type System } from '../io/crs.ts';
import { LM_BUILDING_FILES, type LmFeature } from '../io/lantmateriet.ts';
import { hostPath, LmRefused, lmAuthorization, lmDownload, lmOwn, MB, Missing, stacSearch, type AskDeps } from './lm-files.ts';

export const BUILDINGS_COLLECTION = 'byggnader';
/** The largest file that is downloaded, and the largest GeoPackage in it. The largest municipality's is some tens of MB. */
export const MOST_ZIP = 200 * 1024 * 1024, MOST_GPKG = 1024 * 1024 * 1024;

const LATLON = systemOf('EPSG:4326')!;
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const round = (v: number) => Math.round(v * 1e8) / 1e8;

/** A GeoPackage shape: its box, when the header has one, and where the well-known binary starts. Null: not one. */
export function gpkgHeader(b: Uint8Array): { empty: boolean; box?: Rect; wkb: number } | null {
  if (b.length < 8 || b[0] !== 0x47 || b[1] !== 0x50) return null;
  const flags = b[3]!, little = !!(flags & 1), kind = (flags >> 1) & 7, doubles = [0, 4, 6, 6, 8][kind];
  if (doubles === undefined || b.length < 8 + doubles * 8) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), at = (i: number) => v.getFloat64(8 + i * 8, little);
  return { empty: !!(flags & 16), ...(doubles ? { box: [at(0), at(2), at(1), at(3)] as Rect } : {}), wkb: 8 + doubles * 8 };
}

/** The polygons (rings, the outer first) of a well-known binary Polygon or MultiPolygon, with or without heights (ISO
 *  and extended numbering). Null for another kind of shape; throws on damaged data. */
export function wkbPolygons(b: Uint8Array, at = 0): P2[][][] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = at;
  const read = (inner: boolean): P2[][][] | null => {
    const little = v.getUint8(i) === 1, raw = v.getUint32(i + 1, little);
    i += 5;
    if (raw & 0x20000000) i += 4;                                     // extended: a system's number
    const iso = raw & 0x0fffffff, kind = iso % 1000, dims = 2 + (iso >= 3000 ? 2 : iso >= 1000 ? 1 : 0) + (raw & 0x80000000 ? 1 : 0) + (raw & 0x40000000 ? 1 : 0);
    if (kind !== 3 && (kind !== 6 || inner)) return null;
    const n = v.getUint32(i, little);
    i += 4;
    if (n > b.length) throw new RangeError('damaged shape');
    if (kind === 6) {
      const out: P2[][][] = [];
      for (let k = 0; k < n; k++) { const p = read(true); if (!p) return null; out.push(...p); }
      return out;
    }
    const rings: P2[][] = [];
    for (let k = 0; k < n; k++) {
      const m = v.getUint32(i, little), ring: P2[] = [];
      i += 4;
      if (m * dims * 8 > b.length - i) throw new RangeError('damaged shape');
      for (let q = 0; q < m; q++, i += dims * 8) ring.push([v.getFloat64(i, little), v.getFloat64(i + 8, little)]);
      rings.push(ring);
    }
    return [rings];
  };
  return read(false);
}

/** How far a point is from a ring's outline; 0 inside it. */
function away([x, y]: P2, ring: P2[]): number {
  let best = Infinity, inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j]!, [bx, by] = ring[i]!, dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside ? 0 : best;
}

interface Layer { table: string; column: string; system: System; names: Map<string, string> }

/** The layer of building outlines among a GeoPackage's, or what the file holds instead. */
function buildingLayer(db: Database): Layer {
  let rows: { table_name: string; column_name: string; geometry_type_name: string; org: string | null; code: number | null }[];
  try {
    rows = db.query(`SELECT c.table_name, g.column_name, g.geometry_type_name, s.organization AS org, s.organization_coordsys_id AS code
      FROM gpkg_contents c JOIN gpkg_geometry_columns g ON g.table_name = c.table_name LEFT JOIN gpkg_spatial_ref_sys s ON s.srs_id = g.srs_id
      WHERE c.data_type = 'features'`).all() as typeof rows;
  } catch { throw new Error('Lantmäteriet\'s file is not a GeoPackage with outlines'); }
  const areas = rows.filter((r) => /polygon|surface|^geometry$/i.test(r.geometry_type_name ?? ''));
  const named = areas.filter((r) => /byggnad/i.test(r.table_name) && !/anl[aä]ggning/i.test(r.table_name));
  const hit = areas.find((r) => /^byggnad$/i.test(r.table_name)) ?? (named.length === 1 ? named[0] : undefined);
  if (!hit) throw new Error(`no layer of building outlines was recognised in Lantmäteriet's file: it has ${rows.map((r) => `${r.table_name} (${r.geometry_type_name})`).join(', ') || 'no layers'}`);
  // SWEREF 99 TM, also together with a height system (EPSG:5845)
  const id = `${(hit.org ?? '').toUpperCase()}:${hit.code}`, system = systemOf(id === 'EPSG:5845' ? 'EPSG:3006' : id);
  if (!system) throw new Error(`the buildings in Lantmäteriet's file are in a coordinate system that is not known here (${id})`);
  const columns = (db.query(`PRAGMA table_info(${quoted(hit.table_name)})`).all() as { name: string }[]).map((c) => c.name);
  return { table: hit.table_name, column: hit.column_name, system, names: new Map(columns.map((c) => [c.toLowerCase(), c])) };
}

export interface FileBuildings { features: LmFeature[]; layer: string; unread: number }

/** The buildings within `radius` metres of the anchor in a GeoPackage, as `buildingsToFeatures` gives Byggnad Direkt's. */
export function gpkgBuildings(file: string, g: SiteGeo, radius: number): FileBuildings {
  const db = new Database(file, { readonly: true });
  try {
    const layer = buildingLayer(db), { system, names } = layer;
    const at = converter(LATLON, system)([g.lon, g.lat]), toLonLat = converter(system, LATLON);
    // a box a little too large: a system's metres are up to a few in ten thousand longer than those on the ground
    const reach = system.tm ? radius * 1.01 : radius / 30000;
    const near = (b: Rect) => b[0] <= at[0] + reach && b[2] >= at[0] - reach && b[1] <= at[1] + reach && b[3] >= at[1] - reach;
    const extra = ['objektidentitet', 'objekttyp', 'andamal1', 'huvudbyggnad', 'objektstatus'].filter((k) => names.has(k));
    const features: LmFeature[] = [], centre = latLonToTm(g.lat, g.lon, CRS.sweref99tm);
    let unread = 0;
    for (const row of db.query(`SELECT ${[layer.column, ...extra.map((k) => names.get(k)!)].map((c, i) => `${quoted(c)} AS c${i}`).join(', ')} FROM ${quoted(layer.table)}`).iterate() as Iterable<Record<string, unknown>>) {
      const shape = row.c0;
      if (!(shape instanceof Uint8Array)) continue;
      const head = gpkgHeader(shape);
      if (!head) { unread++; continue; }
      if (head.empty || (head.box && !near(head.box))) continue;
      let polys: P2[][][] | null;
      try { polys = wkbPolygons(shape, head.wkb); } catch { polys = null; }
      if (!polys) { unread++; continue; }
      const parts: P2[][] = [];
      let close = false;
      for (const [outer] of polys) {
        if (!outer || outer.length < 4) continue;
        const ring = outer.map((p) => toLonLat(p)).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
        if (ring.length < 4) continue;
        close ||= away(centre, ring.map(([lon, lat]) => latLonToTm(lat, lon, CRS.sweref99tm))) <= radius;
        parts.push(ring.map(([lon, lat]) => [round(lon), round(lat)]));
      }
      if (!close) continue;
      const value = (k: string) => { const i = extra.indexOf(k); return i < 0 ? undefined : row[`c${i + 1}`]; };
      const word = (k: string) => { const v = value(k); return typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined; };
      if (word('objektstatus') === 'Avregistrerad') continue;
      const id = word('objektidentitet'), main = value('huvudbyggnad');
      features.push({ type: 'Feature', properties: { ...(id ? { lm_id: id } : {}), building: (word('andamal1') ?? word('objekttyp') ?? 'yes').replace(/\s*;\s*/g, ': ').replace(/: $/, ''), ...(main === 1 || main === true || /^(ja|true)$/i.test(String(main)) ? { main: true } : {}) },
        geometry: parts.length === 1 ? { type: 'Polygon', coordinates: [parts[0]] } : { type: 'MultiPolygon', coordinates: parts.map((r) => [r]) } });
    }
    return { features, layer: layer.table, unread };
  } finally { db.close(); }
}

export interface FetchedFile { features: LmFeature[]; own: number; files: { name: string; bytes: number; updated?: string }[]; warnings: string[] }

/** Finds the municipality's file in the catalogue by the box round the anchor, downloads it, and reads the buildings near
 *  the house out of it. The file is kept only while it is read. `say`: told what is sent before it is. */
export async function lmBuildingsFromFile(g: SiteGeo, radius: number, plot: readonly number[], base: string, deps: AskDeps, say: (s: string) => void): Promise<FetchedFile> {
  const auth = lmAuthorization(LM_BUILDING_FILES);
  const [e, n] = latLonToTm(g.lat, g.lon, CRS.sweref99tm);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => tmToLatLon(e + x! * radius, n + y! * radius, CRS.sweref99tm));
  const box = [Math.min(...corners.map((c) => c[1])), Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0]))].map((v) => Math.round(v * 1e7) / 1e7) as Rect;
  say(`Sends the box ${radius} m round the house's place (longitude ${box[0]} to ${box[2]}, latitude ${box[1]} to ${box[3]}) to ${new URL(base).host}, then downloads the municipality's buildings; nothing else of the house is sent.`);
  const items = await stacSearch(base, box, BUILDINGS_COLLECTION, deps);
  const warnings: string[] = [], files: FetchedFile['files'] = [], found = new Map<string, LmFeature>();
  for (const it of items) {
    const href = it.assets?.data?.href, id = String(it.id ?? '?').slice(0, 40);
    if (typeof href !== 'string') continue;
    const url = new URL(href, base + '/').href;
    if (!lmOwn(url, base)) { warnings.push(`the file of ${id} lies at ${new URL(url).host}, which is not Lantmäteriet's: left out`); continue; }
    let zip: Uint8Array;
    try { zip = await lmDownload(url, auth, LM_BUILDING_FILES, MOST_ZIP, deps); } catch (x) { if (x instanceof LmRefused && x.status === 404) { warnings.push(`the file of ${id} is not there (${hostPath(url)})`); continue; } throw x; }
    const gpkg = await unpackOne(zip, (all) => all.find((f) => /\.gpkg$/i.test(f)), { maxEntries: 1000, maxFileBytes: MOST_GPKG, maxTotalBytes: 2 * MOST_GPKG, maxRatio: 1000 }, MOST_GPKG)
      .catch((x) => { throw new Error(`Lantmäteriet's file could not be unpacked (${hostPath(url)}): ${(x as Error).message}`); });
    if (!gpkg) throw new Error(`Lantmäteriet's file has no GeoPackage in it (${hostPath(url)})`);
    const dir = await mkdtemp(join(tmpdir(), 'home-studio-lm-'));
    try {
      const file = join(dir, 'buildings.gpkg');
      await writeFile(file, gpkg, { mode: 0o600 });
      const r = gpkgBuildings(file, g, radius);
      r.features.forEach((f, i) => found.set(String(f.properties.lm_id ?? `${id} ${i}`) + JSON.stringify(f.geometry), f));   // two files may hold one building
      if (r.unread) warnings.push(`${r.unread} building(s) in the file have a shape that is not read (curves, or damaged): left out, some may be near the house`);
    } finally { await rm(dir, { recursive: true, force: true }); }
    const updated = it.properties?.updated ?? it.properties?.datetime;
    files.push({ name: basenameOf(url), bytes: zip.length, ...(typeof updated === 'string' ? { updated: updated.slice(0, 10) } : {}) });
  }
  if (!files.length) throw new Missing(items.length ? `Lantmäteriet has no buildings file that can be used here${warnings.length ? `: ${warnings.join('; ')}` : ''}` : 'Lantmäteriet has no buildings file for this place (the download covers Sweden only)');
  const features = [...found.values()], kept = features.filter((f) => contextBuildings({ type: 'FeatureCollection', features: [f] }, g, { radius: Infinity, plot }).length > 0);
  return { features: kept, own: features.length - kept.length, files, warnings };
}
const basenameOf = (url: string) => new URL(url).pathname.split('/').at(-1)!;
export const sizeWords = (f: FetchedFile) => f.files.map((x) => `${x.name} (${MB(x.bytes)}${x.updated ? `, ${x.updated}` : ''})`).join(', ');
