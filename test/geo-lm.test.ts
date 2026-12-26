// #694: neighbouring buildings (Byggnad Direkt) and the property line (Fastighetsindelning Direkt) from Lantmäteriet,
// against a fake Lantmäteriet on this computer. Synthetic answers in the shape of Byggnad Direkt v3's schema
// (byggnad-3.0.3.json) and OGC API Features. A fictional placement: Stortorget, a public square in Stockholm.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CRS, latLonToModel, latLonToTm, modelToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import type { P2 } from '../src/core/spec.ts';
import { converter, systemOf } from '../src/io/crs.ts';
import { buildingsToFeatures, parcelAt, parcelCollection } from '../src/io/lantmateriet.ts';
import { SHOWN_MARK } from '../src/app/shown-mark.ts';
import { runGeo } from '../src/cli/geo.ts';

const G: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 0, anchor: [0, 0] };
const USER = 'test-user', PASS = 'not-a-real-password-7f3a';
const BASIC = 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64');
const [E0, N0] = latLonToTm(G.lat, G.lon, CRS.sweref99tm);
/** A square in SWEREF 99 TM metres, `de`/`dn` from the anchor, as Byggnad Direkt gives its outlines (easting first). */
const sweref = (de: number, dn: number, s: number) => [[0, 0], [s, 0], [s, s], [0, s], [0, 0]].map(([x, y]) => [E0 + de + x, N0 + dn + y, 12.5]);
const building = (id: string, de: number, dn: number, s: number, extra: Record<string, unknown> = {}) => ({
  type: 'Feature', id, geometry: null,
  properties: { objektstatus: 'Gällande', byggnadsattribut: { huvudbyggnad: true }, byggnadsandamal: [{ typ: 'Bostad', andamal: 'Småhus friliggande', huvudandamal: true }],
    byggnadsdel: [{ insamlingslage: 'Fasad', byggnadsyta: { lagesnoggrannhetPlan: 'Ospecificerad', lagesnoggrannhetHojd: 'Ospecificerad', koordinatsystemPlan: 'EPSG:3006', koordinatsystemHojd: 'EPSG:5613',
      yta: { type: 'Polygon', coordinates: [sweref(de, dn, s)] } } }], ...extra },
});
const IDS = ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333'];
const BUILDINGS = { type: 'FeatureCollection', features: [
  building(IDS[0], 2, 2, 8),                                   // the house itself: on the plot
  building(IDS[1], 30, 0, 10, { antalVaningar: 3 }),          // a neighbour 30 m grid-east
  building(IDS[2], -40, 20, 6, { objektstatus: 'Avregistrerad' }),
] };
/** A property area given in model metres, as the service gives it: longitude and latitude (CRS84). */
const lonLat = (pts: P2[]) => [...pts, pts[0]].map((p) => { const [la, lo] = modelToLatLon(G, p); return [lo, la]; });
const OWN: P2[] = [[-12, -15], [25, -15], [25, 20], [-12, 20]];
const NEXT: P2[] = [[25, -15], [60, -15], [60, 20], [25, 20]];
const PARCELS = { type: 'FeatureCollection', features: [
  { type: 'Feature', id: 'a', properties: { fastighetsbeteckning: 'EXEMPEL 1:2' }, geometry: { type: 'Polygon', coordinates: [lonLat(NEXT)] } },
  { type: 'Feature', id: 'b', properties: { fastighetsbeteckning: 'EXEMPEL 1:1' }, geometry: { type: 'MultiPolygon', coordinates: [[lonLat([[200, 200], [210, 200], [210, 210]])], [lonLat(OWN)]] } },
] };
const COLLECTIONS = { collections: [{ id: 'samfallighetsomradesyta', title: 'Samfällighet' }, { id: 'granspunkt' }, { id: 'registerenhetsomradesyta', title: 'Registerenhetsområde' }] };

const seen: { method: string; path: string; auth: string | null; body: string }[] = [];
let server: ReturnType<typeof Bun.serve>, base = '', conf = '', oldConf: string | undefined;
beforeAll(() => {
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
    const u = new URL(req.url), body = await req.text();
    seen.push({ method: req.method, path: u.pathname + u.search, auth: req.headers.get('authorization'), body });
    if (req.headers.get('authorization') !== BASIC) return new Response(`denied for ${req.headers.get('authorization')}`, { status: 401 });
    if (u.pathname === '/broken/referens/geometri') return new Response(`trace: ${req.headers.get('authorization')}`, { status: 500 });
    if (req.method === 'POST' && u.pathname === '/byggnad/v3/referens/geometri') return Response.json(IDS);
    if (req.method === 'POST' && u.pathname === '/byggnad/v3/') {
      const ids = JSON.parse(body) as string[];
      return Response.json({ type: 'FeatureCollection', features: BUILDINGS.features.filter((f) => ids.includes(f.id)) });
    }
    if (u.pathname === '/fi/collections') return Response.json(COLLECTIONS);
    if (u.pathname === '/fi/collections/registerenhetsomradesyta/items') return Response.json(PARCELS);
    return new Response('not found', { status: 404 });
  } });
  base = `http://127.0.0.1:${server.port}`;
  oldConf = process.env.HOME_STUDIO_CONFIG;
  conf = mkdtempSync(join(tmpdir(), 'lm-conf-'));
  process.env.HOME_STUDIO_CONFIG = conf;
});
afterAll(() => { server.stop(true); if (oldConf === undefined) delete process.env.HOME_STUDIO_CONFIG; else process.env.HOME_STUDIO_CONFIG = oldConf; });

const account = (on: boolean) => writeFileSync(join(conf, 'lantmateriet.json'), on ? JSON.stringify({ username: USER, password: PASS }) : '{}');
const house = (head = '') => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-lm-')), f = join(dir, 'h.yaml');
  writeFileSync(f, `${head}house: T\nsite:\n  plot: [-10, -10, 20, 15]\n  geo: {lat: ${G.lat}, lon: ${G.lon}, north_deg: 0}\nfloors:\n  - id: g\n    z: 0\n    walls: [{from: [0, 0], to: [4, 0], outer: true}]\n`);
  return { dir, f };
};
async function geo(args: string[]) {
  const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
  console.log = (x: string) => void out.push(String(x)); console.error = (x: string) => void err.push(String(x));
  try { return { code: await runGeo(args, { timeoutMs: 5000 }), out: out.join('\n'), err: err.join('\n') }; } finally { console.log = log; console.error = error; }
}
const noSecret = (s: string) => { expect(s).not.toContain(PASS); expect(s).not.toContain(BASIC.slice(6)); };

describe('reading the answers', () => {
  test('SWEREF 99 TM outlines arrive in the model where they stand: 30 m east, turned by the meridian convergence', () => {
    const [f] = buildingsToFeatures({ type: 'FeatureCollection', features: [building(IDS[1], 30, 0, 10)] });
    const ring = (f!.geometry.coordinates as number[][][])[0]!.map(([lon, lat]) => latLonToModel(G, lat!, lon!));
    const [x, y] = ring[0]!;
    // SWEREF 99 TM's scale at 18.07°E is 0.9996 + a little: 30 grid metres are 30.00 m on the ground to a centimetre
    expect(Math.hypot(x, y)).toBeCloseTo(30, 1);
    // grid north is east of true north here by (lon - 15°) sin(lat) ≈ 2.65°, so grid east points a little south of east
    const turned = Math.atan2(-y, x) * 180 / Math.PI;
    expect(turned).toBeGreaterThan(2.5); expect(turned).toBeLessThan(2.8);
    // northing-first pairs are turned round
    const [g] = buildingsToFeatures({ type: 'FeatureCollection', features: [{ ...building(IDS[1], 30, 0, 10), properties: { byggnadsdel: [{ byggnadsyta: { yta: { type: 'Polygon', coordinates: [sweref(30, 0, 10).map(([e, n]) => [n, e])] } } }] } }] });
    expect(g!.geometry.coordinates).toEqual(f!.geometry.coordinates);
    expect(f!.properties).toEqual({ lm_id: IDS[1], building: 'Bostad: Småhus friliggande', main: true });
  });

  test('the property area under a point, and the collection of property areas', () => {
    const [lat, lon] = modelToLatLon(G, [0, 0]);
    const p = parcelAt(PARCELS, [lon, lat])!;
    expect(p.designation).toBe('EXEMPEL 1:1');
    expect(p.ring).toHaveLength(5);
    expect(parcelCollection(COLLECTIONS)).toBe('registerenhetsomradesyta');
    expect(() => parcelCollection({ collections: [{ id: 'x' }] })).toThrow(/--collection/);
  });
});

describe('cli against a fake Lantmäteriet', () => {
  test('without an account it says how to get one, and asks nothing', async () => {
    account(false);
    const { f } = house(), n = seen.length;
    const r = await geo([f, 'fetch-context', '--source', 'lantmateriet', '--endpoint', `${base}/byggnad/v3`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Geotorget');
    expect(r.err).toContain('Byggnad Direkt');
    expect(seen.length).toBe(n);
  });

  test('fetch-context --source lantmateriet: the account in the header only, the house left out, attribution kept', async () => {
    account(true);
    const { dir, f } = house(), n = seen.length;
    const r = await geo([f, 'fetch-context', '--source', 'lantmateriet', '--radius', '120', '--endpoint', `${base}/byggnad/v3`, '--write']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    noSecret(r.out);
    const asked = seen.slice(n);
    expect(asked.map((s) => s.auth)).toEqual([BASIC, BASIC]);
    expect(asked[0]!.path).toBe('/byggnad/v3/referens/geometri');
    const search = JSON.parse(asked[0]!.body);
    expect(search.buffer).toBe(120);
    expect(search.geometri.type).toBe('Point');
    expect(search.geometri.coordinates[0]).toBeCloseTo(E0, 3); expect(search.geometri.coordinates[1]).toBeCloseTo(N0, 3);
    expect(asked[1]!.path).toBe('/byggnad/v3/?includeData=basinformation,geometri&srid=3006');
    expect(JSON.parse(asked[1]!.body)).toEqual(IDS);
    const out = JSON.parse(r.out);
    expect(out).toMatchObject({ source: 'lantmateriet', buildings: 1, ownLeftOut: 1, neighbours: 1, attribution: '© Lantmäteriet', context: 'h.context.geojson' });
    const gj = JSON.parse(readFileSync(join(dir, 'h.context.geojson'), 'utf8'));
    expect(gj.attribution).toBe('© Lantmäteriet');
    expect(gj.licence).toContain('CC BY 4.0');
    expect(gj.features).toHaveLength(1);
    expect(gj.features[0].properties).toMatchObject({ lm_id: IDS[1], 'building:levels': 3 });
    expect(normalize(HouseDocument.parse(readFileSync(f, 'utf8')).raw()).site.context).toBe('h.context.geojson');
    noSecret(readFileSync(join(dir, 'h.context.geojson'), 'utf8'));
  });

  test('a refusal or a failure never repeats what was sent', async () => {
    account(true);
    const { f } = house();
    const r = await geo([f, 'fetch-context', '--source', 'lantmateriet', '--endpoint', `${base}/broken`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Lantmäteriet answered 500');
    noSecret(r.err + r.out);
    writeFileSync(join(conf, 'lantmateriet.json'), JSON.stringify({ username: USER, password: 'wrong-password' }));
    const w = await geo([f, 'fetch-context', '--source', 'lantmateriet', '--endpoint', `${base}/byggnad/v3`]);
    expect(w.code).toBe(2);
    expect(w.err).toContain('401');
    expect(w.err).not.toContain('wrong-password');
    expect((await geo([f, 'fetch-context', '--source', 'lantmateriet', '--radius', '800'])).err).toContain('500 metres');
  });

  test('fetch-boundary writes the property area under the anchor through the property-line op', async () => {
    account(true);
    const { f } = house(), before = readFileSync(f, 'utf8');
    const dry = await geo([f, 'fetch-boundary', '--endpoint', `${base}/fi`]);
    expect(dry.code).toBe(0);
    expect(readFileSync(f, 'utf8')).toBe(before);
    const r = await geo([f, 'fetch-boundary', '--endpoint', `${base}/fi`, '--default-setback', '4.5', '--write']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    noSecret(r.out);
    const out = JSON.parse(r.out);
    expect(out).toMatchObject({ collection: 'registerenhetsomradesyta', designation: 'EXEMPEL 1:1', placedBy: 'site.geo', mode: 'create', corners: 4 });
    expect(seen.at(-1)!.path).toMatch(/^\/fi\/collections\/registerenhetsomradesyta\/items\?bbox=18\.07\d+,59\.32\d+,18\.07\d+,59\.32\d+&limit=50/);
    expect(seen.at(-1)!.auth).toBe(BASIC);
    const parcel = normalize(HouseDocument.parse(readFileSync(f, 'utf8')).raw()).site.parcel!;
    expect(parcel.outline).toHaveLength(4);
    parcel.outline.forEach((p, i) => { expect(p[0]).toBeCloseTo(OWN[i]![0], 2); expect(p[1]).toBeCloseTo(OWN[i]![1], 2); });
    expect(parcel.imported).toEqual(parcel.outline);
    expect(parcel.setbacks.default).toBe(4.5);
  });

  test('fetch-boundary goes through the survey points when they name their system', async () => {
    account(true);
    // the plan lies on the SWEREF 99 TM grid, its origin at the anchor; the service's area is 0..20 by 0..15 grid metres
    const { f } = house(), text = readFileSync(f, 'utf8').replace('  geo:', `  registration:\n    crs: EPSG:3006\n    controls:\n      - {local: [0, 0], survey: [${E0}, ${N0}]}\n      - {local: [100, 0], survey: [${E0 + 100}, ${N0}]}\n  geo:`);
    writeFileSync(f, text);
    const toLL = converter(systemOf('EPSG:3006')!, systemOf('EPSG:4326')!), grid: P2[] = [[-5, -5], [20, -5], [20, 15], [-5, 15]];
    const saved = PARCELS.features.slice();
    PARCELS.features.splice(0, PARCELS.features.length, { type: 'Feature', id: 'c', properties: {}, geometry: { type: 'Polygon', coordinates: [[...grid, grid[0]!].map(([x, y]) => toLL([E0 + x, N0 + y]))] } } as any);
    try {
      const r = await geo([f, 'fetch-boundary', '--endpoint', `${base}/fi`, '--write']);
      expect(r.err).toBe('');
      expect(JSON.parse(r.out).placedBy).toBe('site.registration');
      const outline = normalize(HouseDocument.parse(readFileSync(f, 'utf8')).raw()).site.parcel!.outline;
      outline.forEach((p, i) => { expect(p[0]).toBeCloseTo(grid[i]![0], 2); expect(p[1]).toBeCloseTo(grid[i]![1], 2); });
    } finally { PARCELS.features.splice(0, PARCELS.features.length, ...saved); }
  });

  test('fetch-boundary is refused on the house with building designs shown on it', async () => {
    account(true);
    const { f } = house(SHOWN_MARK), before = readFileSync(f, 'utf8'), n = seen.length;
    const r = await geo([f, 'fetch-boundary', '--endpoint', `${base}/fi`, '--write']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('designs shown');
    expect(readFileSync(f, 'utf8')).toBe(before);
    expect(seen.length).toBe(n);
  });
});
