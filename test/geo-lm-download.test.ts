// #928: `geo account`, and the buildings of the download product when Byggnad Direkt answers 403, against a fake
// Lantmäteriet on this computer. The GeoPackage is a small made-up one, written here; its columns are those a public
// import script names (docs/map-sources.md). A fictional placement: Stortorget, a public square in Stockholm.
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CRS, latLonToModel, latLonToTm, type SiteGeo } from '../src/core/geo.ts';
import type { P2 } from '../src/core/spec.ts';
import { zipEntries } from '../src/io/archive.ts';
import { gpkgBuildings, wkbPolygons } from '../src/cli/lm-buildings-file.ts';
import { runGeo } from '../src/cli/geo.ts';

const G: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 0, anchor: [0, 0] };
const USER = 'test-user', PASS = 'not-a-real-password-41ab';
const BASIC = 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64');
const [E0, N0] = latLonToTm(G.lat, G.lon, CRS.sweref99tm);

const square = (de: number, dn: number, s: number): P2[] => [[0, 0], [s, 0], [s, s], [0, s], [0, 0]].map(([x, y]) => [E0 + de + x!, N0 + dn + y!]);
/** Well-known binary: a polygon (ISO numbering, `z` adds heights) or several. */
function wkb(polys: P2[][], z = false): Uint8Array {
  const one = (ring: P2[]) => {
    const b = new DataView(new ArrayBuffer(13 + ring.length * (z ? 24 : 16)));
    b.setUint8(0, 1); b.setUint32(1, z ? 1003 : 3, true); b.setUint32(5, 1, true); b.setUint32(9, ring.length, true);
    ring.forEach((p, i) => { const o = 13 + i * (z ? 24 : 16); b.setFloat64(o, p[0], true); b.setFloat64(o + 8, p[1], true); if (z) b.setFloat64(o + 16, 12, true); });
    return new Uint8Array(b.buffer);
  };
  if (polys.length === 1) return one(polys[0]!);
  const head = new DataView(new ArrayBuffer(9));
  head.setUint8(0, 1); head.setUint32(1, z ? 1006 : 6, true); head.setUint32(5, polys.length, true);
  return new Uint8Array(Buffer.concat([new Uint8Array(head.buffer), ...polys.map(one)]));
}
/** The GeoPackage shape: header with the box, then the binary. */
function shape(polys: P2[][], z = false, body = wkb(polys, z)): Uint8Array {
  const all = polys.flat(), h = new DataView(new ArrayBuffer(40));
  h.setUint8(0, 0x47); h.setUint8(1, 0x50); h.setUint8(3, 0b11); h.setInt32(4, 3006, true);
  [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))].forEach((v, i) => h.setFloat64(8 + i * 8, v, true));
  return new Uint8Array(Buffer.concat([new Uint8Array(h.buffer), body]));
}
type Row = [id: string, purpose: string, main: string, shape: Uint8Array];
const ROWS: Row[] = [
  ['own', 'Bostad;Småhus friliggande', 'Ja', shape([square(2, 2, 8)])],                             // on the plot
  ['next', 'Bostad;Småhus friliggande', 'Ja', shape([square(30, 0, 10)], true)],
  ['two', 'Komplementbyggnad', 'Nej', shape([square(-60, 20, 6), square(-50, 20, 6)])],
  ['far', 'Bostad;Flerfamiljshus', 'Ja', shape([square(400, 0, 20)])],
  ['corner', 'Verksamhet', 'Nej', shape([square(140, 140, 10)])],                                   // in the box, not in the circle
  ['curve', 'Bostad', 'Ja', shape([square(20, 40, 5)], false, new Uint8Array([1, 10, 0, 0, 0, 0, 0, 0, 0]))],   // a curved polygon
];
function gpkg(rows: Row[], table = 'byggnad'): string {
  const file = join(mkdtempSync(join(tmpdir(), 'gpkg-')), 'b.gpkg'), db = new Database(file);
  db.run('CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT, srs_id INTEGER PRIMARY KEY, organization TEXT, organization_coordsys_id INTEGER, definition TEXT)');
  db.run("INSERT INTO gpkg_spatial_ref_sys VALUES ('SWEREF99 TM', 3006, 'EPSG', 3006, '')");
  db.run('CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT)');
  db.run('CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER)');
  for (const [t, kind] of [[table, 'MULTIPOLYGON'], ['anlaggningsomrade', 'MULTIPOLYGON'], ['byggnadsanlaggningslinje', 'LINESTRING']]) {
    db.run(`INSERT INTO gpkg_contents VALUES ('${t}', 'features')`);
    db.run(`INSERT INTO gpkg_geometry_columns VALUES ('${t}', 'geom', '${kind}', 3006)`);
  }
  db.run(`CREATE TABLE "${table}" (fid INTEGER PRIMARY KEY, objektidentitet TEXT, andamal1 TEXT, huvudbyggnad TEXT, geom BLOB)`);
  for (const r of rows) db.query(`INSERT INTO "${table}" (objektidentitet, andamal1, huvudbyggnad, geom) VALUES (?, ?, ?, ?)`).run(...r);
  db.close();
  return file;
}

const seen: { path: string; auth: string | null; range: string | null; body: string }[] = [];
/** what each product answers in a test; 200 unless said */
let says: Record<string, number> = {};
let server: ReturnType<typeof Bun.serve>, base = '', conf = '', oldConf: string | undefined, zip: Uint8Array;
beforeAll(async () => {
  zip = await zipEntries([['read me.txt', new TextEncoder().encode('x')], ['byggnad_kn0000.gpkg', readFileSync(gpkg(ROWS))]]);
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
    const u = new URL(req.url), p = u.pathname, authorized = req.headers.get('authorization') === BASIC;
    seen.push({ path: p + u.search, auth: req.headers.get('authorization'), range: req.headers.get('range'), body: await req.text() });
    const answer = (product: string, ok: () => Response) => !authorized ? new Response(`denied for ${req.headers.get('authorization')}`, { status: 401 })
      : says[product] ? new Response(`trace ${req.headers.get('authorization')}`, { status: says[product] }) : ok();
    if (p === '/distribution/produkter/byggnad/v3/referens/geometri') return answer('buildings', () => Response.json([]));
    if (p === '/ogc-features/v1/fastighetsindelning/collections') return Response.json({ collections: [{ id: 'registerenhetsomradesyta' }] });   // open to anyone
    if (p.endsWith('/registerenhetsomradesyta/items')) return answer('parcels', () => Response.json({ features: [] }));
    if (p === '/tiles') return answer('tiles', () => new Response(new Uint8Array(4), { headers: { 'content-type': 'image/jpeg' } }));
    const item = (id: string, file: string, collection: string) => ({ id, collection, properties: { updated: '2026-12-20T01:00:00Z' }, assets: { data: { href: `${base}/dl/${file}` } } });
    if (p === '/stac-vektor/v1/search') return Response.json({ features: [u.searchParams.get('collections') === 'byggnader' ? item('0000', 'byggnad_kn0000.zip', 'byggnader') : item('0000', 'fastighet_kn0000.zip', 'fastighetsindelning')] });
    if (p === '/stac-hojd/v1/search') return Response.json({ features: [item('h', 'height.tif', 'dtm-cog')] });
    if (p === '/stac-bild/v1/search') return Response.json({ features: [item('dsm', 'dsm.tif', 'orto-dsm-cog'), item('o', 'photo.tif', 'orto-x1-2025')] });
    if (p === '/dl/byggnad_kn0000.zip') return answer('building files', () => new Response(zip as BodyInit));
    if (p.startsWith('/dl/')) return answer(p.slice(4), () => new Response('x', { status: 206 }));
    return new Response('not found', { status: 404 });
  } });
  base = `http://127.0.0.1:${server.port}`;
  oldConf = process.env.HOME_STUDIO_CONFIG;
  conf = mkdtempSync(join(tmpdir(), 'lm-conf-'));
  process.env.HOME_STUDIO_CONFIG = conf;
});
afterAll(() => { server.stop(true); if (oldConf === undefined) delete process.env.HOME_STUDIO_CONFIG; else process.env.HOME_STUDIO_CONFIG = oldConf; });

const account = (password: string | null) => writeFileSync(join(conf, 'lantmateriet.json'), password === null ? '{}' : JSON.stringify({ username: USER, password, url: `${base}/tiles?z={z}` }));
const house = () => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-lmd-')), f = join(dir, 'h.yaml');
  writeFileSync(f, `house: T\nsite:\n  plot: [-10, -10, 20, 15]\n  geo: {lat: ${G.lat}, lon: ${G.lon}, north_deg: 0}\nfloors:\n  - id: g\n    z: 0\n    walls: [{from: [0, 0], to: [4, 0], outer: true}]\n`);
  return { dir, f };
};
async function geo(args: string[]) {
  const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
  console.log = (x: string) => void out.push(String(x)); console.error = (x: string) => void err.push(String(x));
  try { return { code: await runGeo(args, { timeoutMs: 5000 }), out: out.join('\n'), err: err.join('\n') }; } finally { console.log = log; console.error = error; }
}
const noSecret = (s: string) => { expect(s).not.toContain(PASS); expect(s).not.toContain(BASIC.slice(6)); };
const states = (out: string) => Object.fromEntries(JSON.parse(out).products.map((p: any) => [p.product, p.state]));

describe('geo account', () => {
  test('without an account it asks nothing and says how to get one', async () => {
    account(null);
    const n = seen.length, r = await geo(['account', '--endpoint', base]);
    expect(r.code).toBe(0);
    expect(seen.length).toBe(n);
    const j = JSON.parse(r.out);
    expect(j).toMatchObject({ account: false, sent: null, answers: [] });
    expect(j.next).toContain('Geotorget');
    expect(j.products.every((p: any) => p.state === 'not asked' && p.command)).toBe(true);
  });

  test('says which direct services and downloads answer and which are not ordered, sending nothing of a house', async () => {
    account(PASS);
    says = { buildings: 403, 'photo.tif': 401 };
    const n = seen.length, r = await geo(['account', '--endpoint', base]);
    expect(r.code).toBe(0);
    expect(states(r.out)).toEqual({ 'Byggnad Direkt': 'not ordered', 'Fastighetsindelning Direkt': 'answers', 'Ortofoto Visning': 'answers', 'Byggnad Nedladdning, vektor': 'answers',
      'Fastighetsindelning Nedladdning, vektor': 'answers', 'Markhöjdmodell Nedladdning': 'answers', 'Ortofoto Nedladdning': 'not ordered' });
    expect(JSON.parse(r.out).notOrdered).toEqual(['Byggnad Direkt', 'Ortofoto Nedladdning']);
    noSecret(r.out + r.err);
    const asked = seen.slice(n);
    // the open catalogues are asked without the account, the files for one byte with it, and never the surface model's photos
    expect(asked.filter((s) => s.path.includes('/search')).every((s) => s.auth === null)).toBe(true);
    expect(asked.filter((s) => s.path.startsWith('/dl/')).every((s) => s.auth === BASIC && s.range === 'bytes=0-0')).toBe(true);
    expect(asked.some((s) => s.path.includes('dsm.tif'))).toBe(false);
  });

  test('a wrong password is said as that, not as products to order', async () => {
    account('wrong-password');
    says = {};
    const r = await geo(['account', '--endpoint', base]), j = JSON.parse(r.out);
    expect(j.answers).toEqual([]);
    expect(j.notOrdered).toEqual([]);
    expect(j.next).toContain('check the username and password');
    expect(r.out + r.err).not.toContain('wrong-password');
  });

  test('a house may be named; it is not read', async () => {
    account(null);
    expect((await geo([join(tmpdir(), 'no-such-house.yaml'), 'account', '--endpoint', base])).code).toBe(0);
  });
});

describe('the buildings file', () => {
  test('outlines near the house, with purpose and id; heights in the shape are skipped, curves are counted', () => {
    const r = gpkgBuildings(gpkg(ROWS), G, 150);
    expect(r.features.map((f) => f.properties.lm_id)).toEqual(['own', 'next', 'two']);
    expect(r.unread).toBe(1);
    expect(r.features[1]!.properties).toEqual({ lm_id: 'next', building: 'Bostad: Småhus friliggande', main: true });
    expect(r.features[2]!.geometry.type).toBe('MultiPolygon');
    const [x, y] = (r.features[1]!.geometry.coordinates as number[][][])[0]!.map(([lon, lat]) => latLonToModel(G, lat!, lon!))[0]!;
    expect(Math.hypot(x, y)).toBeCloseTo(30, 1);
  });

  test('a file that looks otherwise is refused with what it holds, a damaged shape throws', () => {
    expect(() => gpkgBuildings(gpkg([], 'hus'), G, 150)).toThrow(/hus \(MULTIPOLYGON\)/);
    const f = join(mkdtempSync(join(tmpdir(), 'gpkg-')), 'x.gpkg');
    new Database(f).run('CREATE TABLE a (b)');
    expect(() => gpkgBuildings(f, G, 150)).toThrow('not a GeoPackage');
    expect(() => wkbPolygons(wkb([square(0, 0, 5)]).subarray(0, 40))).toThrow();
  });

  test('fetch-context uses it when Byggnad Direkt answers 403, and says so', async () => {
    account(PASS);
    says = { buildings: 403 };
    const { dir, f } = house(), n = seen.length;
    const args = [f, 'fetch-context', '--source', 'lantmateriet', '--endpoint', `${base}/distribution/produkter/byggnad/v3`, '--catalogue', `${base}/stac-vektor/v1`];
    const r = await geo([...args, '--write']);
    expect(r.err).toMatch(/answered 403.*\n?.*Sends the box 150 m round the house's place/s);
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    expect(j).toMatchObject({ source: 'lantmateriet', product: 'download', buildings: 2, ownLeftOut: 1, attribution: '© Lantmäteriet', files: [{ name: 'byggnad_kn0000.zip', updated: '2026-12-20' }] });
    expect(j.note).toContain('answered 403');
    expect(j.warnings.join()).toContain('curves');
    noSecret(r.out + r.err);
    const gj = JSON.parse(readFileSync(join(dir, 'h.context.geojson'), 'utf8'));
    expect(gj).toMatchObject({ source: 'Lantmäteriet, Byggnad Nedladdning, vektor', radius: 150, attribution: '© Lantmäteriet' });
    expect(readFileSync(f, 'utf8')).toContain('context: h.context.geojson');
    expect(seen.slice(n).find((s) => s.path.includes('/search'))!.path).toMatch(/collections=byggnader&bbox=18\.06\d+,59\.32\d+,18\.07\d+,59\.32\d+&limit=100$/);
  });

  test('--product direct does not fall back, and a download that is not ordered is said', async () => {
    account(PASS);
    const { dir, f } = house(), args = [f, 'fetch-context', '--source', 'lantmateriet', '--endpoint', `${base}/distribution/produkter/byggnad/v3`, '--catalogue', `${base}/stac-vektor/v1`];
    says = { buildings: 403 };
    const direct = await geo([...args, '--product', 'direct']);
    expect(direct.code).toBe(2);
    expect(direct.err).toContain('"Byggnad Direkt"');
    says = { buildings: 403, 'building files': 403 };
    const both = await geo(args);
    expect(both.code).toBe(2);
    expect(both.err).toContain('"Byggnad Nedladdning, vektor"');
    noSecret(both.err);
    expect(existsSync(join(dir, 'h.context.geojson'))).toBe(false);
    // another failure is not an order that is missing: no fallback
    says = { buildings: 500 };
    expect((await geo(args)).err).toContain('answered 500');
    says = {};
    const n = seen.length, asked = await geo([...args, '--product', 'download']);
    expect(JSON.parse(asked.out)).toMatchObject({ product: 'download', buildings: 2 });
    expect(seen.slice(n).some((s) => s.path.includes('referens'))).toBe(false);
  });
});
