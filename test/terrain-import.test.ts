import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';

const fixture = new URL('./fixtures/terrain/house.yaml', import.meta.url);

test('terrain import previews clipped, rotated GeoJSON and replaces only imported controls', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'terrain-import-'));
  try {
    const house = join(dir, 'house.yaml'), survey = join(dir, 'survey.geojson');
    const original = await readFile(fixture, 'utf8');
    await writeFile(house, original);
    const feature = (type: string, coordinates: unknown, elev: number) => ({
      type: 'Feature', geometry: { type, coordinates }, properties: { elev },
    });
    await writeFile(survey, JSON.stringify({
      type: 'FeatureCollection', features: [
        feature('Point', [100, 200], 42),
        feature('Point', [100, 260], 46),
        feature('LineString', [[95, 180], [95, 230]], 44),
      ],
    }));
    const command = (...flags: string[]) => Bun.spawnSync([
      'bun', 'src/cli/main.ts', 'terrain', 'import', house, survey, '--origin', '100,200', '--rotate', '90', ...flags,
    ]);
    const preview = command();
    expect(preview.stderr.toString()).toBe('');
    expect(preview.exitCode).toBe(0);
    expect(JSON.parse(preview.stdout.toString())).toMatchObject({
      dryRun: true, datum: 42, operations: [
        { op: 'terrain.point.add', at: [0, 0], h: 0, source: 'import' },
        { op: 'terrain.line.add', points: [[-12, 5], [18, 5]], h: 2, source: 'import' },
      ],
    });
    expect(await readFile(house, 'utf8')).toBe(original);

    expect(command('--write').exitCode).toBe(0);
    expect(command('--write', '--replace', '--datum', '43').exitCode).toBe(0);
    const updated = await readFile(house, 'utf8');
    const terrain = HouseDocument.parse(updated).raw().site.terrain;
    expect(updated).toContain('# A small house');
    expect(terrain.points).toEqual([
      { name: 'Knoll', at: [14, 10], h: 1.4 },
      { at: [0, 0], h: -1, source: 'import' },
    ]);
    expect(terrain.lines).toHaveLength(3);
    expect(terrain.lines[2]).toEqual({ points: [[-12, 5], [18, 5]], h: 1, source: 'import' });
    expect(Bun.spawnSync(['bun', 'src/cli/main.ts', 'check', house, '--strict']).exitCode).toBe(0);

    await writeFile(survey, '{"type":"FeatureCollection","features":[]}');
    expect(command('--write', '--replace', '--datum', '43').exitCode).toBe(2);
    expect(await readFile(house, 'utf8')).toBe(updated);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ASCII grid reads cell centers and north-first rows, contours across NODATA, and relative heights', async () => {
  const { gridFeatures, readAsciiGrid } = await import('../src/cli/terrain-grid.ts');
  const grid = readAsciiGrid(`ncols 3
nrows 3
xllcorner 100
yllcorner 200
cellsize 2
NODATA_value -9999
46 46 -9999
44 44 44
42 42 42`);
  const result = gridFeatures(grid, [-2, -2, 2, 2], [103, 203], 1,
    (e, n) => [e - 103, n - 203], ([x, y]) => [x + 103, y + 203]);
  expect(result.datum).toBe(44);
  expect(result.features.find(f => f.height === 43)?.points).toEqual([[-2, -1], [2, -1]]);
  expect(result.features.find(f => f.height === 45)?.points).toEqual([[0, 1], [-2, 1]]);
  expect(() => gridFeatures(grid, [-2, -2, 2, 2], [105, 205], 1,
    (e, n) => [e - 105, n - 205], ([x, y]) => [x + 105, y + 205])).toThrow('supply --datum');
});

test('terrain import --dry prints counts and extent and writes nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'terrain-dry-'));
  try {
    const house = join(dir, 'house.yaml'), survey = join(dir, 's.geojson');
    const original = await readFile(fixture, 'utf8');
    await writeFile(house, original);
    await writeFile(survey, JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [100, 200] }, properties: { elev: 42 } }] }));
    const r = Bun.spawnSync(['bun', 'src/cli/main.ts', 'terrain', 'import', house, survey, '--origin', '100,200', '--dry']);
    expect(r.stderr.toString()).toBe('');
    const out = JSON.parse(r.stdout.toString());
    expect(out.dryRun).toBe(true);
    expect(out.summary).toMatchObject({ points: 1, lines: 0, vertices: 1, extent: [0, 0, 0, 0] });
    expect(await readFile(house, 'utf8')).toBe(original);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
