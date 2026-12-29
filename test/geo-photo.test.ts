// #929: `geo fetch-photo` against a fake picture catalogue on this computer, in the shape of Lantmäteriet's. The photos
// are small made-up GeoTIFFs with a red square at a known place. A fictional placement: Stortorget, a public square in
// Stockholm, with the model turned 30 degrees.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CRS, latLonToModel, latLonToTm, tmToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { toImage } from '../src/core/underlay.ts';
import { runGeo } from '../src/cli/geo.ts';
import { cogHeader, readPictureWindow } from '../src/io/cog-window.ts';
import { imageSize } from '../src/io/asset-inventory.ts';
import { MANIFEST, PROJECT_FORMAT } from '../src/io/project-format.ts';
import { choosePhoto, leavesOn, photosIn, pixelFor } from '../src/io/photo-sources.ts';
import { jpegPixels, photoTiff, pixelAt } from './aerial-helpers.ts';

const G: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 30, anchor: [3, 4] };
const USER = 'test-user', PASS = 'not-a-real-password-d20f';
const BASIC = 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64');
const [E0, N0] = latLonToTm(G.lat, G.lon, CRS.sweref99tm);
/** The red square's middle, and its half side. */
const RED = [E0 + 12, N0 - 7] as const, HALF = 2;
const ground = (e: number, n: number) => (Math.abs(e - RED[0]) < HALF && Math.abs(n - RED[1]) < HALF ? [220, 30, 30, 9] : [60, 140, 70, 200]);
// two files that meet 5 m east of the house's place
const W = Math.floor(E0) - 95, N = Math.floor(N0) + 60;
const LEFT = photoTiff({ width: 500, height: 600, west: W, north: N, pixel: 0.2, at: ground });
const RIGHT = photoTiff({ width: 500, height: 600, west: W + 100, north: N, pixel: 0.2, at: ground, compression: 8 });
const GREY = photoTiff({ width: 400, height: 240, west: W, north: N, pixel: 0.5, bands: 1, compression: 1, predictor: 1, at: () => [128] });

const seen: { path: string; auth: string | null; range: string | null }[] = [];
let server: ReturnType<typeof Bun.serve>, base = '', conf = '', oldConf: string | undefined, refuse = false;
const item = (id: string, collection: string, datetime: string, file: string, box: number[], extra: Record<string, unknown> = {}) => ({ type: 'Feature', id, collection,
  properties: { flygar: Number(datetime.slice(0, 4)), datetime, spektraltyp: 'rgbi', upplosning: 0.2, 'proj:code': 'EPSG:3006', 'proj:bbox': box, ...extra }, assets: { data: { href: `${base}/dl/${file}` }, thumbnail: { href: `${base}/dl/t.jpg` } } });
const items = () => {
  const l = [W, N - 120, W + 100, N], r = [W + 100, N - 120, W + 200, N], all = [W, N - 120, W + 200, N];
  return [
    item('old', 'orto-historiska-1940-1959', '1950-01-01T00:00:00Z', 'grey.tif', all, { spektraltyp: 'pan', upplosning: 0.5 }),
    item('s-l', 'orto-x1-2023', '2023-04-18T09:00:00Z', 'left.tif', l), item('s-r', 'orto-x1-2023', '2023-04-18T09:01:00Z', 'right.tif', r),
    item('j-l', 'orto-x1-2025', '2025-07-03T09:00:00Z', 'left.tif', l), item('j-r', 'orto-x1-2025', '2025-07-03T09:01:00Z', 'right.tif', r),
    item('ir', 'orto-x1-2017', '2017-07-06T09:00:00Z', 'left.tif', all, { spektraltyp: 'cir' }),
    item('half', 'orto-x1-2026', '2026-07-06T09:00:00Z', 'left.tif', l),
    item('jpg', 'orto-x1-2021', '2021-07-06T09:00:00Z', 'jpeg.tif', all),
    item('dsm', 'orto-dsm-cog', '2026-07-06T00:00:00Z', 'left.tif', all),
  ];
};
beforeAll(() => {
  const jpeg = photoTiff({ width: 256, height: 256, west: W, north: N, pixel: 1, compression: 7, predictor: 1, at: ground });
  const files: Record<string, Uint8Array> = { 'left.tif': LEFT, 'right.tif': RIGHT, 'grey.tif': GREY, 'jpeg.tif': jpeg };
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const u = new URL(req.url);
    seen.push({ path: u.pathname + u.search, auth: req.headers.get('authorization'), range: req.headers.get('range') });
    if (u.pathname === '/bild/search') return Response.json({ type: 'FeatureCollection', features: items() });
    const f = files[u.pathname.replace('/dl/', '')];
    if (!f) return new Response('not found', { status: 404 });
    if (req.headers.get('authorization') !== BASIC || refuse) return new Response(`denied ${req.headers.get('authorization')}`, { status: refuse ? 403 : 401 });
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get('range') ?? '')!;
    return new Response(f.subarray(Number(m[1]), Number(m[2]) + 1) as BodyInit, { status: 206 });
  } });
  base = `http://127.0.0.1:${server.port}`;
  oldConf = process.env.HOME_STUDIO_CONFIG;
  conf = mkdtempSync(join(tmpdir(), 'lm-conf-'));
  process.env.HOME_STUDIO_CONFIG = conf;
});
afterAll(() => { server.stop(true); if (oldConf === undefined) delete process.env.HOME_STUDIO_CONFIG; else process.env.HOME_STUDIO_CONFIG = oldConf; });

const account = (on: boolean) => writeFileSync(join(conf, 'lantmateriet.json'), on ? JSON.stringify({ username: USER, password: PASS }) : '{}');
const house = (extra = '') => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-photo-')), f = join(dir, 'h.yaml');
  writeFileSync(f, `house: T   # a comment that stays\nsite:\n  plot: [-10, -10, 20, 15]\n  geo: {lat: ${G.lat}, lon: ${G.lon}, north_deg: 30, anchor: [3, 4]}\nfloors:\n  - id: cellar\n    z: -2.4\n    walls: [{from: [0, 0], to: [4, 0], outer: true}]\n  - id: g\n    z: 0\n${extra}    walls: [{from: [0, 0], to: [4, 0], outer: true}]\n`);
  return { dir, f };
};
async function geo(args: string[]) {
  const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
  console.log = (x: string) => void out.push(String(x)); console.error = (x: string) => void err.push(String(x));
  try { return { code: await runGeo([...args, '--endpoint', `${base}/bild`], { timeoutMs: 5000 }), out: out.join('\n'), err: err.join('\n') }; } finally { console.log = log; console.error = error; }
}
const noSecret = (s: string) => { expect(s).not.toContain(PASS); expect(s).not.toContain(BASIC.slice(6)); };

describe('the photos', () => {
  test('leaves are guessed from the date and how far north it is', () => {
    expect(leavesOn('2023-04-18', 59.3)).toBe('off');
    expect(leavesOn('2023-05-09', 59.3)).toBe('soon');
    expect(leavesOn('2023-07-03', 59.3)).toBe('on');
    expect(leavesOn('2023-05-28', 56)).toBe('on');
    expect(leavesOn('2023-05-20', 67)).toBe('off');
    expect(leavesOn('2023-11-20', 56)).toBe('off');
  });

  test('files of one collection are one photo; infrared and the surface model\'s are left out', () => {
    const box: [number, number, number, number] = [E0 - 20, N0 - 20, E0 + 20, N0 + 20], all = photosIn(items(), box, 59.3, 'http://x');
    expect(all.map((p) => [p.collection, p.tiles.length, p.covers === 1])).toEqual([['orto-x1-2026', 1, false], ['orto-x1-2025', 2, true], ['orto-x1-2023', 2, true], ['orto-x1-2021', 1, true], ['orto-historiska-1940-1959', 1, true]]);
    expect(all.at(-1)).toMatchObject({ colour: false, leaves: 'unknown', year: 1950 });
    expect(all.at(-1)!.date).toBeUndefined();
    expect(choosePhoto(all, {})!.photo.collection).toBe('orto-x1-2025');            // the newest that covers the box
    expect(choosePhoto(all, { leaves: 'off' })!.photo.collection).toBe('orto-x1-2023');
    expect(choosePhoto(all, { year: 2026 })!.warnings.join()).toContain('covers about');
    expect(choosePhoto(all, { year: 1999 })).toBeNull();
  });

  test('a picture is never larger than its limits', () => {
    expect(pixelFor(50, 40, 0.16)).toBe(0.16);
    const p = pixelFor(1000, 900, 0.16);
    expect((1000 / p) * (900 / p)).toBeLessThanOrEqual(12_000_001);
    expect(pixelFor(1000, 5, 0.16)).toBeCloseTo(1000 / 4096, 6);
  });

  test('a window of four bands: LZW with differencing, the same as uncompressed', async () => {
    const read = async (b: Uint8Array) => { const range = async (s: number, e: number) => b.subarray(s, e); const h = await cogHeader(range, 4); return (await readPictureWindow(range, h, [E0 - 30, N0 - 20, E0 - 5, N0], 1e6))!; };
    const at = (x: number, y: number) => [Math.floor(x * 5) & 255, Math.floor(y * 5) & 255, 7, 9], shape = { width: 300, height: 300, west: W + 40, north: N, pixel: 0.2, at };
    const a = await read(photoTiff(shape)), b = await read(photoTiff({ ...shape, compression: 1, predictor: 1 }));
    expect(a.samples).toBe(4);
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true);
    expect([...a.data.subarray(0, 4)]).toEqual(at(a.west, a.north));
    await expect(cogHeader(async (s, e) => LEFT.subarray(s, e))).rejects.toThrow('one sample per pixel');          // heights stay strict
  });
});

describe('geo fetch-photo', () => {
  test('a dry run sends and writes nothing, and says what would be', async () => {
    account(false);
    const { dir, f } = house(), before = readFileSync(f, 'utf8'), n = seen.length, r = await geo([f, 'fetch-photo']);
    expect(r.code).toBe(0);
    expect(seen.length).toBe(n);
    const j = JSON.parse(r.out);
    expect(j).toMatchObject({ dryRun: true, sent: null, wouldWrite: { file: 'references/aerial-photo.jpg', house: expect.stringContaining('floors.g.underlay') }, areaMetres: [50, 45], attribution: '© Lantmäteriet' });
    expect(j.wouldSend.box).toHaveLength(4);
    expect(readFileSync(f, 'utf8')).toBe(before);
    expect(existsSync(join(dir, 'references'))).toBe(false);
  });

  test('--list sends only the box, without the account', async () => {
    account(true);
    const { f } = house(), n = seen.length, r = await geo([f, 'fetch-photo', '--list', '--leaves', 'off']);
    expect(r.err).toMatch(/^Sends the box round the plot/);
    const j = JSON.parse(r.out), asked = seen.slice(n);
    expect(j.photos).toHaveLength(5);
    expect(j.wouldTake).toMatchObject({ date: '2023-04-18', leaves: 'off', metresPerPixel: 0.2 });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.auth).toBeNull();
    expect(asked[0]!.path).toMatch(/^\/bild\/search\?bbox=18\.0\d+,59\.3\d+,18\.0\d+,59\.3\d+&limit=100$/);
  });

  test('--write: two files joined, turned into the model\'s frame and placed so that what is on it lies where it stands', async () => {
    account(true);
    const { dir, f } = house(), n = seen.length, r = await geo([f, 'fetch-photo', '--write']);
    expect(r.err).not.toContain('Error');
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    expect(j).toMatchObject({ file: 'references/aerial-photo.jpg', floor: 'g', pixels: [250, 225], metresPerPixel: 0.2, tiles: ['j-l', 'j-r'], took: { date: '2025-07-03', leaves: 'on' }, placedBy: 'site.geo' });
    noSecret(r.out + r.err);
    const asked = seen.slice(n);
    expect(asked[0]!.auth).toBeNull();
    expect(asked.slice(1).every((s) => s.auth === BASIC && s.range)).toBe(true);
    const text = readFileSync(f, 'utf8'), u = normalize(HouseDocument.parse(text).raw()).floors.find((x) => x.id === 'g')!.underlay!;
    expect(text).toContain('# a comment that stays');
    expect(u).toMatchObject({ image: 'references/aerial-photo.jpg', at: [5, 2.5], width: 50, rot: 0, locked: true });
    expect(u.credit).toBe('© Lantmäteriet, ortofoto 2025-07-03 (CC BY 4.0), cut and turned');
    const jpeg = readFileSync(join(dir, u.image));
    expect(imageSize(jpeg)).toEqual({ width: 250, height: 225 });
    const pixels = await jpegPixels(jpeg);
    /** the colour where a place in SWEREF 99 TM is on the plan */
    const at = (e: number, no: number) => { const [la, lo] = tmToLatLon(e, no, CRS.sweref99tm), q = toImage(u, 225 / 250, latLonToModel(G, la, lo)); return pixelAt(pixels, q[0] * 250, q[1] * 225); };
    const red = (p: number[]) => p[0]! > 150 && p[1]! < 90;
    // inside the square's corners by 0.4 m, outside them by 0.4 m
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      expect(red(at(RED[0] + sx * (HALF - 0.4), RED[1] + sy * (HALF - 0.4)))).toBe(true);
      expect(red(at(RED[0] + sx * (HALF + 0.4), RED[1] + sy * (HALF + 0.4)))).toBe(false);
    }
    // no white seam where the two files meet
    for (let d = -1; d <= 1; d += 0.2) expect(at(W + 100 + d, N0 + 3)[0]!).toBeLessThan(100);
    // again needs --replace, and the operation says the same as --write did
    const again = await geo([f, 'fetch-photo', '--leaves', 'off', '--write']);
    expect(again.err).toContain('--replace');
    expect(j.operation).toMatchObject({ op: 'underlay.set', floor: 'g', width: 50 });
    const other = await geo([f, 'fetch-photo', '--leaves', 'off', '--write', '--replace']);
    expect(JSON.parse(other.out)).toMatchObject({ file: 'references/aerial-photo-leaves-off.jpg', took: { date: '2023-04-18' } });
  });

  test('a project folder keeps it under assets, an old grey photo is taken when asked for', async () => {
    account(true);
    const { dir, f } = house();
    writeFileSync(join(dir, MANIFEST), JSON.stringify({ format: PROJECT_FORMAT, version: 1, id: 'x', name: 'T', house: 'h.yaml' }));
    const j = JSON.parse((await geo([f, 'fetch-photo', '--year', '1950', '--write'])).out);
    expect(j).toMatchObject({ file: 'assets/references/aerial-photo-1950.jpg', took: { colour: false, date: '1950', leaves: 'unknown' }, metresPerPixel: 0.5 });
    expect(pixelAt(await jpegPixels(readFileSync(join(dir, j.file))), 40, 40)[0]).toBeWithin(120, 136);
  });

  test('refusals: no account, not ordered, a packing that is not read, a box too large, a path outside', async () => {
    const { dir, f } = house();
    account(false);
    const n = seen.length, none = await geo([f, 'fetch-photo', '--write']);
    expect(none.err).toContain('Ortofoto Nedladdning');
    expect(seen.length).toBe(n);
    account(true);
    refuse = true;
    const no = await geo([f, 'fetch-photo', '--write']);
    refuse = false;
    expect(no.code).toBe(2);
    expect(no.err).toContain('"Ortofoto Nedladdning"');
    noSecret(no.err);
    expect((await geo([f, 'fetch-photo', '--year', '2021', '--write'])).err).toMatch(/not JPEG.*--year/);
    expect((await geo([f, 'fetch-photo', '--year', '1999', '--write'])).err).toMatch(/no photo from 1999: there are 2026-07-06/);
    expect((await geo([f, 'fetch-photo', '--out', join(dir, '..', 'x.jpg')])).err).toContain('--out');
    writeFileSync(f, readFileSync(f, 'utf8').replace('[-10, -10, 20, 15]', '[-900, -900, 900, 900]'));
    expect((await geo([f, 'fetch-photo', '--year', '2023', '--write'])).err).toContain('too large');
    expect(existsSync(join(dir, 'references'))).toBe(false);
  });
});
