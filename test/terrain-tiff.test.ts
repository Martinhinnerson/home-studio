import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { readGeoTiff } from '../src/io/terrain-tiff.ts';

type Options = { tiled?: boolean; model?: number; unit?: number; projection?: number; raster?: number; shortBlock?: boolean; predictor?: boolean; complete?: boolean };
function tiff({ tiled = false, model = 1, unit, projection = 3006, raster = 1, shortBlock = false, predictor = false, complete = false }: Options = {}) {
  const file = new Uint8Array(4096);
  const view = new DataView(file.buffer);
  const little = !tiled;
  const u16 = (at: number, x: number) => view.setUint16(at, x, little);
  const u32 = (at: number, x: number) => view.setUint32(at, x, little);
  file.fill(little ? 73 : 77, 0, 2);
  u16(2, 42);
  u32(4, 8);
  let entries = 0, cursor = 512;
  function tag(id: number, type: number, values: number[]) {
    const size = type === 2 ? 1 : type === 3 ? 2 : type === 4 ? 4 : 8;
    const at = 10 + entries++ * 12;
    u16(at, id);
    u16(at + 2, type);
    u32(at + 4, values.length);
    let offset = at + 8;
    if (values.length * size > 4) {
      offset = cursor;
      u32(at + 8, cursor);
      cursor += values.length * size;
    }
    const set = type === 2 ? (i: number, x: number) => view.setUint8(i, x)
      : type === 3 ? u16 : type === 4 ? u32 : (i: number, x: number) => view.setFloat64(i, x, little);
    values.forEach((value, i) => set(offset + i * size, value));
  }
  tag(256, 4, [2]);
  tag(257, 4, [2]);
  tag(258, 3, [tiled ? 32 : 16]);
  tag(259, 3, [tiled ? 8 : 1]);
  tag(339, 3, [tiled ? 3 : 2]);
  tag(33550, 12, [2, 4, 0]);
  tag(33922, 12, [0, 0, 0, 100, 200, 0]);
  tag(34735, 3, [
    1, 1, 0, unit === undefined ? 3 : 4,
    1024, 0, 1, model,
    1025, 0, 1, raster,
    3072, 0, 1, projection,
    ...(unit === undefined ? [] : [3076, 0, 1, unit]),
  ]);
  tag(42113, 2, [...new TextEncoder().encode('-9999'), 0]);
  const data = new Uint8Array(tiled ? 16 * 16 * 4 : 8);
  const samples = new DataView(data.buffer);
  [10, -5, complete ? 8 : -9999, 14].forEach((value, i) => {
    if (tiled) samples.setFloat32(((i >> 1) * 16 + (i % 2)) * 4, value);
    else samples.setInt16(i * 2, value, little);
  });
  if (predictor) {
    tag(317, 3, [tiled ? 3 : 2]);
    if (tiled) {
      for (let row = 0; row < 16; row++) {
        const start = row * 64;
        const original = data.slice(start, start + 64);
        for (let i = 0; i < 64; i++) data[start + i] = original[(i % 16) * 4 + (i >> 4)];
        for (let i = 63; i > 0; i--) data[start + i] -= data[start + i - 1];
      }
    } else {
      for (const start of [0, 4]) {
        samples.setInt16(start + 2, samples.getInt16(start + 2, little) - samples.getInt16(start, little), little);
      }
    }
  }
  const encoded = tiled ? deflateSync(data) : data;
  if (tiled) {
    tag(322, 4, [16]);
    tag(323, 4, [16]);
    tag(324, 4, [2048]);
    tag(325, 4, [encoded.length - Number(shortBlock)]);
  } else {
    tag(273, 4, [2048]);
    tag(278, 4, [2]);
    tag(279, 4, [encoded.length - Number(shortBlock)]);
  }
  u16(8, entries);
  file.set(encoded, 2048);
  return file.slice(0, 2048 + encoded.length);
}

test('reads signed strips with area pixel centres and NODATA', async () => {
  const { values, ...grid } = await readGeoTiff(tiff());
  expect(grid).toEqual({ width: 2, height: 2, west: 101, north: 198, dx: 2, dy: 4 });
  expect([...values]).toEqual([10, -5, NaN, 14]);
});

test('reads deflated big-endian float tiles with point registration and ignores padding', async () => {
  const { values, ...grid } = await readGeoTiff(tiff({ tiled: true, raster: 2, projection: 32767, unit: 9001 }));
  expect(grid).toEqual({ width: 2, height: 2, west: 100, north: 200, dx: 2, dy: 4 });
  expect([...values]).toEqual([10, -5, NaN, 14]);
});

test('rejects geographic and nonmetric files', async () => {
  for (const options of [{ model: 2 }, { unit: 9003 }, { projection: 2263 }]) {
    await expect(readGeoTiff(tiff(options))).rejects.toThrow('projected CRS with metre units');
  }
});

test('rejects malformed or truncated image blocks', async () => {
  await expect(readGeoTiff(tiff().slice(0, -1))).rejects.toThrow('truncated TIFF');
  await expect(readGeoTiff(tiff({ shortBlock: true }))).rejects.toThrow('unexpected strip or tile byte count');
  await expect(readGeoTiff(tiff({ tiled: true, shortBlock: true }))).rejects.toThrow('invalid Deflate block');
});

test('reverses horizontal and floating-point predictors', async () => {
  for (const tiled of [false, true]) {
    expect([...(await readGeoTiff(tiff({ tiled, predictor: true }))).values]).toEqual([10, -5, NaN, 14]);
  }
});

test('previews contours from a local GeoTIFF through the CLI', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'terrain-tiff-'));
  try {
    const survey = join(temp, 'survey.tif');
    await writeFile(survey, tiff({ tiled: true, complete: true }));
    const command = Bun.spawnSync([
      process.execPath, 'src/cli/main.ts', 'terrain', 'import', 'test/fixtures/terrain/house.yaml', survey,
      '--origin', '100,200', '--interval', '2', '--datum', '8', '--preview',
    ], { timeout: 5000 });
    expect(command.stderr.toString()).toBe('');
    expect(command.exitCode).toBe(0);
    const preview = JSON.parse(command.stdout.toString());
    expect(preview).toMatchObject({ datum: 8, dryRun: true });
    expect(preview.operations).toContainEqual({ op: 'terrain.line.add', source: 'import', closed: false, h: 2, points: [[3, -5.158], [1.667, -6]] });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
