// `geo <house> fetch-heights` (#727): the ground's heights round the plot from Lantmäteriet's Markhöjdmodell (1 m, bare
// ground; the owner's Geotorget account, <config>/lantmateriet.json) or Copernicus GLO-30 (30 m, a surface model, open).
// Only the box round the plot is sent. The file's tiles are read with byte ranges, cut to the box and put on one grid
// in the house's survey system (else SWEREF 99 TM), written as a GeoTIFF beside the house, and brought into
// site.terrain through `terrain import`'s checked op (importHeights). The username and password go only into the
// Authorization header of requests to Lantmäteriet; they are never printed, nor are the services' own error texts.
import { writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { lmFile, loadLm } from '../app/map-lm-api.ts';
import { HouseDocument } from '../core/document.ts';
import { modelToLatLon } from '../core/geo.ts';
import { normalize } from '../core/normalize.ts';
import type { P2, Rect } from '../core/spec.ts';
import { cogHeader, readWindow, type Range } from '../io/cog-window.ts';
import { boxIn, boxOf, copernicusTiles, copernicusUrl, COPERNICUS_ATTRIBUTION, COPERNICUS_URL, EGM2008, fillGrid, gridOver, LM_STAC_URL, MAX_HEIGHTS_RADIUS, rangeOf, RH2000, stacSearchQuery, stacTiles } from '../io/elevation-sources.ts';
import { converter, inUse, systemOf, type System } from '../io/crs.ts';
import { readHeights } from '../io/heights-file.ts';
import { LM_ATTRIBUTION, LM_LICENCE, lmHowTo } from '../io/lantmateriet.ts';
import { applyTransform, fromSpec, invertTransform, type Registration } from '../io/registration.ts';
import { geoPlacement } from '../io/terrain-load.ts';
import { heightsPathProblem } from '../io/batch-files.ts';
import type { SurveyGrid } from '../io/terrain-grid.ts';
import { writeGeoTiff } from '../io/tiff-write.ts';
import { commitHouse } from './commit.ts';
import { importHeights } from './terrain-import.ts';

export interface HeightsDeps { fetch?: typeof fetch; timeoutMs?: number }
export interface HeightsOptions { source?: string; radius?: number; out?: string; endpoint?: string; write?: boolean; replace?: boolean; datum?: number; zero?: number; exclude?: [number, number][][]; keepClear?: string[] }

const LATLON = systemOf('EPSG:4326')!, SWEREF = systemOf('EPSG:3006')!;
/** The most of one file that is downloaded when its server will not send parts of it. */
const MOST_WHOLE = 160 * 1024 * 1024;
const MB = (n: number) => `${Math.round(n / 1e5) / 10} MB`;

class Missing extends Error {}

/** Reads parts of a file at `url`. A server that sends the whole file instead is let do it once, with a warning. */
function ranged(url: string, headers: Record<string, string>, deps: HeightsDeps, who: string, warn: (s: string) => void, keepSecrets: boolean): Range {
  let whole: Uint8Array | null = null;
  const where = (() => { const u = new URL(url); return u.host + u.pathname; })();
  return async (start, end) => {
    if (whole) return whole.subarray(start, Math.min(end, whole.length));
    let r: Response;
    try {
      r = await (deps.fetch ?? fetch)(url, { headers: { ...headers, 'user-agent': 'home-studio', range: `bytes=${start}-${end - 1}` }, redirect: keepSecrets ? 'error' : 'follow',
        signal: AbortSignal.timeout(deps.timeoutMs ?? 60000) });
    } catch { throw new Error(`${who} did not answer (${where})`); }
    if (r.status === 404 || (r.status === 403 && !keepSecrets)) throw new Missing(where);
    if (r.status === 416) return new Uint8Array(0);
    if (!r.ok) {
      const why = !keepSecrets ? '' : r.status === 401 ? ': check the username and password' : r.status === 403 ? ': the account has no access to Markhöjdmodell yet (order it on Geotorget)' : '';
      throw new Error(`${who} answered ${r.status} (${where})${why}`);
    }
    const size = Number(r.headers.get('content-length') ?? NaN);
    if (r.status === 200 && size > MOST_WHOLE) { await r.body?.cancel(); throw new Error(`${who} will not send part of the file, and all of it is ${MB(size)} (${where})`); }
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (r.status === 206) return bytes;
    if (bytes.length > MOST_WHOLE) throw new Error(`${who} will not send part of the file, and all of it is too large (${where})`);
    warn(`${who} does not send parts of files: all of ${where} was downloaded (${MB(bytes.length)})`);
    whole = bytes;
    return whole.subarray(start, Math.min(end, whole.length));
  };
}

/** The system the heights are written in: the survey points' when they name a projected one, else SWEREF 99 TM in
 *  Sweden, else the UTM zone (WGS 84). */
function systemFor(reg: Registration | null, at: [lat: number, lon: number]): System {
  const own = systemOf(reg?.crs);
  if (own?.tm) return own;
  if (inUse(SWEREF, converter(LATLON, SWEREF)([at[1], at[0]]))) return SWEREF;
  const zone = Math.min(60, Math.max(1, Math.floor((at[1] + 180) / 6) + 1));
  return systemOf(`EPSG:${at[0] >= 0 ? 32600 + zone : 32700 + zone}`)!;
}

export async function fetchHeights(housePath: string, o: HeightsOptions, deps: HeightsDeps = {}): Promise<Record<string, unknown>> {
  const source = (o.source ?? 'lantmateriet').toLowerCase();
  if (source !== 'lantmateriet' && source !== 'copernicus') throw new Error(`--source: lantmateriet or copernicus, not "${o.source}"`);
  const lm = source === 'lantmateriet';
  const radius = o.radius ?? 100;
  if (!(radius > 0 && radius <= MAX_HEIGHTS_RADIUS)) throw new Error(`--radius: 1 to ${MAX_HEIGHTS_RADIUS} metres`);
  const text = await Bun.file(housePath).text();
  const house = normalize(HouseDocument.parse(text).raw()), { site } = house, g = site.geo;
  const own = site.registration ? fromSpec(site.registration) : null, ownSystem = systemOf(own?.crs)?.tm ? own : null;
  if (!g && !ownSystem) throw new Error('place the house first: geo set --lat N --lon E --write, or register --crs EPSG:3006 --write with survey points');
  const warnings: string[] = [];
  if (own && !ownSystem) warnings.push('the survey points do not say their system: the heights are placed by site.geo instead (register --crs EPSG:3006 --write)');
  // the model's plot and the box round it, from its middle
  const [px0, py0, px1, py1] = site.plot, cx = (px0 + px1) / 2, cy = (py0 + py1) / 2;
  const modelBox: Rect = [Math.min(cx - radius, px0 - 5), Math.min(cy - radius, py0 - 5), Math.max(cx + radius, px1 + 5), Math.max(cy + radius, py1 + 5)];
  const anchor: [number, number] = g ? [g.lat, g.lon] : (() => { const s = systemOf(own!.crs)!, q = converter(s, LATLON)(applyTransform(invertTransform(own!.transform), [cx, cy])); return [q[1], q[0]]; })();
  const target = systemFor(ownSystem, anchor);
  // where model points stand in the target system: through the survey points, else through site.geo
  const toTarget = (p: P2): P2 => {
    if (ownSystem) { const q = applyTransform(invertTransform(ownSystem.transform), p); return converter(systemOf(ownSystem.crs)!, target)(q); }
    const [lat, lon] = modelToLatLon(g!, p);
    return converter(LATLON, target)([lon, lat]);
  };
  const reg: Registration = ownSystem ?? geoPlacement(g!, site.plot, target);
  const box = boxOf([[modelBox[0], modelBox[1]], [modelBox[2], modelBox[1]], [modelBox[2], modelBox[3]], [modelBox[0], modelBox[3]]].map((p) => toTarget(p as P2)));
  const lonLat = boxIn(box, target, LATLON).map((v) => Math.round(v * 1e7) / 1e7) as Rect;
  if (lm && !inUse(SWEREF, converter(LATLON, SWEREF)([(lonLat[0] + lonLat[2]) / 2, (lonLat[1] + lonLat[3]) / 2]))) throw new Error('Lantmäteriet\'s heights cover Sweden only: use --source copernicus');

  const base = (o.endpoint ?? (lm ? LM_STAC_URL : COPERNICUS_URL)).replace(/\/+$/, '');
  const host = new URL(base).host;
  // the account is looked for before anything is sent
  let auth: Record<string, string> = {};
  if (lm) {
    const c = loadLm();
    if (!c || !c.username) throw new Error(lmHowTo('Markhöjdmodell Nedladdning', lmFile()));
    auth = { authorization: 'Basic ' + Buffer.from(`${c.username}:${c.password}`).toString('base64') };
  }
  const sent = { to: host, box: lonLat, what: 'the box round the plot, in longitude and latitude: nothing else of the house' };
  console.error(`Sends the box round the plot (longitude ${lonLat[0]} to ${lonLat[2]}, latitude ${lonLat[1]} to ${lonLat[3]}) to ${host}; nothing else of the house is sent.`);

  const windows: { grid: SurveyGrid; system: System }[] = [], tiles: string[] = [];
  const read = async (url: string, headers: Record<string, string>, fallback: string, keepSecrets: boolean) => {
    const range = ranged(url, headers, deps, lm ? 'Lantmäteriet' : 'Copernicus', (s) => warnings.push(s), keepSecrets);
    const h = await cogHeader(range);
    const system = systemOf(h.crs === 'EPSG:5845' ? 'EPSG:3006' : h.crs ?? fallback) ?? systemOf(fallback)!;
    const grid = await readWindow(range, h, boxIn(box, target, system));
    if (grid) windows.push({ grid, system });
    return !!grid;
  };
  if (lm) {
    const where = new URL(base).host + new URL(base).pathname;
    let r: Response;
    try {
      r = await (deps.fetch ?? fetch)(`${base}/search?${stacSearchQuery(lonLat)}`, { headers: { ...auth, accept: 'application/geo+json, application/json', 'user-agent': 'home-studio' }, redirect: 'error',
        signal: AbortSignal.timeout(deps.timeoutMs ?? 30000) });
    } catch { throw new Error(`Lantmäteriet did not answer (${where})`); }
    if (!r.ok) throw new Error(`Lantmäteriet answered ${r.status} (${where}/search)${r.status === 401 ? ': check the username and password' : r.status === 403 ? ': the account has no access to Markhöjdmodell yet (order it on Geotorget)' : ''}`);
    let items: unknown;
    try { items = JSON.parse(await r.text()); } catch { throw new Error(`Lantmäteriet answered with something that is not JSON (${where}/search)`); }
    const found = stacTiles(items);
    if (!found.length) throw new Error('Lantmäteriet has no Markhöjdmodell tiles round the plot');
    const origin = new URL(base).origin;
    for (const t of found) {
      const u = new URL(t.href, base + '/');
      // the account goes only to Lantmäteriet: the API's own address, or theirs over https
      const theirs = u.origin === origin || (u.protocol === 'https:' && /(^|\.)lantmateriet\.se$/.test(u.hostname));
      if (!theirs) { warnings.push(`tile ${t.id} lies at ${u.host}, which is not Lantmäteriet's: left out`); continue; }
      try { if (await read(u.href, auth, t.crs ?? 'EPSG:3006', true)) tiles.push(t.id); } catch (e) { if (e instanceof Missing) warnings.push(`tile ${t.id} is not there (${e.message})`); else throw e; }
    }
  } else {
    for (const t of copernicusTiles(lonLat)) {
      try { if (await read(copernicusUrl(t, base), {}, 'EPSG:4326', false)) tiles.push(t); } catch (e) { if (e instanceof Missing) warnings.push(`Copernicus has no tile ${t} (the sea, or not released)`); else throw e; }
    }
  }
  if (!windows.length) throw new Error(`${lm ? 'Lantmäteriet' : 'Copernicus'} has no heights round the plot`);

  const step = lm ? 1 : 10, out = gridOver(box, step), covered = fillGrid(out, target, windows), span = rangeOf(out);
  if (!span) throw new Error(`${lm ? 'Lantmäteriet' : 'Copernicus'} has no heights round the plot (only empty cells)`);
  if (covered < 0.98) warnings.push(`only ${Math.round(covered * 100)} % of the box has heights`);
  const bytes = writeGeoTiff(out, Number(target.id.slice(5)), lm ? RH2000 : EGM2008);
  const dir = dirname(resolve(housePath));
  const file = resolve(o.out ?? join(dir, basename(housePath).replace(/\.ya?ml$/i, '') + '.heights.tif'));
  await writeFile(file, bytes);

  // into site.terrain, by the same op as `terrain import`
  const heights = await readHeights(file, bytes);
  const { doc, result } = importHeights(text, heights, { reg, garden: o.datum, zero: o.zero, replace: o.replace, write: o.write, guessLevel: true, exclude: o.exclude, keepClear: o.keepClear });
  if (o.write) await commitHouse(housePath, Buffer.from(text), doc.toString());
  const { points: _p, lines: _l, version: _v, dryRun: _d, warnings: more, ...imported } = result as Record<string, unknown>;
  // the same as a command of a batch, for a house that is built again
  const inside = relative(dir, file).split('\\').join('/');
  const operation = heightsPathProblem(inside) ? undefined : {
    op: 'terrain.import', file: inside, ...(ownSystem ? {} : { by: 'geo' }),
    ...(o.zero !== undefined ? { datum: o.zero } : o.datum !== undefined ? { garden_height: o.datum } : (result as any).datumGuessed ? { guess: true } : {}), ...(o.replace ? { replace: true } : {}),
    ...(o.exclude ? { exclude: o.exclude } : {}), ...(o.keepClear ? { keep_clear: o.keepClear } : {}),
  };
  return {
    version: 1, command: 'geo fetch-heights', sent, dryRun: !o.write, source,
    model: lm ? 'Markhöjdmodell grid 1 (Lantmäteriet): the bare ground, 1 m, heights in RH 2000'
      : 'Copernicus GLO-30 DSM: a surface model, 30 m: trees and roofs count as ground. Heights above EGM2008, a few decimetres from RH 2000. Only good for the broad slope',
    file: inside, tiles, ...(operation ? { operation } : {}),
    grid: { system: target.id, spacing: step, width: out.width, height: out.height, lowest: Math.round(span.lo * 100) / 100, highest: Math.round(span.hi * 100) / 100, covered: Math.round(covered * 1000) / 1000 },
    terrain: imported, attribution: lm ? LM_ATTRIBUTION : COPERNICUS_ATTRIBUTION, licence: lm ? LM_LICENCE : 'Copernicus DEM licence (free, attribution required)',
    warnings: [...warnings, ...((more as string[]) ?? [])],
    ...(o.write ? {} : { note: 'the GeoTIFF is written; site.terrain is not changed: pass --write' }),
  };
}
