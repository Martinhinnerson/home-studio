// `geo <house> fetch-heights` (#727): the ground's heights round the plot from Lantmäteriet's Markhöjdmodell (1 m, bare
// ground; the owner's Geotorget account, <config>/lantmateriet.json) or Copernicus GLO-30 (30 m, a surface model, open).
// Only the box round the plot is sent. The file's tiles are read with byte ranges, cut to the box and put on one grid
// in the house's survey system (else SWEREF 99 TM), written as a GeoTIFF beside the house, and brought into
// site.terrain through `terrain import`'s checked op (importHeights). The username and password go only into the
// Authorization header of requests to Lantmäteriet; they are never printed, nor are the services' own error texts.
import { writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import { cogHeader, readWindow } from '../io/cog-window.ts';
import { boxIn, copernicusTiles, copernicusUrl, COPERNICUS_ATTRIBUTION, COPERNICUS_URL, EGM2008, fillGrid, gridOver, LM_STAC_URL, MAX_HEIGHTS_RADIUS, rangeOf, RH2000, stacSearchQuery, stacTiles } from '../io/elevation-sources.ts';
import { systemOf, type System } from '../io/crs.ts';
import { readHeights } from '../io/heights-file.ts';
import { LM_ATTRIBUTION, LM_HEIGHTS, LM_LICENCE } from '../io/lantmateriet.ts';
import type { Registration } from '../io/registration.ts';
import { geoPlacement } from '../io/terrain-load.ts';
import { heightsPathProblem } from '../io/batch-files.ts';
import type { SurveyGrid } from '../io/terrain-grid.ts';
import { writeGeoTiff } from '../io/tiff-write.ts';
import { commitHouse } from './commit.ts';
import { boxesOf, inSweden, placeOnMap } from './geo-place.ts';
import { lmAuthorization, lmOwn, Missing, ranged, refusal, type AskDeps } from './lm-files.ts';
import { importHeights } from './terrain-import.ts';

export type HeightsDeps = AskDeps;
export interface HeightsOptions { source?: string; radius?: number; out?: string; endpoint?: string; write?: boolean; replace?: boolean; datum?: number; zero?: number; exclude?: [number, number][][]; keepClear?: string[] }

export async function fetchHeights(housePath: string, o: HeightsOptions, deps: HeightsDeps = {}): Promise<Record<string, unknown>> {
  const source = (o.source ?? 'lantmateriet').toLowerCase();
  if (source !== 'lantmateriet' && source !== 'copernicus') throw new Error(`--source: lantmateriet or copernicus, not "${o.source}"`);
  const lm = source === 'lantmateriet';
  const radius = o.radius ?? 100;
  if (!(radius > 0 && radius <= MAX_HEIGHTS_RADIUS)) throw new Error(`--radius: 1 to ${MAX_HEIGHTS_RADIUS} metres`);
  const text = await Bun.file(housePath).text();
  const { site } = normalize(HouseDocument.parse(text).raw());
  const place = placeOnMap(site, 'the heights are'), { target, survey: ownSystem, warnings } = place;
  // the model's plot and the box round it, from its middle
  const [px0, py0, px1, py1] = site.plot, cx = (px0 + px1) / 2, cy = (py0 + py1) / 2;
  const { box, lonLat } = boxesOf(place, [Math.min(cx - radius, px0 - 5), Math.min(cy - radius, py0 - 5), Math.max(cx + radius, px1 + 5), Math.max(cy + radius, py1 + 5)]);
  const reg: Registration = ownSystem ?? geoPlacement(place.geo!, site.plot, target);
  if (lm && !inSweden(lonLat)) throw new Error('Lantmäteriet\'s heights cover Sweden only: use --source copernicus');

  const base = (o.endpoint ?? (lm ? LM_STAC_URL : COPERNICUS_URL)).replace(/\/+$/, '');
  const host = new URL(base).host;
  // the account is looked for before anything is sent
  const auth: Record<string, string> = lm ? lmAuthorization(LM_HEIGHTS) : {};
  const sent = { to: host, box: lonLat, what: 'the box round the plot, in longitude and latitude: nothing else of the house' };
  console.error(`Sends the box round the plot (longitude ${lonLat[0]} to ${lonLat[2]}, latitude ${lonLat[1]} to ${lonLat[3]}) to ${host}; nothing else of the house is sent.`);

  const windows: { grid: SurveyGrid; system: System }[] = [], tiles: string[] = [];
  const read = async (url: string, headers: Record<string, string>, fallback: string) => {
    const range = ranged(url, headers, deps, lm ? 'Lantmäteriet' : 'Copernicus', (s) => warnings.push(s), lm ? LM_HEIGHTS : undefined);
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
    if (!r.ok) throw new Error(`Lantmäteriet answered ${r.status} (${where}/search)${refusal(r.status, LM_HEIGHTS)}`);
    let items: unknown;
    try { items = JSON.parse(await r.text()); } catch { throw new Error(`Lantmäteriet answered with something that is not JSON (${where}/search)`); }
    const found = stacTiles(items);
    if (!found.length) throw new Error('Lantmäteriet has no Markhöjdmodell tiles round the plot');
    for (const t of found) {
      const u = new URL(t.href, base + '/');
      if (!lmOwn(u.href, base)) { warnings.push(`tile ${t.id} lies at ${u.host}, which is not Lantmäteriet's: left out`); continue; }
      try { if (await read(u.href, auth, t.crs ?? 'EPSG:3006')) tiles.push(t.id); } catch (e) { if (e instanceof Missing) warnings.push(`tile ${t.id} is not there (${e.message})`); else throw e; }
    }
  } else {
    for (const t of copernicusTiles(lonLat)) {
      try { if (await read(copernicusUrl(t, base), {}, 'EPSG:4326')) tiles.push(t); } catch (e) { if (e instanceof Missing) warnings.push(`Copernicus has no tile ${t} (the sea, or not released)`); else throw e; }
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
