// `geo` (#406): place the house on the map. set / show / from-registration / fetch-context / fetch-boundary. Dry runs
// unless --write; account, fetch-context, fetch-boundary, fetch-heights and fetch-photo (and fit, for a building the
// house's context file does not have) are the only commands that go on the network, and only when run.
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { keptOutArgs } from './terrain-import.ts';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import type { P2 } from '../core/spec.ts';
import { bearing, contextBuildings, geoFromProjected, geoProblem, latLonToModel, modelToLatLon, overpassQuery, overpassToGeoJSON, type SiteGeo } from '../core/geo.ts';
import { mergeFetched, stamped, type Collection } from '../core/neighbour-merge.ts';
import { systemId, systemOf } from '../io/crs.ts';
import { LM_ATTRIBUTION, LM_BUILDINGS_URL, LM_LICENCE, LM_MAX_RADIUS, LM_PARCELS_URL, LM_VECTOR_STAC } from '../io/lantmateriet.ts';
import { writeImportedParcel } from '../io/parcel-import.ts';
import { houseZero } from '../io/heights-place.ts';
import { importParcel, inSurvey } from '../io/registration.ts';
import { assertCertainty } from '../core/certainty.ts';
import { addBuildings, buildingAt, buildingsOf, fitBuilding, frameAt, geoOf, onlyBuildings, overpassWayQuery, placeQuery, ringIn, streetsOf, toFrame, type MapBuilding } from '../core/map-buildings.ts';
import { houseShape } from '../geom/house-outline.ts';
import { refuseShownText } from '../app/shown-mark.ts';
import { lmBuildings, lmParcel } from './geo-lm.ts';
import { accountReport } from './geo-account.ts';
import { fetchHeights } from './geo-heights.ts';
import { fetchPhoto } from './geo-photo.ts';
import { lmBuildingsFromFile, sizeWords, type FetchedFile } from './lm-buildings-file.ts';
import { LmRefused } from './lm-files.ts';
import { applyTransform, fromSpec, invertTransform } from '../io/registration.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const HELP = `home-studio geo account
home-studio geo <house.yaml> show
home-studio geo <house.yaml> set --lat N --lon E [--north DEG] [--anchor x,y] [--write]
home-studio geo <house.yaml> from-registration [--crs EPSG:3006] [--anchor x,y] [--write]
home-studio geo <house.yaml> fit --building <osm way id | lat,lon> [--direction N] [--endpoint URL] [--write]
home-studio geo <house.yaml> fetch-context [--source osm|lantmateriet] [--radius 150] [--product direct|download] [--out file.geojson] [--endpoint URL] [--replace] [--write]
home-studio geo <house.yaml> fetch-boundary [--collection ID] [--endpoint URL] [--default-setback M] [--replace] [--write]
home-studio geo <house.yaml> fetch-heights [--source lantmateriet|copernicus] [--radius 100] [--out file.tif] [--datum H | --zero H] [--exclude '[[x,y],...]'] [--keep-clear NAME] [--endpoint URL] [--replace] [--write]
home-studio geo <house.yaml> fetch-photo [--list] [--leaves on|off] [--year N] [--margin 10] [--floor ID] [--out references/photo.jpg] [--endpoint URL] [--replace] [--write]
account says what the Lantmäteriet account can give, before anything is fetched: the direct services and the download
  products are ordered one by one on Geotorget, and one may answer (state: answers) while another is refused (not
  ordered: 403). It needs no house and SENDS nothing of one: only the account, to Lantmäteriet, with a question about a
  public square in Stockholm and for the first byte of a file. Without an account it asks nothing and says how to get one.
Where the house is on the earth: site.geo {lat, lon, north_deg, anchor}. lat/lon (WGS84 degrees) is where the model point
  anchor (default 0,0) stands; north_deg is the compass bearing of the model's +y axis (0: +y is north).
show prints the placement, the plot's corners as lat/lon and a map link.
from-registration works the placement out from site.registration (survey E/N in the system that the survey points
  name, else --crs: EPSG:3006-3018, sweref99tm, sweref991800, utm33n; default SWEREF 99 TM): the anchor's lat/lon and the true bearing of +y (the grid rotation plus the meridian convergence).
fit lays the outline of the house (its ground floor's outer walls, or with the eaves, terrace and porch roofs, without
  bays, or the rectangle round any of these, whichever fits: maps draw roofs, simplified) on a building of the map, by position and direction (never
  by size or mirrored), and lists the directions best first with how far the outlines are apart (rms and worst, m);
  --write takes the first, or --direction N. The outlines come from the site.context file when it has the building,
  else from OpenStreetMap through the Overpass API: THAT SENDS the way number, or the point given, to the service.
  matched says what of the house fitted. verdict: good, similar (not the same size or shape), larger (the house is
  laid inside; beyond: what the building has past its sides) or other; tied: how many directions fit about equally well.
fetch-context downloads the building outlines within --radius metres from OpenStreetMap through the Overpass API (the
  only network call; nothing is fetched otherwise) into a GeoJSON file next to the house (default <house>.context.geojson).
  Map data © OpenStreetMap contributors, ODbL. With --write the house's site.context is pointed at it.
  Fetched again into the same file, buildings changed, added or taken out there stay as they are (the file notes what
  each looked like when it came); of a file without those notes all is kept and only buildings further out than it
  reaches are added. --replace starts over.
  --source lantmateriet asks Lantmäteriet's Byggnad Direkt instead (radius at most 500 m), with the account in
  <config>/lantmateriet.json (HOME_STUDIO_CONFIG, else ~/.config/home-studio); © Lantmäteriet, CC BY 4.0. The house's
  own buildings (their middle on the plot) are left out. Without an account it says how to get one (Geotorget).
  When the account has no access to Byggnad Direkt (403), the download product "Byggnad Nedladdning, vektor" is used
  instead, and the output says so (product: download, and note). That SENDS THE BOX round the house's place to
  Lantmäteriet's open catalogue and downloads the whole municipality's buildings (some tens of MB), of which only those
  within --radius are kept. --product download asks for it at once, --product direct never falls back on it;
  --catalogue URL is another address of the catalogue.
fetch-boundary asks Lantmäteriet's Fastighetsindelning Direkt (same account) for the property area that holds the
  site.geo anchor and writes it as site.parcel, as import-parcel does: through site.registration when its survey points
  name their system, else through site.geo. Setbacks and hand-moved corners stay (--replace overwrites them).
  Lantmäteriet's lines are not legally binding. --collection names the service's collection when it is not found.
fetch-heights fetches the ground's heights round the plot (--radius metres from its middle, at most 1000; the whole plot
  always): it SENDS THE BOX ROUND THE PLOT, in longitude and latitude, to the service, and nothing else of the house.
  lantmateriet (the default): Markhöjdmodell grid 1, the bare ground at 1 m in RH 2000, through Lantmäteriet's STAC API,
  with the same account as above (Geotorget; order "Markhöjdmodell Nedladdning"); © Lantmäteriet, CC BY 4.0.
  copernicus: Copernicus GLO-30 from AWS Open Data, open and without an account, but 30 m and a SURFACE model: trees and
  roofs count as ground, so it is only good for the broad slope; heights above EGM2008.
  Only the needed parts of the files are downloaded (byte ranges). The heights are cut to the box, put on one grid in
  the survey points' system (else SWEREF 99 TM) and written as a GeoTIFF next to the house (default <house>.heights.tif,
  also in a dry run). With --write they go into site.terrain as terrain import puts them (contour lines and spot
  heights; --replace takes an earlier file's away). --datum H is the height above the sea of the GARDEN'S level
  (site.grade), --zero H that of the house's zero (z = 0); either is kept in site.datum unless the survey points have a
  height (they win). Without them, survey heights or site.datum, the ground at the house is put at the garden's level.
  --exclude and --keep-clear keep the heights out of an outline or a garden feature, as in terrain import (kept in
  site.terrain.import, which a later fetch keeps honouring).
  The output's "operation" is the same as a command of an edit batch (terrain.import).
fetch-photo puts Lantmäteriet's aerial photo of the plot (and --margin metres round it) under the plan: cut out of the
  download product "Ortofoto Nedladdning", turned and scaled into the model's frame, saved in the house's folder
  (references/, assets/references/ in a project) and placed, locked, as the ground floor's reference picture
  (underlay.set) with its credit; © Lantmäteriet, CC BY 4.0. Without --list or --write it SENDS NOTHING and says what
  would be sent and written. --list SENDS THE BOX round the plot, in longitude and latitude and without the account, to
  the open catalogue, and lists the photos with their dates. --write does that and reads the parts of the photo that the
  box needs, with the account (order "Ortofoto Nedladdning" on Geotorget). The newest photo in colour is taken;
  --leaves off is good for ground, hedges and shores, --leaves on for tree crowns (guessed from the date), --year N picks
  a year. At most 40 million pixels are read and 12 million written. --replace takes the place of a picture that is there.
  See it with the plan on it: preview --view plan --floor site --underlay.
set, from-registration, fit, fetch-context, fetch-boundary, fetch-heights and fetch-photo change the house only with --write.`;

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
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const r2 = (v: number) => Math.round(v * 100) / 100;
/** site.geo as it is written in the file. */
const geoData = (g: SiteGeo) => ({ lat: g.lat, lon: g.lon, north_deg: g.north, ...(g.anchor[0] || g.anchor[1] ? { anchor: g.anchor } : {}) });
const mapLink = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=19/${lat.toFixed(6)}/${lon.toFixed(6)}`;

export async function runGeo(argv: string[], deps: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      lat: { type: 'string' }, lon: { type: 'string' }, north: { type: 'string' }, anchor: { type: 'string' }, crs: { type: 'string' },
      radius: { type: 'string' }, out: { type: 'string' }, endpoint: { type: 'string' }, write: { type: 'boolean' },
      building: { type: 'string' }, direction: { type: 'string' },
      source: { type: 'string' }, product: { type: 'string' }, catalogue: { type: 'string' }, datum: { type: 'string' }, zero: { type: 'string' }, collection: { type: 'string' }, 'default-setback': { type: 'string' }, replace: { type: 'boolean' },
      leaves: { type: 'string' }, year: { type: 'string' }, margin: { type: 'string' }, floor: { type: 'string' }, list: { type: 'boolean' },
      exclude: { type: 'string', multiple: true }, 'keep-clear': { type: 'string', multiple: true }, help: { type: 'boolean', short: 'h' },
    } });
    if (!values.help && (positionals[0] === 'account' && positionals.length === 1 || positionals[1] === 'account')) {
      console.log(JSON.stringify(await accountReport(deps, values.endpoint)));
      return 0;
    }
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
        registration: !!site.registration, context: site.context ?? null, zero: houseZero(site) };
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
    } else if (sub === 'fit') {
      const asked = values.building?.trim() ?? '';
      const id = /^\d+$/.test(asked) ? Number(asked) : undefined;
      const at = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(asked);
      const point = at ? [Number(at[1]), Number(at[2])] as const : null;
      if (id === undefined && (!point || geoProblem(point[0], point[1]))) throw new Error('geo fit needs --building <osm way id> or --building <lat>,<lon>');
      const shape = houseShape(house, doc.raw());
      if (!shape.main) throw new Error('the house has no walls to fit');
      let list: MapBuilding[] = [], streets: [number, number][][] = [];
      if (site.context) try { list = buildingsOf(JSON.parse(await readFile(join(dirname(resolve(housePath)), site.context), 'utf8'))); } catch { /* asked for below */ }
      const find = () => {
        if (id !== undefined) return list.findIndex((b) => b.id === id);
        const f = frameAt(point![0], point![1]);
        return buildingAt(list.map((b) => ringIn(f, b)), [0, 0], 10);
      };
      let from = 'site.context';
      if (find() < 0) {
        const ask = deps.fetch ?? fetch;
        const query = id !== undefined ? overpassWayQuery(id) : placeQuery(point![0], point![1], 150);
        const overpass = async (q: string) => {
          const res = await ask(values.endpoint ?? OVERPASS, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'home-studio' }, body: 'data=' + encodeURIComponent(q) });
          if (!res.ok) throw new Error(`Overpass answered ${res.status} ${res.statusText}`);
          const answer = await res.json();
          streets = [...streets, ...streetsOf(answer)];
          return buildingsOf(overpassToGeoJSON(onlyBuildings(answer)));
        };
        const got = await overpass(query);
        list = addBuildings(got, list);
        // one way alone says nothing of its neighbours, which settle equal directions
        if (id !== undefined && got[0]) { const [lat, lon] = got[0].ring[0]!; list = addBuildings(list, await overpass(placeQuery(lat, lon, 150))); }
        from = 'overpass';
      }
      const target = find();
      if (target < 0) throw new Error(id !== undefined ? `no building with way number ${id}` : 'no building outline at that point, or within 10 m of it');
      const [lat, lon] = list[target]!.ring[0]!, f = frameAt(lat, lon), anchor: P2 = site.geo?.anchor ?? [0, 0];
      const found = fitBuilding(shape, anchor, list.map((b) => ringIn(f, b)), target, { prefer: site.geo?.north, streets: streets.map((l) => l.map(([a, b]) => toFrame(f, a, b))) });
      if (!found) throw new Error('the outlines could not be fitted');
      const pick = number(values.direction, '--direction') ?? 1;
      if (!Number.isInteger(pick) || pick < 1 || pick > found.directions.length) throw new Error(`--direction: 1 to ${found.directions.length}`);
      const directions = found.directions.map((d, i) => ({ direction: i + 1, ...geoOf(f, d, anchor), rms: d.rms, max: d.max, ...(shape.others.length ? { others: d.others } : {}),
        ...(found.larger ? { beyond: found.larger[i]!.filter((s) => s.by > 0.8).map((s) => ({ bearing: Math.round(s.bearing), metres: r2(s.by) })) } : {}) }));
      const chosen = geoOf(f, found.directions[pick - 1]!, anchor);
      if (values.write) store({ lat: chosen.lat, lon: chosen.lon, north: chosen.north_deg, anchor });
      out = { version: 1, command: 'geo fit', dryRun: !values.write, from, ...(list[target]!.id ? { building: list[target]!.id } : {}), verdict: found.larger ? 'larger' : found.verdict, matched: { outline: found.matched.eaves ? 'roof' : 'walls', roofs: found.matched.roofs, ...(found.matched.simple ? { withoutSmallParts: true } : {}), ...(found.matched.box ? { rectangle: true } : {}) }, tied: found.tied, ...(found.byStreet ? { byStreet: true } : {}),
        size: { house: found.house.map(r2), building: found.building.map(r2) }, sameShapeNearby: found.same, chosen: pick, geo: chosen, map: mapLink(chosen.lat, chosen.lon), directions };
    } else if (sub === 'fetch-context') {
      const g = site.geo;
      if (!g) throw new Error('place the house first: geo set --lat N --lon E --write');
      const source = (values.source ?? 'osm').toLowerCase();
      if (source !== 'osm' && source !== 'lantmateriet') throw new Error(`--source: osm or lantmateriet, not "${values.source}"`);
      const lm = source === 'lantmateriet', most = lm ? LM_MAX_RADIUS : 1000;
      const radius = number(values.radius, '--radius') ?? 150;
      if (radius <= 0 || radius > most) throw new Error(`--radius: 1 to ${most} metres${lm ? ' (Lantmäteriet answers no larger area)' : ''}`);
      const dir = dirname(resolve(housePath));
      const file = resolve(values.out ?? join(dir, basename(housePath).replace(/\.ya?ml$/i, '') + '.context.geojson'));
      let gj: Collection & { licence?: string }, own: number | undefined, from: Record<string, unknown> = {};
      const product = values.product;
      if (product !== undefined && (!lm || (product !== 'direct' && product !== 'download'))) throw new Error(lm ? `--product: direct or download, not "${product}"` : '--product needs --source lantmateriet');
      if (lm) {
        let r: { features: Collection['features']; own: number } | undefined, file: FetchedFile | undefined;
        if (product !== 'download') try {
          r = await lmBuildings(g, radius, site.plot, values.endpoint ?? LM_BUILDINGS_URL, deps);
        } catch (e) {
          if (product === 'direct' || !(e instanceof LmRefused) || e.status !== 403) throw e;
          console.error('Byggnad Direkt answered 403: the account has no access to it. The download product is used instead.');
        }
        if (!r) r = file = await lmBuildingsFromFile(g, radius, site.plot, values.catalogue ?? LM_VECTOR_STAC, deps, (s) => console.error(s));
        gj = { type: 'FeatureCollection', features: r.features, attribution: LM_ATTRIBUTION, licence: LM_LICENCE, source: file ? 'Lantmäteriet, Byggnad Nedladdning, vektor' : 'Lantmäteriet, Byggnad Direkt', radius };
        own = r.own;
        from = { product: file ? 'download' : 'direct', ...(file ? { files: file.files, warnings: file.warnings } : {}),
          ...(file && product !== 'download' ? { note: `Byggnad Direkt answered 403, so the buildings are from the download product: ${sizeWords(file)}` } : {}) };
      } else {
        const endpoint = values.endpoint ?? OVERPASS;
        const f = deps.fetch ?? fetch;
        const res = await f(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'home-studio' },
          body: 'data=' + encodeURIComponent(overpassQuery(g.lat, g.lon, radius)) });
        if (!res.ok) throw new Error(`Overpass answered ${res.status} ${res.statusText}`);
        gj = overpassToGeoJSON(await res.json());
        gj.attribution = 'Map data © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)';
        const was = values.replace ? null : await readFile(file, 'utf8').then((s) => JSON.parse(s), () => null).catch(() => null);
        gj = was?.type === 'FeatureCollection' && Array.isArray(was.features) ? mergeFetched(was, gj, radius, g) : stamped(gj, radius);
      }
      await writeFile(file, JSON.stringify(gj) + '\n');
      const rel = relative(dir, file).split('\\').join('/');
      const shown = contextBuildings(gj, g, { radius: radius * 1.5, plot: site.plot }).length;
      if (doc.get(['site', 'context']) !== rel) { doc.set(['site', 'context'], rel); changed = true; }
      out = { version: 1, command: 'geo fetch-context', dryRun: !values.write, source, ...from, file, buildings: gj.features.length, ...(own !== undefined ? { ownLeftOut: own } : {}),
        neighbours: shown, context: rel, attribution: gj.attribution,
        ...(values.write ? {} : { note: [from.note, 'site.context not set: pass --write'].filter(Boolean).join('. ') }) };
    } else if (sub === 'fetch-boundary') {
      const g = site.geo;
      if (!g) throw new Error('place the house first: geo set --lat N --lon E --write, or geo from-registration --write');
      refuseShownText(source.toString('utf8'));   // never the house with building designs shown on it (#688)
      const found = await lmParcel(g, values.endpoint ?? LM_PARCELS_URL, values.collection, deps);
      if (!('ring' in found)) throw new Error(`Lantmäteriet has no property area under the house's anchor (${found.candidates} near it in ${found.collection}): check site.geo`);
      // through the survey points when they say their system (as import-parcel does), else on site.geo's plane
      const reg = site.registration ? fromSpec(site.registration) : null, viaSurvey = !!reg && !!systemOf(reg.crs)?.tm;
      const pts = viaSurvey ? inSurvey(found.ring, reg, 'EPSG:4326') : found.ring.map(([lon, lat]) => latLonToModel(g, lat, lon));
      const setback = number(values['default-setback'], '--default-setback');
      const r = importParcel(site.parcel, pts, viaSurvey ? reg : null, { units: viaSurvey ? undefined : 'm', defaultSetback: setback, replace: values.replace });
      const before = doc.raw();
      writeImportedParcel(doc, site.parcel, r.parcel);
      assertCertainty(before, doc.raw());   // confirmed corners and lengths stay (#384)
      changed = true;
      const warnings = [...r.warnings, ...(found.holes ? [`the property area has ${found.holes} hole(s) (land of another property inside it): only its outer line is written`] : [])];
      if (!viaSurvey && reg) warnings.push('the survey points do not say their system: the line is placed by site.geo instead (register --crs EPSG:3006 --write)');
      out = { version: 1, command: 'geo fetch-boundary', dryRun: !values.write, source: 'Lantmäteriet, Fastighetsindelning Direkt', collection: found.collection,
        ...(found.designation ? { designation: found.designation } : {}), placedBy: viaSurvey ? 'site.registration' : 'site.geo', mode: r.mode,
        corners: r.parcel.outline.length, keptCorners: r.kept, updatedCorners: r.updated, outline: r.parcel.outline,
        attribution: LM_ATTRIBUTION, licence: LM_LICENCE, note: 'the lines are not legally binding', warnings };
    } else if (sub === 'fetch-heights') {
      // writes the house itself (commitHouse) when --write
      const r = await fetchHeights(housePath, { source: values.source, radius: number(values.radius, '--radius'), out: values.out, endpoint: values.endpoint,
        write: values.write, replace: values.replace, datum: number(values.datum, '--datum'), zero: number(values.zero, '--zero'), ...keptOutArgs(values.exclude, values['keep-clear']) }, deps);
      console.log(JSON.stringify(r));
      return 0;
    } else if (sub === 'fetch-photo') {
      const r = await fetchPhoto(housePath, { leaves: values.leaves, year: number(values.year, '--year'), margin: number(values.margin, '--margin'), floor: values.floor, out: values.out,
        endpoint: values.endpoint, list: values.list, replace: values.replace, write: values.write }, deps);
      console.log(JSON.stringify(r));
      return 0;
    } else throw new Error(`unknown geo command "${sub}" (account, show, set, from-registration, fit, fetch-context, fetch-boundary, fetch-heights, fetch-photo)`);

    if (values.write && changed) await commitHouse(housePath, source, doc.toString());
    console.log(JSON.stringify(out));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return e instanceof CommitConflict ? 3 : 2;
  }
}
