// #727: `geo fetch-heights` against a fake Lantmäteriet STAC API and a fake Copernicus bucket on this computer. The
// tiles are small synthetic cloud-optimized GeoTIFFs (tiled, Deflate, floating-point predictor) whose heights are a
// plane, so every cut-out height can be checked. A fictional placement: Stortorget, a public square in Stockholm.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { CRS, latLonToTm, tmToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { cogHeader, readWindow } from '../src/io/cog-window.ts';
import { copernicusTile, copernicusTiles, copernicusUrl, stacTiles } from '../src/io/elevation-sources.ts';
import { parseGeoTiff } from '../src/io/terrain-tiff.ts';
import { runGeo } from '../src/cli/geo.ts';
import { editHouse } from '../src/cli/edit.ts';
import { createHash } from 'node:crypto';

const G: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 0, anchor: [0, 0] };
const USER = 'test-user', PASS = 'not-a-real-password-9c1e';
const BASIC = 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64');
const [E0, N0] = latLonToTm(G.lat, G.lon, CRS.sweref99tm);
/** The fake ground: rises 5 cm a metre east and 2 cm a metre north, 20 m above the sea at the anchor. */
const plane = (e: number, n: number) => 20 + 0.05 * (e - E0) + 0.02 * (n - N0);
const lonLatPlane = (lon: number, lat: number) => 15 + 100 * (lon - 18) + 50 * (lat - 59);
/** Under 0.3 mm of noise in the files, so that they do not pack to almost nothing, as real heights do not. */
const noise = (x: number, y: number) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 0.0003;

/** A tiled GeoTIFF: float32, Deflate with the floating-point predictor, `tile`-pixel tiles, the tags first as a COG has them. */
function cog(o: { width: number; height: number; tile: number; west: number; north: number; dx: number; dy: number; geographic?: boolean; epsg?: number; at: (x: number, y: number) => number }): Uint8Array {
  const { width, height, tile } = o, across = Math.ceil(width / tile), down = Math.ceil(height / tile);
  const blocks: Uint8Array[] = [];
  for (let ty = 0; ty < down; ty++) for (let tx = 0; tx < across; tx++) {
    const raw = new Uint8Array(tile * tile * 4), row = tile * 4, f = new DataView(new ArrayBuffer(4));
    for (let r = 0; r < tile; r++) {
      const bytes = new Uint8Array(row);
      for (let c = 0; c < tile; c++) {
        const px = tx * tile + c, py = ty * tile + r;
        f.setFloat32(0, px < width && py < height ? o.at(o.west + (px + 0.5) * o.dx, o.north - (py + 0.5) * o.dy) + noise(px, py) : NaN);   // big-endian, as the predictor wants
        for (let b = 0; b < 4; b++) bytes[b * tile + c] = f.getUint8(b);
      }
      for (let i = row - 1; i > 0; i--) bytes[i] = (bytes[i]! - bytes[i - 1]!) & 255;
      raw.set(bytes, r * row);
    }
    blocks.push(new Uint8Array(deflateSync(raw)));
  }
  const keys = o.geographic ? [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326] : [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, o.epsg ?? 3006, 3076, 0, 1, 9001];
  const n = blocks.length;
  const tags: [number, number, number[]][] = [[256, 4, [width]], [257, 4, [height]], [258, 3, [32]], [259, 3, [8]], [262, 3, [1]], [277, 3, [1]], [284, 3, [1]], [317, 3, [3]],
    [322, 3, [tile]], [323, 3, [tile]], [324, 4, Array(n).fill(0)], [325, 4, blocks.map((b) => b.length)], [339, 3, [3]],
    [33550, 12, [o.dx, o.dy, 0]], [33922, 12, [0, 0, 0, o.west, o.north, 0]], [34735, 3, keys]];
  const size = (t: number) => (t === 3 ? 2 : t === 4 ? 4 : 8);
  let extra = 8 + 2 + tags.length * 12 + 4;
  const at = tags.map(([, t, v]) => { const b = v.length * size(t); if (b <= 4) return -1; const a = extra; extra += b; return a; });
  let dataAt = extra;
  const offsets = blocks.map((b) => { const a = dataAt; dataAt += b.length; return a; });
  tags[10]![2] = offsets;
  const out = new Uint8Array(dataAt), v = new DataView(out.buffer);
  out[0] = out[1] = 73; v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, tags.length, true);
  const put = (p: number, t: number, x: number) => (t === 3 ? v.setUint16(p, x, true) : t === 4 ? v.setUint32(p, x, true) : v.setFloat64(p, x, true));
  tags.forEach(([tag, t, vals], i) => {
    const e = 10 + i * 12;
    v.setUint16(e, tag, true); v.setUint16(e + 2, t, true); v.setUint32(e + 4, vals.length, true);
    if (at[i]! < 0) vals.forEach((x, k) => put(e + 8 + k * size(t), t, x)); else { v.setUint32(e + 8, at[i]!, true); vals.forEach((x, k) => put(at[i]! + k * size(t), t, x)); }
  });
  blocks.forEach((b, i) => out.set(b, offsets[i]!));
  return out;
}

// two Lantmäteriet tiles side by side, 256 x 384 m each, the anchor near their seam
const EA = Math.floor(E0) - 256, NA = Math.floor(N0) + 192;
const TILE_A = cog({ width: 256, height: 384, tile: 64, west: EA, north: NA, dx: 1, dy: 1, at: plane });
const TILE_B = cog({ width: 256, height: 384, tile: 64, west: EA + 256, north: NA, dx: 1, dy: 1, at: plane });
// a part of Copernicus' tile N59 E018: 1.5" east-west and 1" north-south, as the tiles at 50°-60° are
const COP_TILE = 'Copernicus_DSM_COG_10_N59_00_E018_00_DEM';
const COP = cog({ width: 480, height: 360, tile: 128, west: 18, north: 59.4, dx: 1.5 / 3600, dy: 1 / 3600, geographic: true, at: lonLatPlane });

const seen: { path: string; auth: string | null; range: string | null; sent: number }[] = [];
let server: ReturnType<typeof Bun.serve>, base = '', conf = '', oldConf: string | undefined;
const ranged = (req: Request, bytes: Uint8Array, path: string) => {
  const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get('range') ?? '');
  if (!m) { seen.at(-1)!.sent = bytes.length; return new Response(bytes as BodyInit, { headers: { 'content-type': 'image/tiff' } }); }
  const s = Number(m[1]), e = Math.min(Number(m[2]), bytes.length - 1), part = bytes.subarray(s, e + 1);
  seen.at(-1)!.sent = part.length;
  return new Response(part as BodyInit, { status: 206, headers: { 'content-range': `bytes ${s}-${e}/${bytes.length}`, 'content-type': 'image/tiff', 'x-path': path } });
};
beforeAll(() => {
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const u = new URL(req.url);
    seen.push({ path: u.pathname + u.search, auth: req.headers.get('authorization'), range: req.headers.get('range'), sent: 0 });
    if (u.pathname.startsWith('/cop/')) {
      if (u.pathname === `/cop/${COP_TILE}/${COP_TILE}.tif`) return ranged(req, COP, u.pathname);
      return new Response('<Error>NoSuchKey</Error>', { status: 404 });
    }
    if (u.pathname === `/whole/${COP_TILE}/${COP_TILE}.tif`) { seen.at(-1)!.sent = COP.length; return new Response(COP as BodyInit); }   // a server that sends no parts
    if (req.headers.get('authorization') !== BASIC) return new Response(`denied for ${req.headers.get('authorization')}`, { status: 401 });
    if (u.pathname === '/broken/search') return new Response(`trace: ${req.headers.get('authorization')}`, { status: 500 });
    if (u.pathname === '/stac/search') {
      const item = (id: string) => ({ type: 'Feature', stac_version: '1.1.0', id, collection: 'dtm-cog', properties: { 'proj:code': 'EPSG:5845' },
        assets: { data: { href: `${base}/dl/m${id}.tif`, type: 'image/tiff; application=geotiff; profile=cloud-optimized' }, thumbnail: { href: `${base}/dl/m${id}.png`, type: 'image/png' } } });
      return Response.json({ type: 'FeatureCollection', features: [item('a'), item('b')] });
    }
    if (u.pathname === '/dl/ma.tif') return ranged(req, TILE_A, u.pathname);
    if (u.pathname === '/dl/mb.tif') return ranged(req, TILE_B, u.pathname);
    return new Response('not found', { status: 404 });
  } });
  base = `http://127.0.0.1:${server.port}`;
  oldConf = process.env.HOME_STUDIO_CONFIG;
  conf = mkdtempSync(join(tmpdir(), 'lm-conf-'));
  process.env.HOME_STUDIO_CONFIG = conf;
});
afterAll(() => { server.stop(true); if (oldConf === undefined) delete process.env.HOME_STUDIO_CONFIG; else process.env.HOME_STUDIO_CONFIG = oldConf; });

const revisionOf = (text: string) => createHash('sha256').update(text).digest('base64url');
const account = (on: boolean) => writeFileSync(join(conf, 'lantmateriet.json'), on ? JSON.stringify({ username: USER, password: PASS }) : '{}');
const house = () => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-heights-')), f = join(dir, 'h.yaml');
  writeFileSync(f, `house: T\nsite:\n  plot: [-10, -10, 20, 15]\n  geo: {lat: ${G.lat}, lon: ${G.lon}, north_deg: 0}\nfloors:\n  - id: g\n    z: 0\n    walls: [{from: [0, 0], to: [6, 0], outer: true}, {from: [6, 0], to: [6, 5], outer: true}, {from: [6, 5], to: [0, 5], outer: true}, {from: [0, 5], to: [0, 0], outer: true}]\n`);
  return { dir, f };
};
async function geo(args: string[]) {
  const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
  console.log = (x: string) => void out.push(String(x)); console.error = (x: string) => void err.push(String(x));
  try { return { code: await runGeo(args, { timeoutMs: 5000 }), out: out.join('\n'), err: err.join('\n'), errLines: err }; } finally { console.log = log; console.error = error; }
}
const noSecret = (s: string) => { expect(s).not.toContain(PASS); expect(s).not.toContain(BASIC.slice(6)); };

describe('reading the sources', () => {
  test('Copernicus names a tile by its south-west corner', () => {
    expect(copernicusTile(58.5, 15.2)).toBe('Copernicus_DSM_COG_10_N58_00_E015_00_DEM');
    expect(copernicusTile(59.325, 18.07)).toBe(COP_TILE);
    expect(copernicusTile(-0.5, -0.5)).toBe('Copernicus_DSM_COG_10_S01_00_W001_00_DEM');
    expect(copernicusTile(-33.9, 151.2)).toBe('Copernicus_DSM_COG_10_S34_00_E151_00_DEM');
    expect(copernicusTiles([17.9, 58.95, 18.1, 59.05])).toEqual(['Copernicus_DSM_COG_10_N58_00_E017_00_DEM', 'Copernicus_DSM_COG_10_N58_00_E018_00_DEM',
      'Copernicus_DSM_COG_10_N59_00_E017_00_DEM', COP_TILE]);
    expect(copernicusUrl('X')).toBe('https://copernicus-dem-30m.s3.amazonaws.com/X/X.tif');
  });

  test('a STAC item gives its data asset; EPSG:5845 is SWEREF 99 TM with RH 2000', () => {
    expect(stacTiles({ type: 'FeatureCollection', features: [{ id: '730_92', properties: { 'proj:code': 'EPSG:5845' },
      assets: { thumbnail: { href: 'https://x/t.png', type: 'image/png' }, data: { href: 'https://dl1.lantmateriet.se/hojd/data/grid/mhm/73_9/m730_92.tif' } } }] }))
      .toEqual([{ id: '730_92', href: 'https://dl1.lantmateriet.se/hojd/data/grid/mhm/73_9/m730_92.tif', crs: 'EPSG:3006' }]);
  });

  test('a window of a tiled COG is read with byte ranges: only the tiles it touches', async () => {
    const asked: [number, number][] = [];
    const range = async (s: number, e: number) => { asked.push([s, e]); return COP.subarray(s, e); };
    const h = await cogHeader(range);
    expect(h).toMatchObject({ width: 480, height: 360, blockW: 128, crs: 'EPSG:4326', compression: 8, predictor: 3 });
    const w = (await readWindow(range, h, [18.07, 59.32, 18.072, 59.322]))!;
    expect(w.width).toBeLessThan(10);
    const at = (c: number, r: number) => w.values[r * w.width + c]!;
    expect(at(2, 2)).toBeCloseTo(lonLatPlane(w.west + 2 * w.dx, w.north - 2 * w.dy), 3);
    // one range for the header and one for the tile: far less than the file
    expect(asked.length).toBe(2);
    expect(asked[1]![1] - asked[1]![0]).toBeLessThan(COP.length / 4);
  });
});

describe('cli against fake services', () => {
  test('without an account it says how to get one, and asks nothing', async () => {
    account(false);
    const { f } = house(), n = seen.length;
    const r = await geo([f, 'fetch-heights', '--endpoint', `${base}/stac`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Geotorget');
    expect(r.err).toContain('Markhöjdmodell Nedladdning');
    expect(seen.length).toBe(n);
  });

  test('Lantmäteriet: STAC search, two tiles cut and merged to the box, the account only in the header, then site.terrain', async () => {
    account(true);
    const { dir, f } = house(), n = seen.length, before = readFileSync(f, 'utf8');
    const dry = await geo([f, 'fetch-heights', '--endpoint', `${base}/stac`, '--radius', '60']);
    expect(dry.code).toBe(0);
    expect(dry.errLines[0]).toMatch(/^Sends the box round the plot \(longitude 18\.06\d+ to 18\.07\d+, latitude 59\.32\d+ to 59\.32\d+\) to 127\.0\.0\.1:\d+; nothing else/);
    expect(readFileSync(f, 'utf8')).toBe(before);
    const out = JSON.parse(dry.out);
    expect(out).toMatchObject({ command: 'geo fetch-heights', dryRun: true, source: 'lantmateriet', file: 'h.heights.tif', tiles: ['a', 'b'], attribution: '© Lantmäteriet' });
    expect(out.sent.box).toHaveLength(4);
    expect(out.grid).toMatchObject({ system: 'EPSG:3006', spacing: 1, covered: 1 });
    expect(out.terrain.summary.lines + out.terrain.summary.points).toBeGreaterThan(0);
    expect(out.warnings.join(' ')).toContain('garden\'s level');
    noSecret(dry.out + dry.err);
    const asked = seen.slice(n);
    expect(asked[0]!.path).toMatch(/^\/stac\/search\?collections=dtm-cog&bbox=18\.06\d+,59\.32\d+,18\.07\d+,59\.32\d+&limit=100$/);
    expect(asked.every((s) => s.auth === BASIC)).toBe(true);
    const downloads = asked.filter((s) => s.path.startsWith('/dl/'));
    expect(downloads.every((s) => s.range)).toBe(true);
    expect(downloads.reduce((a, s) => a + s.sent, 0)).toBeLessThan(TILE_A.length + TILE_B.length);
    // the GeoTIFF beside the house: the plane, cut to the box, in SWEREF 99 TM; across the seam of the two tiles
    const tif = await parseGeoTiff(readFileSync(join(dir, 'h.heights.tif')));
    expect(tif.epsg).toBe(3006);
    const g = tif.grid;
    expect(g.dx).toBe(1);
    expect(g.width).toBeGreaterThan(120); expect(g.width).toBeLessThan(140);
    expect(g.west - 0.5).toBeLessThan(EA + 256); expect(g.west + g.width).toBeGreaterThan(EA + 256);
    for (const [c, r] of [[0, 0], [g.width - 1, g.height - 1], [Math.floor(g.width / 2), 7]] as const) {
      expect(g.values[r * g.width + c]!).toBeCloseTo(plane(g.west + c * g.dx, g.north - r * g.dy), 3);
    }
    const w = await geo([f, 'fetch-heights', '--endpoint', `${base}/stac`, '--radius', '60', '--datum', '20.3', '--write']);
    expect(w.code).toBe(0);
    noSecret(w.out + w.err);
    const raw = HouseDocument.parse(readFileSync(f, 'utf8')).raw().site.terrain, controls = [...(raw.lines ?? []), ...(raw.points ?? [])];
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.every((c: any) => c.source === 'import')).toBe(true);
    expect(normalize(HouseDocument.parse(readFileSync(f, 'utf8')).raw()).site.terrain!.lines.length).toBeGreaterThan(0);
    // heights from the garden's level at 20.3 m: the ground at the anchor (20 m) is 0.3 m below it
    expect(JSON.parse(w.out).terrain.datum).toBe(20.3);
    // again needs --replace
    expect((await geo([f, 'fetch-heights', '--endpoint', `${base}/stac`, '--radius', '60', '--write'])).err).toContain('--replace');
  });

  test('the operation it says is the same as --write: replayed on the house as it was, the same file', async () => {
    account(true);
    const { dir, f } = house(), before = readFileSync(f, 'utf8');
    for (const flags of [[], ['--datum', '20.3'], ['--exclude', '[[-8,-8],[6,-8],[6,-4],[-8,-4]]', '--zero', '20.3']]) {
      writeFileSync(f, before);
      const w = await geo([f, 'fetch-heights', '--endpoint', `${base}/stac`, '--radius', '60', ...flags, '--write']);
      expect(w.code).toBe(0);
      const { operation, terrain } = JSON.parse(w.out), written = readFileSync(f, 'utf8');
      expect(operation).toMatchObject({ op: 'terrain.import', file: 'h.heights.tif', by: 'geo' });
      writeFileSync(join(dir, 'again.yaml'), before);
      const r = await editHouse({ file: join(dir, 'again.yaml'), expected: revisionOf(before), write: true, batch: async () => [operation] });
      expect(readFileSync(join(dir, 'again.yaml'), 'utf8')).toBe(written);
      expect(r.changes[0]).toMatchObject({ op: 'terrain.import', garden_height: terrain.datum, lines: terrain.summary.lines, points: terrain.summary.points });
      // #798: an outline kept out is kept in the house, and the operation says it
      if (flags.includes('--exclude')) {
        expect(operation.exclude).toEqual([[[-8, -8], [6, -8], [6, -4], [-8, -4]]]);
        expect(HouseDocument.parse(written).raw().site.terrain.import).toEqual({ exclude: [[[-8, -8], [6, -8], [6, -4], [-8, -4]]] });
      }
    }
    // the house keeps its zero: the next fetch needs no --datum
    const next = await geo([f, 'fetch-heights', '--endpoint', `${base}/stac`, '--radius', '60', '--replace']);
    expect(JSON.parse(next.out).terrain).toMatchObject({ zero: 20.3, zeroFrom: 'site.datum' });
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('a refusal or a failure never repeats what was sent', async () => {
    account(true);
    const { f } = house();
    const r = await geo([f, 'fetch-heights', '--endpoint', `${base}/broken`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Lantmäteriet answered 500');
    noSecret(r.err + r.out);
    writeFileSync(join(conf, 'lantmateriet.json'), JSON.stringify({ username: USER, password: 'wrong-password' }));
    const w = await geo([f, 'fetch-heights', '--endpoint', `${base}/stac`]);
    expect(w.err).toContain('401');
    expect(w.err).not.toContain('wrong-password');
  });

  test('Copernicus: open, a range read of the tile, said to be a surface model', async () => {
    const { dir, f } = house(), n = seen.length, before = readFileSync(f, 'utf8');
    const r = await geo([f, 'fetch-heights', '--source', 'copernicus', '--endpoint', `${base}/cop`]);
    expect(r.code).toBe(0);
    expect(r.errLines[0]).toMatch(/^Sends the box round the plot/);
    const out = JSON.parse(r.out);
    expect(out.model).toMatch(/surface model.*trees and roofs/);
    expect(out).toMatchObject({ source: 'copernicus', tiles: [COP_TILE], grid: { system: 'EPSG:3006', spacing: 10 } });
    expect(readFileSync(f, 'utf8')).toBe(before);
    const asked = seen.slice(n);
    expect(asked.every((s) => s.auth === null && s.range)).toBe(true);
    expect(asked.reduce((a, s) => a + s.sent, 0)).toBeLessThan(COP.length);
    const g = (await parseGeoTiff(readFileSync(join(dir, 'h.heights.tif')))).grid;
    const [lat, lon] = tmToLatLon(g.west + 3 * g.dx, g.north - 3 * g.dy, CRS.sweref99tm);
    expect(g.values[3 * g.width + 3]!).toBeCloseTo(lonLatPlane(lon, lat), 2);
  });

  test('Copernicus from a server that sends no parts: the whole tile, with a warning', async () => {
    const { f } = house();
    const r = await geo([f, 'fetch-heights', '--source', 'copernicus', '--endpoint', `${base}/whole`]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).warnings.join(' ')).toMatch(/does not send parts of files: all of .* was downloaded/);
  });

  test('no Copernicus tile there: said so', async () => {
    const { f } = house();
    const r = await geo([f, 'fetch-heights', '--source', 'copernicus', '--endpoint', `${base}/cop/none`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('no heights round the plot');
  });
});
