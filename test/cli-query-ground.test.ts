// query ground (task #177): the solved ground at XY points, for placing a building or pad at a known height.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';

const slope = join(import.meta.dir, 'fixtures/terrain/house.yaml');
const flat = join(import.meta.dir, 'fixtures/query/house.yaml');
const cmd = join(import.meta.dir, '../src/cli/main.ts');
function run(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, cmd, 'query', ...args]);
  return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}
const json = (...args: string[]) => {
  const r = run(...args, '--json');
  return { status: r.status, body: JSON.parse(r.out) };
};
const r3 = (v: number) => Math.round(v * 1e3) / 1e3;
/** The in-process reference: the sampler the builder uses, on the normalized house. */
function reference(file: string) {
  const house = normalize(parse(readFileSync(file, 'utf8')));
  return { site: house.site, grid: solveTerrain(house.site) };
}

test('slope: each point matches groundAt, and above_grade is z minus site.grade', () => {
  const { site, grid } = reference(slope);
  const pts: [number, number][] = [[3, 4], [-6, 2], [10, -3], [0, 0], [-11, 9]];
  const { status, body } = json(slope, 'ground', ...pts.map(p => p.join(',')));
  expect(status).toBe(0);
  expect(body).toMatchObject({ version: 1, units: 'm' });
  expect(body.result.grade).toBe(site.grade);
  expect(body.result.points).toHaveLength(pts.length);
  body.result.points.forEach((p: any, i: number) => {
    const [x, y] = pts[i];
    expect(p).toMatchObject({ x, y, outside: false });
    expect(p.z).toBeCloseTo(r3(groundAt(grid!, x, y)), 9);
    expect(p.above_grade).toBeCloseTo(r3(groundAt(grid!, x, y) - site.grade), 9);
    expect(p.z - p.above_grade).toBeCloseTo(site.grade, 2);
  });
});

test('slope: a spot height and a pad interior report their control name', () => {
  const { body } = json(slope, 'ground', '14,10', '2,-3', '3,4');
  const [spot, pad, plain] = body.result.points;
  expect(spot).toMatchObject({ control: 'Knoll', above_grade: 1.4 });   // the spot height is exact
  expect(spot.z).toBeCloseTo(1.1, 9);
  expect(pad).toMatchObject({ control: 'Patio pad', above_grade: 0 });   // inside the flat pad: held at h = 0
  expect(plain).not.toHaveProperty('control');
});

test('slope: a point outside the plot is flagged and takes the clamped edge height', () => {
  const { site, grid } = reference(slope);
  const [x0, y0, x1, y1] = site.plot;
  const { body } = json(slope, 'ground', '-20,-20', '30,4');
  const [sw, east] = body.result.points;
  expect(sw).toMatchObject({ x: -20, y: -20, outside: true });
  expect(sw.z).toBeCloseTo(r3(groundAt(grid!, x0, y0)), 9);
  expect(east).toMatchObject({ x: 30, y: 4, outside: true });
  expect(east.z).toBeCloseTo(r3(groundAt(grid!, x1, 4)), 9);
  expect(run(slope, 'ground', '30,4').out).toContain('OUTSIDE');
});

test('several points in one call keep their order; text output has one line per point', () => {
  const r = run(slope, 'ground', '5,5', '-5,-5', '1,1');
  expect(r.status).toBe(0);
  const lines = r.out.trim().split('\n');
  expect(lines).toHaveLength(3);
  expect(lines[0].startsWith('5,5 z ')).toBe(true);
  expect(lines[1].startsWith('-5,-5 z ')).toBe(true);
  expect(lines[2].startsWith('1,1 z ')).toBe(true);
  const { body } = json(slope, 'ground', '5,5', '-5,-5', '1,1');
  expect(body.result.points.map((p: any) => [p.x, p.y])).toEqual([[5, 5], [-5, -5], [1, 1]]);
});

test('flat plot: z is grade and above_grade is 0, with no control', () => {
  const { body, status } = json(flat, 'ground', '3,4', '1,1');
  expect(status).toBe(0);
  expect(body.result.grade).toBe(0);
  for (const p of body.result.points) {
    expect(p.z).toBe(0);
    expect(p.above_grade).toBe(0);
    expect(p.outside).toBe(false);
    expect(p).not.toHaveProperty('control');
  }
});

test('flat plot with a grade: z is that grade', () => {
  const raw = parse(readFileSync(flat, 'utf8'));
  raw.site = { grade: -0.4, plot: [0, 0, 6, 4] };
  const path = join(mkdtempSync(join(tmpdir(), 'ground-')), 'house.yaml');
  writeFileSync(path, JSON.stringify(raw));
  const { body } = json(path, 'ground', '2,2', '9,9');
  expect(body.result.points[0]).toMatchObject({ z: -0.4, above_grade: 0, outside: false });
  expect(body.result.points[1]).toMatchObject({ z: -0.4, above_grade: 0, outside: true });
});

test('bad input: not a point, or no points, exits 2', () => {
  expect(run(slope, 'ground').status).toBe(2);
  expect(run(slope, 'ground', 'a,b').status).toBe(2);
  expect(run(slope, 'ground', '3,4', '--floor', 'main').status).toBe(2);
});
