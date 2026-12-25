// `geo` (#406): place the house on the map. set / show / from-registration / fetch-context. Dry runs unless --write;
// fetch-context is the only command that goes on the network, and only when it is run.
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import type { P2 } from '../core/spec.ts';
import { bearing, contextBuildings, geoFromProjected, geoProblem, modelToLatLon, overpassQuery, overpassToGeoJSON, type SiteGeo } from '../core/geo.ts';
import { systemId, systemOf } from '../io/crs.ts';
import { applyTransform, fromSpec, invertTransform } from '../io/registration.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const HELP = `home-studio geo <house.yaml> show
home-studio geo <house.yaml> set --lat N --lon E [--north DEG] [--anchor x,y] [--write]
home-studio geo <house.yaml> from-registration [--crs EPSG:3006] [--anchor x,y] [--write]
home-studio geo <house.yaml> fetch-context [--radius 150] [--out file.geojson] [--endpoint URL] [--write]
Where the house is on the earth: site.geo {lat, lon, north_deg, anchor}. lat/lon (WGS84 degrees) is where the model point
  anchor (default 0,0) stands; north_deg is the compass bearing of the model's +y axis (0: +y is north).
show prints the placement, the plot's corners as lat/lon and a map link.
from-registration works the placement out from site.registration (survey E/N in the system that the survey points
  name, else --crs: EPSG:3006-3018, sweref99tm, sweref991800, utm33n; default SWEREF 99 TM): the anchor's lat/lon and the true bearing of +y (the grid rotation plus the meridian convergence).
fetch-context downloads the building outlines within --radius metres from OpenStreetMap through the Overpass API (the
  only network call; nothing is fetched otherwise) into a GeoJSON file next to the house (default <house>.context.geojson).
  Map data © OpenStreetMap contributors, ODbL. With --write the house's site.context is pointed at it.
set, from-registration and fetch-context change the house only with --write.`;

const pair = (s: string, what: string): P2 => {
  const v = s.split(',').map((x) => Number(x.trim()));
  if (v.length !== 2 || v.some((x) => !Number.isFinite(x))) throw new Error(`${what}: expected "x,y", got "${s}"`);
  return [v[0], v[1]];
};
const number = (s: string | undefined, what: string): number | undefined => {
  if (s === undefined) return undefined;
  const n = Number(s);
  if (!s.trim() || !Number.isFinite(n)) throw new Error(`${what} must be a number`);
  return n;
};
/** site.geo as it is written in the file. */
const geoData = (g: SiteGeo) => ({ lat: g.lat, lon: g.lon, north_deg: g.north, ...(g.anchor[0] || g.anchor[1] ? { anchor: g.anchor } : {}) });
const mapLink = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=19/${lat.toFixed(6)}/${lon.toFixed(6)}`;

export async function runGeo(argv: string[], deps: { fetch?: typeof fetch } = {}): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      lat: { type: 'string' }, lon: { type: 'string' }, north: { type: 'string' }, anchor: { type: 'string' }, crs: { type: 'string' },
      radius: { type: 'string' }, out: { type: 'string' }, endpoint: { type: 'string' }, write: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help || positionals.length < 2) { console.log(HELP); return values.help ? 0 : 1; }
    const [housePath, sub] = positionals;
    const source = await readFile(housePath);
    const doc = HouseDocument.parse(source.toString('utf8'));
    const house = normalize(doc.raw());
    const site = house.site;
    let out: Record<string, unknown>, changed = false;
    const store = (g: SiteGeo) => {
      doc.set(['site', 'geo'], geoData(g));
      for (const k of ['latitude', 'longitude']) if (doc.get(['site', k]) !== undefined) doc.remove(['site', k]);   // folded into site.geo
      changed = true;
    };

    if (sub === 'show') {
      const g = site.geo;
      const raw = doc.get(['site', 'geo']);
      const [x0, y0, x1, y1] = site.plot;
      out = { version: 1, command: 'geo show', geo: g ? geoData(g) : null, source: g ? (raw !== undefined ? 'site.geo' : 'site.latitude/longitude') : null,
        ...(g ? { plot: ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map((p) => modelToLatLon(g, p).map((v) => Math.round(v * 1e7) / 1e7)), map: mapLink(g.lat, g.lon) } : {}),
        registration: !!site.registration, context: site.context ?? null };
      if (!g) (out as any).hint = 'not placed: geo set --lat N --lon E [--north DEG] --write' + (site.registration ? ', or geo from-registration --write' : '');
    } else if (sub === 'set') {
      const lat = number(values.lat, '--lat'), lon = number(values.lon, '--lon');
      const prev = site.geo;
      if ((lat === undefined || lon === undefined) && !prev) throw new Error('geo set needs --lat and --lon');
      const g: SiteGeo = { lat: lat ?? prev!.lat, lon: lon ?? prev!.lon, north: bearing(number(values.north, '--north') ?? prev?.north ?? 0),
        anchor: values.anchor ? pair(values.anchor, '--anchor') : prev?.anchor ?? [0, 0] };
      const why = geoProblem(g.lat, g.lon, g.north);
      if (why) throw new Error(why);
      store(g);
      out = { version: 1, command: 'geo set', dryRun: !values.write, geo: geoData(g), map: mapLink(g.lat, g.lon) };
    } else if (sub === 'from-registration') {
      if (!site.registration) throw new Error('the house has no site.registration (home-studio register --control ... --write)');
      const said = systemOf(site.registration.crs), system = values.crs === undefined ? said ?? systemOf('EPSG:3006')! : systemOf(systemId(values.crs)), crs = system?.tm;
      if (!crs) throw new Error(`unknown --crs ${values.crs} (EPSG:3006 to 3018, sweref99tm, sweref991800, utm28n to utm38n)`);
      const name = values.crs === undefined ? (said ? said.id : 'sweref99tm') : values.crs.toLowerCase().replace(/[^a-z0-9]/g, '');
      const reg = fromSpec(site.registration), inv = invertTransform(reg.transform);   // the transform maps survey metres to local
      const g = geoFromProjected((p) => applyTransform(inv, p), crs, values.anchor ? pair(values.anchor, '--anchor') : site.geo?.anchor ?? [0, 0]);
      const why = geoProblem(g.lat, g.lon, g.north);
      if (why) throw new Error(`${why}: is the registration in ${name}? (--crs)`);
      store(g);
      out = { version: 1, command: 'geo from-registration', dryRun: !values.write, crs: name, rms: reg.rms, geo: geoData(g), map: mapLink(g.lat, g.lon),
        ...(site.geo ? { was: geoData(site.geo) } : {}) };
    } else if (sub === 'fetch-context') {
      const g = site.geo;
      if (!g) throw new Error('place the house first: geo set --lat N --lon E --write');
      const radius = number(values.radius, '--radius') ?? 150;
      if (radius <= 0 || radius > 1000) throw new Error('--radius: 1 to 1000 metres');
      const dir = dirname(resolve(housePath));
      const file = resolve(values.out ?? join(dir, basename(housePath).replace(/\.ya?ml$/i, '') + '.context.geojson'));
      const endpoint = values.endpoint ?? 'https://overpass-api.de/api/interpreter';
      const f = deps.fetch ?? fetch;
      const res = await f(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'home-studio' },
        body: 'data=' + encodeURIComponent(overpassQuery(g.lat, g.lon, radius)) });
      if (!res.ok) throw new Error(`Overpass answered ${res.status} ${res.statusText}`);
      const gj = overpassToGeoJSON(await res.json());
      (gj as any).attribution = 'Map data © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)';
      await writeFile(file, JSON.stringify(gj) + '\n');
      const rel = relative(dir, file).split('\\').join('/');
      const shown = contextBuildings(gj, g, { radius: radius * 1.5, plot: site.plot }).length;
      if (doc.get(['site', 'context']) !== rel) { doc.set(['site', 'context'], rel); changed = true; }
      out = { version: 1, command: 'geo fetch-context', dryRun: !values.write, file, buildings: gj.features.length, neighbours: shown, context: rel,
        ...(values.write ? {} : { note: 'site.context not set: pass --write' }) };
    } else throw new Error(`unknown geo command "${sub}" (show, set, from-registration, fetch-context)`);

    if (values.write && changed) await commitHouse(housePath, source, doc.toString());
    console.log(JSON.stringify(out));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return e instanceof CommitConflict ? 3 : 2;
  }
}
