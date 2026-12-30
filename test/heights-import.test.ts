// Ground heights from a file, placed by the survey points (#385): the heights land where an independent calculation
// says, no-data is no height, what a person made stays, and files that cannot be used say why. Invented coordinates.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import type { P2 } from '../src/core/spec.ts';
import { clearTerrainCache, groundAt, solveTerrain } from '../src/geom/terrain.ts';
import { readHeights, summaryOf, type HeightFile } from '../src/io/heights-file.ts';
import { cutHeights, groundNow, groundRound, heightsProblem, MAX_CONTROLS, placeOf, planHeights, unitsOfFile, writeHeights, zeroOf } from '../src/io/heights-place.ts';
import { stripLocation } from '../src/io/project-format.ts';
import { fromSpec } from '../src/io/registration.ts';
import type { HeightFileError } from '../src/io/terrain-grid.ts';

/** The plan is turned 31.7 degrees in the survey, and its origin lies at 674321.5 E, 6580123.25 N, 21.4 m up. */
const TURN = 31.7 * Math.PI / 180, E0 = 674321.5, N0 = 6580123.25, UP = 21.4;
const survey = (x: number, y: number): P2 => [E0 + Math.cos(TURN) * x - Math.sin(TURN) * y, N0 + Math.sin(TURN) * x + Math.cos(TURN) * y];
const plan = (e: number, n: number): P2 => { const a = e - E0, b = n - N0; return [Math.cos(TURN) * a + Math.sin(TURN) * b, Math.cos(TURN) * b - Math.sin(TURN) * a]; };
/** The ground, in metres from the house's zero, by the plan's own x and y. */
const ground = (x: number, y: number) => -0.4 + 0.06 * x - 0.09 * y + 1.1 * Math.exp(-((x - 14) ** 2 + (y - 10) ** 2) / 40);

const points = (heights: boolean, k = 1) => [[0, 0], [9, 0], [9, 7]].map(([x, y]) => {
  const [e, n] = survey(x!, y!);
  return `      - {local: [${x}, ${y}], survey: [${(e * k).toFixed(3)}, ${(n * k).toFixed(3)}]${heights ? `, local_z: 0, survey_z: ${UP * k}` : ''}}`;
}).join('\n');
const house = (o: { heights?: boolean; terrain?: string; plot?: string; units?: string; reg?: boolean; k?: number } = {}) => `house: Hillside test   # keep me
site:
  grade: -0.2
${o.plot ?? '  plot: [-14, -12, 22, 18]\n'}${o.reg === false ? '' : `  registration:
    units: ${o.units ?? 'm'}
    rigid: true
    controls:
${points(o.heights ?? true, o.k)}
`}${o.terrain ?? ''}floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 7], outer: true}
      - {from: [9, 7], to: [0, 7], outer: true}
      - {from: [0, 7], to: [0, 0], outer: true}
`;
/** An ASCII grid of `size` metres round the house; `h` gives the height above the sea at a place in the survey. */
function asc(h: (e: number, n: number) => number | null, size = 80, cell = 1, k = 1): Uint8Array {
  const n = Math.round(size / cell), west = Math.round(E0 - size / 2 + 8), south = Math.round(N0 - size / 2 + 8);
  const rows = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => {
    const v = h(west + (c + 0.5) * cell, south + (n - r - 0.5) * cell);
    return v === null ? '-9999' : (v * k).toFixed(3);
  }).join(' '));
  return new TextEncoder().encode(`ncols ${n}\nnrows ${n}\nxllcorner ${west * k}\nyllcorner ${south * k}\ncellsize ${cell * k}\nNODATA_value -9999\n${rows.join('\n')}\n`);
}
const truth = (e: number, n: number) => { const [x, y] = plan(e, n); return UP + ground(x, y); };

const setup = (file: HeightFile, text: string) => {
  const doc = HouseDocument.parse(text), h = doc.house(), reg = h.site.registration ? fromSpec(h.site.registration) : null, s = summaryOf(file);
  const place = placeOf(reg, unitsOfFile(s, reg, h.site.plot));
  return { doc, h, reg, s, place, cut: () => cutHeights(file, place, h.site.plot, h.site.footprint, h.site.terrain?.step) };
};
/** Brings the file in; returns the house after it. */
const bring = (file: HeightFile, text: string, o: { level?: number; removeHand?: boolean; interval?: number } = {}) => {
  const x = setup(file, text), cut = x.cut(), level = o.level ?? zeroOf(x.reg)! + x.h.site.grade;
  const p = planHeights(cut, x.h, x.doc.raw(), { level, removeHand: o.removeHand, interval: o.interval });
  writeHeights(x.doc, p, { removeHand: o.removeHand });
  clearTerrainCache();
  return { ...x, cut, plan: p, after: HouseDocument.parse(x.doc.toString()).house() };
};
const worst = (site: any, places: P2[], h = ground) => { const g = solveTerrain(site)!; return Math.max(...places.map(([x, y]) => Math.abs(groundAt(g, x, y) - h(x, y)))); };
const PLACES: P2[] = [[-13, -11], [21, 17], [21, -11], [-13, 17], [4, 3], [14, 10], [-6, 5], [12, -8], [18, 14]];

describe('placed by the survey points', () => {
  test('a turned house at survey-size coordinates gets the ground an independent calculation gives', async () => {
    const r = bring(await readHeights('dem.asc', asc(truth)), house());
    expect(worst(r.after.site, PLACES)).toBeLessThan(0.08);
    // unturned, or a metre off, it would not pass
    expect(worst(r.after.site, PLACES, (x, y) => ground(x + 1, y - 1))).toBeGreaterThan(0.1);
    expect(r.plan.points.length + r.plan.lines.length).toBeLessThanOrEqual(MAX_CONTROLS);
    expect(r.cut.covered).toBe(1);
    // round the house, by hand: the wall's corners on the plan
    const round = groundRound(r.after)!;
    expect(round.lo).toBeCloseTo(ground(0, 7), 0);
    expect(round.hi).toBeCloseTo(Math.max(ground(9, 0), ground(9, 7)), 0);
    expect(r.doc.toString()).toContain('# keep me');
    expect(r.doc.toString()).not.toMatch(/dem\.asc/);
  });
  test('the same file with the survey points in feet, and a file in another unit than the points', async () => {
    const ft = 1 / 0.3048;
    const feet = bring(await readHeights('dem.asc', asc(truth, 80, 1, ft)), house({ units: 'ft', k: ft }));
    expect(feet.place.factor).toBe(0.3048);
    expect(worst(feet.after.site, PLACES)).toBeLessThan(0.08);
    // points in millimetres, the file in metres: found by where it lands
    const mm = bring(await readHeights('dem.asc', asc(truth)), house({ units: 'mm', k: 1000 }));
    expect(mm.place.factor).toBe(1);
    expect(worst(mm.after.site, PLACES)).toBeLessThan(0.08);
  });
  test('a square kilometre with a survey\'s noise is cut to the plot and thinned', async () => {
    let seed = 7;
    const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.12; };
    const r = bring(await readHeights('dem.asc', asc((e, n) => truth(e, n) + noise(), 1000)), house());
    expect(r.cut.count).toBe(1_000_000);
    expect(r.cut.inside).toBeGreaterThan(1000);
    expect(r.cut.inside).toBeLessThan(1200);          // 36 x 30 m
    expect(r.plan.points.length + r.plan.lines.length).toBeLessThanOrEqual(MAX_CONTROLS);
    expect(worst(r.after.site, PLACES)).toBeLessThan(0.2);
    for (const p of [...r.plan.points.map((q) => q.at), ...r.plan.lines.flatMap((l) => l.points)]) {
      expect(p[0] >= -14 && p[0] <= 22 && p[1] >= -12 && p[1] <= 18).toBe(true);
    }
  });
  test('flat ground gets its height, and a steep bank keeps its lines apart', async () => {
    const flat = bring(await readHeights('dem.asc', asc(() => UP - 0.7)), house());
    expect(worst(flat.after.site, PLACES, () => -0.7)).toBeLessThan(0.01);
    const bank = (x: number) => (x < 12 ? -0.5 : x > 14 ? 2.5 : -0.5 + 1.5 * (x - 12));
    const steep = bring(await readHeights('dem.asc', asc((e, n) => UP + bank(plan(e, n)[0]))), house());
    const g = solveTerrain(steep.after.site)!, all = [...g.h];
    expect(Math.max(...all)).toBeLessThan(2.8);
    expect(Math.min(...all)).toBeGreaterThan(-0.8);
  });
  test('contours and spot heights: usual property names, a third coordinate, other shapes left out', async () => {
    const line = (y: number) => [survey(-40, y), survey(3, y + 0.001), survey(40, y)];
    const f = (type: string, coordinates: unknown, properties: object = {}) => ({ type: 'Feature', properties, geometry: { type, coordinates } });
    const text = JSON.stringify({ type: 'FeatureCollection', features: [
      f('LineString', line(-10), { Elevation: UP - 1 }), f('LineString', line(0).map((p) => [...p, UP])), f('MultiLineString', [line(10)], { hojd: String(UP + 1) }),
      f('Point', survey(4, 15), { h: 1, elev: UP + 1.5 }), f('Polygon', [line(5)], { elev: 99 }), f('LineString', line(60), { elev: 99 })] });
    const r = bring(await readHeights('contours.geojson', new TextEncoder().encode(text)), house());
    expect(r.plan.lines.map((l) => l.h).sort((a, b) => a - b)).toEqual([-0.8, 0.2, 1.2]);
    expect(r.plan.points).toEqual([{ at: [4, 15], h: 1.7 }]);
    expect(r.plan.interval).toBeNull();
    expect(r.cut.hi).toBeCloseTo(UP + 1.5, 6);
    expect(worst(r.after.site, [[-10, -10], [4, 0], [20, 10], [10, 5]], (_, y) => y / 10)).toBeLessThan(0.05);
  });
});

describe('no-data and coverage', () => {
  test('cells without data are not heights', async () => {
    // nothing east of x = 8 on the plan
    const r = bring(await readHeights('dem.asc', asc((e, n) => (plan(e, n)[0] > 8 ? null : truth(e, n)))), house());
    expect(r.cut.covered).toBeGreaterThan(0.55);
    expect(r.cut.covered).toBeLessThan(0.65);
    expect(r.cut.lo).toBeGreaterThan(UP - 5);
    expect(Math.max(...r.plan.points.map((p) => p.at[0]), ...r.plan.lines.flatMap((l) => l.points.map((p) => p[0])))).toBeLessThan(8.8);
    expect(worst(r.after.site, [[-10, -8], [-10, 15], [2, 3]])).toBeLessThan(0.1);
    const none = setup(await readHeights('dem.asc', asc(() => null)), house());
    expect(none.cut).toThrow('no usable controls');
  });
  test('where a file cannot be placed, and why', async () => {
    const plot = [-14, -12, 22, 18] as [number, number, number, number];
    const problem = (s: ReturnType<typeof summaryOf>, text: string) => { const h = HouseDocument.parse(text).house(), reg = h.site.registration ? fromSpec(h.site.registration) : null; return heightsProblem(s, placeOf(reg, unitsOfFile(s, reg, plot)), plot); };
    const s = summaryOf(await readHeights('dem.asc', asc(truth)));
    expect(problem(s, house())).toBeNull();
    expect(problem(s, house({ reg: false }))).toBe('unregistered');
    expect(problem({ ...s, extent: [E0 + 300, N0, E0 + 400, N0 + 100] }, house())).toBe('beside');
    expect(problem({ ...s, extent: [N0, E0, N0 + 80, E0 + 80] }, house())).toBe('misfit');       // north before east
    const degrees = new TextEncoder().encode('ncols 2\nnrows 2\nxllcorner 18.05\nyllcorner 59.33\ncellsize 0.0001\n1 2\n3 4\n');
    expect(problem(summaryOf(await readHeights('d.asc', degrees)), house())).toBe('degrees');
    // a plan's own coordinates need no survey points
    const own = await readHeights('own.asc', new TextEncoder().encode('ncols 3\nnrows 3\nxllcorner -30\nyllcorner -30\ncellsize 30\n6 6 6\n5 5 5\n4 4 4\n'));
    expect(problem(summaryOf(own), house({ reg: false }))).toBeNull();
    const r = bring(own, house({ reg: false }), { level: 5 });
    expect(worst(r.after.site, [[0, 0], [10, 10]], (_, y) => -0.2 + (y - 15) / 30)).toBeLessThan(0.05);
  });
  test('whether the survey points have heights', () => {
    const reg = (heights: boolean) => fromSpec(HouseDocument.parse(house({ heights })).house().site.registration!);
    expect(reg(true).datum).toBe(0);                  // points written by hand, without the datum `register` adds
    expect(zeroOf(reg(true))).toBeCloseTo(UP, 6);
    expect(zeroOf(reg(false))).toBeNull();
    expect(zeroOf({ ...reg(true), datum: 30 })).toBe(30);
  });
});

describe('what a person made of the ground', () => {
  const TERRAIN = `  terrain:
    corners: [-1, -1, 1, 1]
    points:
      - {name: Knoll, at: [16, -6], h: 1.4}   # by the oak
      - {at: [2, 12], h: 9, source: import}
    lines:
      - {name: Bank, points: [[-12, 14], [6, 14]], h: 0.6}
      - {name: Patio, points: [[1, -6], [7, -6], [7, -2], [1, -2]], closed: true, flat: true, h: 0}
      - {points: [[-12, 10], [-6, 10]], h: 9, source: import}
`;
  test('it stays, an earlier file goes, and the new lines keep clear of it', async () => {
    const r = bring(await readHeights('dem.asc', asc(truth)), house({ terrain: TERRAIN }));
    const t = r.doc.raw().site.terrain, text = r.doc.toString();
    expect(t.corners).toEqual([-1, -1, 1, 1]);
    expect(t.points[0]).toEqual({ name: 'Knoll', at: [16, -6], h: 1.4 });
    expect(text).toContain('# by the oak');
    expect(t.lines.slice(0, 2).map((l: any) => l.name)).toEqual(['Bank', 'Patio']);
    expect([...t.points, ...t.lines].filter((c: any) => c.h === 9)).toEqual([]);
    expect(t.lines.slice(2).every((l: any) => l.source === 'import')).toBe(true);
    for (const [x, y] of [...r.plan.points.map((p) => p.at), ...r.plan.lines.flatMap((l) => l.points)]) {
      expect(Math.hypot(x - 16, y + 6)).toBeGreaterThan(0.99);
      expect(x > 0.3 && x < 7.7 && y > -6.7 && y < -1.3).toBe(false);           // a metre from the patio
    }
    expect(groundNow(r.doc.raw()).hand).toEqual({ corners: true, points: 1, lines: 1, pads: 1, sculpt: false });
  });
  test('it goes only when asked, and flat areas not even then', async () => {
    const r = bring(await readHeights('dem.asc', asc(truth)), house({ terrain: TERRAIN }), { removeHand: true });
    expect(groundNow(r.doc.raw()).hand).toEqual({ corners: false, points: 0, lines: 0, pads: 1, sculpt: false });
    expect(r.doc.raw().site.terrain.lines[0].name).toBe('Patio');
    expect(worst(r.after.site, [[16, -6], [-10, 14]])).toBeLessThan(0.1);
  });
  test('an imported height moved by hand is the person\'s own; a new name does not make it so', () => {
    const doc = HouseDocument.parse(house({ terrain: TERRAIN }));
    applyCommands(doc, [{ op: 'terrain.point.set', point: 'site.terrain.points[1]', name: 'Well' }]);
    expect(groundNow(doc.raw()).imported).toBe(2);
    applyCommands(doc, [{ op: 'terrain.point.set', point: 'Well', h: 0.3 }, { op: 'terrain.line.set', line: 'site.terrain.lines[2]', points: [[-12, 10], [-6, 11]] }]);
    expect(groundNow(doc.raw())).toMatchObject({ imported: 0, hand: { points: 2, lines: 2 } });
  });
});

test('a plot that followed the walls is written down, the zero is kept with the survey points, and both go or stay as they should', async () => {
  const x = setup(await readHeights('dem.asc', asc(truth)), house({ heights: false, plot: '' }));
  const p = planHeights(x.cut(), x.h, x.doc.raw(), { level: UP - 0.2 });
  writeHeights(x.doc, p, { zero: UP });
  expect(x.doc.raw().site.plot).toEqual(x.h.site.plot);
  expect(x.doc.raw().site.registration.datum).toBe(UP);
  expect(zeroOf(fromSpec(x.doc.raw().site.registration))).toBe(UP);
  const shared = stripLocation(x.doc.toString()).text;
  expect(shared).not.toContain('registration');
  expect(shared).not.toContain('21.4');
  expect(HouseDocument.parse(shared).house().site.terrain!.lines.length).toBe(p.lines.length);
});

test('files that cannot be read say what is wrong with them', async () => {
  const kind = async (name: string, data: string | Uint8Array) => { try { await readHeights(name, typeof data === 'string' ? new TextEncoder().encode(data) : data); return null; } catch (e) { return (e as HeightFileError).kind; } };
  const whole = asc(truth, 20);
  expect(await kind('a.asc', whole)).toBeNull();
  expect(await kind('a.asc', whole.slice(0, whole.length / 2))).toBe('truncated');
  expect(await kind('a.asc', 'ncols 9000\nnrows 9000\nxllcorner 0\nyllcorner 0\ncellsize 1\n1')).toBe('size');
  expect(await kind('a.asc', 'ncols 2\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 2 x 4')).toBe('format');
  expect(await kind('a.asc', '')).toBe('empty');
  expect(await kind('a.txt', 'hello')).toBe('format');
  expect(await kind('a.geojson', '{"type":"FeatureCollection","features":[{"type":"Fea')).toBe('truncated');
  expect(await kind('a.geojson', '{"type":"FeatureCollection","features":[]}')).toBe('empty');
  expect(await kind('a.tif', new Uint8Array([73, 73, 42, 0, 8, 0, 0, 0]))).toBe('truncated');
  expect(await kind('a.tif', new Uint8Array([73, 73, 42]))).toBe('format');
});

test('terrain import places a file by the survey points, shows first and asks for a height it does not have', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'heights-'));
  try {
    const path = join(dir, 'house.yaml'), dem = join(dir, 'dem.asc');
    await writeFile(dem, asc(truth));
    const run = (...flags: string[]) => { const r = Bun.spawnSync([process.execPath, 'src/cli/main.ts', 'terrain', 'import', path, dem, ...flags]); return { code: r.exitCode, err: r.stderr.toString(), out: r.exitCode ? null : JSON.parse(r.stdout.toString()) }; };
    await writeFile(path, house({ heights: false }));
    expect(run().err).toContain('give --datum H');
    const dry = run('--datum', '21.2');
    expect(dry.err).toBe('');
    expect(dry.out).toMatchObject({ dryRun: true, datum: 21.2, units: 'm', summary: { covered: 1, replaced: 0, groundAtHouse: { grade: -0.2 } }, warnings: [] });
    expect(await readFile(path, 'utf8')).toBe(house({ heights: false }));
    expect(run('--datum', '21.2', '--write').code).toBe(0);
    const doc = HouseDocument.parse(await readFile(path, 'utf8'));
    expect(worst(doc.house().site, PLACES)).toBeLessThan(0.08);
    expect(run('--datum', '21.2').err).toContain('--replace');
    expect(run('--datum', '21.2', '--replace').out.summary.replaced).toBe(dry.out.points.length + dry.out.lines.length);
    await writeFile(path, house({ reg: false }));
    expect(run().err).toContain('--origin E,N');
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
