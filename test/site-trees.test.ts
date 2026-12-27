// #726: site trees from a canopy height model GeoTIFF (and OpenStreetMap), on a synthetic raster written here.
import { afterAll, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { latLonToTm } from '../src/core/geo.ts';
import { systemOf } from '../src/io/crs.ts';
import { runSite } from '../src/cli/site.ts';

const dir = mkdtempSync(join(tmpdir(), 'site-trees-'));
afterAll(() => { if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true }); console.error("DIR", dir); });

/** A one-strip int16 GeoTIFF in SWEREF 99 TM: `west`/`north` the first cell's corner, 1 m cells, nodata -9999. */
function geoTiff(values: Int16Array, width: number, height: number, west: number, north: number): Uint8Array {
  const tags: [number, number, number[]][] = [   // id, type (3 short, 4 long, 12 double, 2 ascii), values
    [256, 4, [width]], [257, 4, [height]], [258, 3, [16]], [259, 3, [1]], [262, 3, [1]], [273, 4, [0]], [277, 3, [1]],
    [278, 4, [height]], [279, 4, [width * height * 2]], [339, 3, [2]],
    [33550, 12, [1, 1, 0]], [33922, 12, [0, 0, 0, west, north, 0]],
    [34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 3006]],
    [42113, 2, [...new TextEncoder().encode('-9999'), 0]],
  ];
  const size = (t: number) => (t === 2 ? 1 : t === 3 ? 2 : t === 4 ? 4 : 8);
  const ifd = 8, extra0 = ifd + 2 + tags.length * 12 + 4;
  let extra = extra0;
  const placed = tags.map(([, t, v]) => { const n = v.length * size(t); if (n <= 4) return -1; const at = extra; extra += n + (n % 2); return at; });
  const data = extra, file = new Uint8Array(data + values.length * 2), view = new DataView(file.buffer);
  file.set([73, 73]); view.setUint16(2, 42, true); view.setUint32(4, ifd, true); view.setUint16(ifd, tags.length, true);
  tags.forEach(([id, t, v], k) => {
    const e = ifd + 2 + k * 12, at = placed[k] >= 0 ? placed[k] : e + 8;
    view.setUint16(e, id, true); view.setUint16(e + 2, t, true); view.setUint32(e + 4, v.length, true);
    if (placed[k] >= 0) view.setUint32(e + 8, placed[k], true);
    v.forEach((x, i) => {
      const o = at + i * size(t), val = id === 273 ? data : x;
      if (t === 2) view.setUint8(o, val); else if (t === 3) view.setUint16(o, val, true); else if (t === 4) view.setUint32(o, val, true); else view.setFloat64(o, val, true);
    });
  });
  values.forEach((x, i) => view.setInt16(data + i * 2, x, true));
  return file;
}

// the house stands at 60° N on SWEREF 99 TM's central meridian, so grid north is true north; the raster's cell centres
// fall on whole model metres from -40 to 39
const LAT = 60, LON = 15, [E0, N0] = latLonToTm(LAT, LON, systemOf('EPSG:3006')!.tm!);
const W = 80, H = 80;
type Cone = { x: number; y: number; h: number; r: number };
/** Cone-shaped crowns: the top's height in the middle, half of it at the crown's edge, the ground beyond. */
function chm(cones: Cone[]): string {
  const v = new Int16Array(W * H);
  for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) {
    const x = col - 40, y = 40 - row;
    let h = 0;
    for (const c of cones) { const d = Math.hypot(x - c.x, y - c.y); if (d <= c.r + 1e-9) h = Math.max(h, c.h * (1 - 0.5 * d / c.r)); }
    v[row * W + col] = Math.round(h * 10);
  }
  for (let col = 0; col < W; col++) v[col] = -9999;   // a row of nodata
  const f = join(dir, 'chm.tif');
  writeFileSync(f, geoTiff(v, W, H, E0 - 40.5, N0 + 40.5));
  return f;
}

const CONES: Cone[] = [
  { x: -15, y: 10, h: 18, r: 3 },    // narrow for its height: a conifer
  { x: -10, y: -15, h: 12, r: 4.5 }, // wide: a round broadleaf
  { x: 8, y: -12, h: 10, r: 2.8 },   // between: a birch
  { x: 15, y: 14, h: 8, r: 2 },      // on the house's roof
];

function house(name: string, trees = ''): string {
  const f = join(dir, name);
  writeFileSync(f, `house: T
site:
  plot: [-30, -30, 30, 30]
  geo: {lat: ${LAT}, lon: ${LON}}
  outdoor:
    - {type: car, at: [25, -25]}
${trees}floors:
  - id: g
    z: 0
    walls:
      - {from: [10, 10], to: [20, 10], outer: true}
      - {from: [20, 10], to: [20, 18], outer: true}
      - {from: [20, 18], to: [10, 18], outer: true}
      - {from: [10, 18], to: [10, 10], outer: true}
`);
  return f;
}

async function run(...args: string[]): Promise<any> {
  const log = spyOn(console, 'log').mockImplementation(() => {}), err = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const code = await runSite(['trees', ...args, '--json']);
    if (code !== 0) throw new Error(`exit ${code}: ${err.mock.calls.map((c) => c.join(' ')).join('\n')}`);
    return JSON.parse(String(log.mock.calls.at(-1)![0]));
  } finally { log.mockRestore(); err.mockRestore(); }
}

test('three cone-shaped trees give three tops with their heights, crowns and shapes; the one on the house is left out', async () => {
  const f = house('a.yaml'), tif = chm(CONES);
  const r = await run(f, '--chm', tif);
  expect(r.dryRun).toBe(true);
  expect(r.chm.units).toBe('dm');
  expect(r.added).toBe(3);
  expect(r.skipped).toEqual({ building: 1 });
  const byX = [...r.trees].sort((a: any, b: any) => a.at[0] - b.at[0]);
  const want = [{ ...CONES[0], shape: 'conifer' }, { ...CONES[1], shape: undefined }, { ...CONES[2], shape: 'birch' }];
  byX.forEach((t: any, i: number) => {
    const w = want[i];
    expect(Math.hypot(t.at[0] - w.x, t.at[1] - w.y)).toBeLessThan(0.2);
    expect(t.h).toBeCloseTo(w.h, 1);
    expect(Math.abs(t.r - w.r)).toBeLessThan(0.5);
    expect(t.shape).toBe(w.shape);
    expect(t.source).toBe('chm');
    expect(t.trunk === undefined || (t.trunk >= 0.2 * t.h && t.trunk <= 0.6 * t.h)).toBe(true);
  });
  expect(readFileSync(f, 'utf8')).not.toContain('source: chm');   // a dry run
});

test('guessed trees are kept, or replaced with --replace-guessed; hand-placed ones always stay', async () => {
  const f = house('b.yaml', `    - {type: tree, at: [-10.5, -14.5], r: 2, guessed: all}
    - {type: tree, at: [8.5, -11], r: 1.5, name: Old birch}
`);
  const tif = chm(CONES);
  const kept = await run(f, '--chm', tif);
  expect(kept.added).toBe(1);
  expect(kept.kept).toEqual({ hand: 1, guessed: 1, other: 0 });
  expect(kept.skipped).toEqual({ building: 1, 'near-tree': 2 });
  const replaced = await run(f, '--chm', tif, '--replace-guessed', '--write');
  expect(replaced.added).toBe(2);
  expect(replaced.removedGuessed).toBe(1);
  expect(replaced.kept).toEqual({ hand: 1, guessed: 0, other: 0 });
  const text = readFileSync(f, 'utf8');
  expect(text).toContain('Old birch');
  expect(text).not.toContain('guessed: all');
  expect(text.match(/source: chm/g)?.length).toBe(2);
});

test('a second run is a no-change, and a changed raster replaces only its own trees', async () => {
  const f = house('c.yaml', `    - {type: tree, at: [0, 25], r: 1}
`);
  const first = await run(f, '--chm', chm(CONES), '--write');
  expect(first.written).toBe(true);
  const after = readFileSync(f, 'utf8');
  const again = await run(f, '--chm', chm(CONES), '--write');
  expect(again.unchanged).toBe(true);
  expect(again.written).toBe(false);
  expect(again.replaced).toBe(3);
  expect(readFileSync(f, 'utf8')).toBe(after);
  const fewer = await run(f, '--chm', chm(CONES.slice(1)), '--write');
  expect(fewer.replaced).toBe(3);
  expect(fewer.added).toBe(2);
  const text = readFileSync(f, 'utf8');
  expect(text.match(/source: chm/g)?.length).toBe(2);
  expect(text).toContain('at: [0, 25]');
});

test('OpenStreetMap trees with their tags; woods are counted, not filled', async () => {
  const f = house('d.yaml'), g = join(dir, 'osm.geojson');
  const lon = (x: number) => LON + x / (111320 * Math.cos(LAT * Math.PI / 180)), lat = (y: number) => LAT + y / 111412;
  writeFileSync(g, JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { natural: 'tree', height: '7 m', genus: 'Betula' }, geometry: { type: 'Point', coordinates: [lon(-20), lat(-20)] } },
    { type: 'Feature', properties: { natural: 'tree' }, geometry: { type: 'Point', coordinates: [lon(-15.5), lat(10)] } },   // the CHM's conifer
    { type: 'Feature', properties: { natural: 'wood' }, geometry: { type: 'Polygon', coordinates: [[[lon(0), lat(0)], [lon(10), lat(0)], [lon(10), lat(10)], [lon(0), lat(10)], [lon(0), lat(0)]]] } },
  ] }));
  const r = await run(f, '--chm', chm(CONES), '--osm', g);
  expect(r.osm).toMatchObject({ trees: 2, woods: 1 });
  expect(Math.abs(r.osm.woodArea - 100)).toBeLessThan(2);
  expect(r.added).toBe(4);
  expect(r.skipped).toEqual({ building: 1, 'near-chm': 1 });
  const birch = r.trees.find((t: any) => t.source === 'osm');
  expect(birch).toMatchObject({ shape: 'birch', h: 7 });
  expect(Math.hypot(birch.at[0] + 20, birch.at[1] + 20)).toBeLessThan(0.2);
});

test('--conifers pine writes the height data\'s conifers as pines; spruce is the default', async () => {
  const f = house('e.yaml'), tif = chm(CONES);
  const shapes = async (...args: string[]) => (await run(f, '--chm', tif, ...args)).trees.map((t: any) => t.shape ?? 'round').sort();
  expect(await shapes()).toEqual(['birch', 'conifer', 'round']);
  expect(await shapes('--conifers', 'spruce')).toEqual(['birch', 'conifer', 'round']);
  expect(await shapes('--conifers', 'pine')).toEqual(['birch', 'pine', 'round']);
  await expect(shapes('--conifers', 'fir')).rejects.toThrow('pine or spruce');
});
