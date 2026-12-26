// A building's figures and the owner's limits (#687): footprint, height over flat and sloping ground, distances,
// "two small or one large", the limit ops, check/health and `alt compare --building`. All numbers are made up and
// the expected values are worked out by hand in the comments.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { createAlt } from '../src/cli/alt.ts';
import { compareBuilding } from '../src/cli/alt-building.ts';
import { reportOf } from '../src/cli/health.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { buildingFigures, checkLimits } from '../src/geom/building-figures.ts';
import { setbackReport } from '../src/geom/setbacks.ts';

/** Outer walls 0.2 thick on this centre line: the outer faces are 0.1 outside it. */
const walls = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]]
  .map(([a, b, c, d]) => `      - {from: [${a}, ${b}], to: [${c}, ${d}], outer: true, thickness: 0.2}`).join('\n');
const floor = (id: string, z: number, rect: [number, number, number, number], building?: string) => `  - id: ${id}
    z: ${z}
    height: 2.4
${building ? `    building: ${building}\n` : ''}    walls:
${walls(...rect)}
    rooms:
      - {key: ${id}_room, name: ${id} room, rects: [[${rect[0] + 0.1}, ${rect[1] + 0.1}, ${rect[2] - 0.1}, ${rect[3] - 0.1}]]}
`;
const ROOFS = `  - id: roof
    kind: roof
    roofs:
      - {name: Main, floor: main, type: flat}
      - {name: One, floor: c1, type: flat}
      - {name: Two, floor: c2, type: gable, ridge: x, pitch: 45, overhang: 0.5}
`;
// the ground rises 1 m per 10 m eastwards: corner heights [0, 4, 4, 0] over 40 m, tension 0 keeps it a plane
const SLOPE = `  terrain: {corners: [0, 4, 4, 0], tension: 0, step: 1}`;
interface Opts { terrain?: boolean; grade?: number; limits?: string; eaves?: boolean; roofs?: string; buildings?: string; c2?: [number, number, number, number]; z?: [number, number, number] }
const house = (o: Opts = {}) => `house: Limits test
site:
  grade: ${o.grade ?? 0}
  plot: [0, 0, 40, 30]
${o.terrain ? SLOPE : ''}
  parcel:
    outline: [[0, 0], [40, 0], [40, 30], [0, 30]]
    setbacks: {default: 4${o.eaves ? ', count_eaves: true' : ''}}
${o.limits ?? ''}
${o.buildings ?? ''}
floors:
${floor('main', (o.z ?? [0, 0, 0])[0], [30, 20, 36, 26])}${floor('c1', (o.z ?? [0, 1.5, 0])[1], [10, 10, 15, 14], 'Cottage 1')}${floor('c2', (o.z ?? [0, 0, 2])[2], o.c2 ?? [20, 10, 24, 13], 'Cottage 2')}${o.roofs ?? ROOFS}`;

const load = (o: Opts = {}) => loadHouse(house(o), { lenient: true }).house;
const fig = (o: Opts, b = 'Cottage 1', from?: number) => buildingFigures(load(o), b, from === undefined ? {} : { from })!;
const limits = (options: string, rest = '') => `  limits:
    - name: Outbuildings
      buildings: [Cottage 1, Cottage 2]
      options: ${options}
${rest}`;
const run = (text: string, ...cmds: Record<string, unknown>[]) => { const d = HouseDocument.parse(text); const r = applyCommands(d, cmds as unknown as EditCommand[]); return { text: d.toString(), house: d.house(), changes: r }; };

describe('a building\'s figures', () => {
  test('areas, footprint, distances and plot edges on flat ground', () => {
    const f = fig({});
    // rooms: the inside of the walls' centre lines shrunk by 0.1: 4.8 x 3.8
    expect(f.floorArea).toBeCloseTo(18.24, 3);
    expect(f.grossArea).toBeCloseTo(21.84, 3);                   // 5.2 x 4.2
    expect(f.footprint).toBeCloseTo(21.84, 3);
    expect(f.eavesCounted).toBe(false);
    expect(f.distances.find((d) => d.building === 'Cottage 2')!.distance).toBeCloseTo(4.8, 3);   // 19.9 - 15.1
    expect(f.distances.find((d) => d.building === null)!.distance).toBeCloseTo(Math.hypot(29.9 - 15.1, 19.9 - 14.1), 2);
    expect(f.edges!.map((e) => e.distance)).toEqual([9.9, 24.9, 15.9, 9.9]);
    expect(f.unknown).toEqual([]);
    expect(buildingFigures(load(), 'Shed')).toBeNull();
  });

  test('footprint with eaves when the parcel counts them', () => {
    const f = fig({ eaves: true }, 'Cottage 2');
    expect(f.footprint).toBeCloseTo(5.2 * 4.2, 3);              // 4.2 x 3.2 grown 0.5 on every side
    expect(f.grossArea).toBeCloseTo(4.2 * 3.2, 3);
  });

  test('flat ground: height from the grade', () => {
    const f = fig({ grade: 0.2, z: [0.2, 0.25, 0.2] });
    expect(f.ground).toEqual({ level: 0.2, used: 'grade' });
    expect(f.ridgeHeight).toBeCloseTo(0.25 + 2.4 + 0.25 - 0.2, 3);   // flat roof 0.25 thick on the walls
    expect(f.eavesHeight).toBeCloseTo(2.7, 3);
  });

  test('sloping ground: the average under the footprint, or the written level', () => {
    const f = fig({ terrain: true });
    expect(f.ground!.used).toBe('average');
    expect(f.ground!.level).toBeCloseTo(1.25, 2);                // the middle of 9.9 .. 15.1, a tenth of it
    expect(f.ridgeHeight).toBeCloseTo(1.5 + 2.65 - 1.25, 2);
    const w = fig({ terrain: true }, 'Cottage 1', 1.0);
    expect(w.ground).toEqual({ level: 1, used: 'written' });
    expect(w.ridgeHeight).toBeCloseTo(3.15, 3);
    // a limit's height_from is used by the figures too
    expect(fig({ terrain: true, limits: limits('[{count: 2, footprint_each: 30}]', '      height_from: 1.0\n') }).ground!.used).toBe('written');
  });

  test('a gable roof: ridge and eaves', () => {
    const f = fig({ terrain: true }, 'Cottage 2');
    const cover = 0.12 * Math.SQRT2;                             // 0.12 thick, measured upright at 45 degrees
    expect(f.ground!.level).toBeCloseTo(2.2, 2);                 // 19.9 .. 24.1
    expect(f.ridgeHeight).toBeCloseTo(2 + 2.4 + 1.6 + cover - 2.2, 2);   // half the 3.2 m width rises 1.6
    expect(f.eavesHeight).toBeCloseTo(2 + 2.4 + cover - 2.2, 2);
  });

  test('a building turned on the site is measured where it stands', () => {
    const own: [number, number, number, number] = [0, 0, 4, 3];
    const quarter = fig({ terrain: true, c2: own, buildings: 'buildings:\n  - {name: Cottage 2, at: [23, 10], rot: 90}' }, 'Cottage 2');
    expect(quarter.footprint).toBeCloseTo(13.44, 3);
    expect(quarter.distances.find((d) => d.building === 'Cottage 1')!.distance).toBeCloseTo(4.8, 3);   // x 19.9 .. 23.1
    expect(quarter.ground!.level).toBeCloseTo(2.15, 2);
    const slant = fig({ c2: own, buildings: 'buildings:\n  - {name: Cottage 2, at: [25, 10], rot: 45}' }, 'Cottage 2');
    expect(slant.footprint).toBeCloseTo(13.44, 2);
    // its westmost corner is the own (-0.1, 3.1) turned: x = 25 - 3.2 / sqrt 2, at a height within Cottage 1
    expect(slant.distances.find((d) => d.building === 'Cottage 1')!.distance).toBeCloseTo(25 - 3.2 / Math.SQRT2 - 15.1, 2);
  });

  test('not known rather than wrong: no roof, no property line, walls at an angle', () => {
    const bare = fig({ roofs: '' });
    expect([bare.ridgeHeight, bare.eavesHeight]).toEqual([null, null]);
    expect(bare.unknown).toContain('height: it has no roof');
    const noLine = buildingFigures(loadHouse(house().replace(/ {2}parcel:\n.*\n.*\n/, ''), { lenient: true }).house, 'Cottage 1')!;
    expect(noLine.edges).toBeNull();
    expect(noLine.footprint).toBeCloseTo(21.84, 3);
    const skew = house().replace('{from: [20, 10], to: [24, 10]', '{from: [20, 10.5], to: [24, 10]');
    const f = buildingFigures(loadHouse(skew, { lenient: true }).house, 'Cottage 2')!;
    expect(f.footprint).toBeNull();
    expect(f.grossArea).toBeNull();
    expect(f.footprintAtMost!).toBeGreaterThan(13);
    expect(f.distances.find((d) => d.building === 'Cottage 1')!.distance).toBeNull();
    expect(f.edges).toBeNull();
  });

  test('a detached building below grade keeps the footprint of its lowest floor', () => {
    const low = house({ z: [0, -0.4, 0] }).replace('  - id: roof', `${floor('c1up', 2, [10, 10, 12, 12], 'Cottage 1')}  - id: roof`);
    const h = loadHouse(low, { lenient: true }).house;
    expect(buildingFigures(h, 'Cottage 1')!.footprint).toBeCloseTo(21.84, 3);
    expect(setbackReport(h)!.buildings.find((b) => b.building === 'Cottage 1')!.rect).toEqual([9.9, 9.9, 15.1, 14.1]);
  });
});

describe('limits', () => {
  const status = (o: Opts) => checkLimits(load(o))[0]!;

  test('two small or one large', () => {
    // both under 25: the first option. Cottage 1 is 21.84, Cottage 2 13.44
    expect(status({ limits: limits('[{count: 2, footprint_each: 25}, {count: 1, footprint_each: 30}]') }).status).toBe('met');
    // neither: Cottage 1 is over 20, and there are two
    const no = status({ limits: limits('[{count: 2, footprint_each: 20}, {count: 1, footprint_each: 30}]') });
    expect(no.status).toBe('not-met');
    expect(no.findings[0]!.message).toBe('limit Outbuildings: Cottage 1 covers 21.84 m² and Cottage 2 covers 13.44 m², but it allows up to 2 buildings of at most 20 m² each, or 1 building of at most 30 m²');
    // the second option alone: one building
    const one = run(house({ limits: limits('[{count: 2, footprint_each: 15}, {count: 1, footprint_each: 30}]') }), { op: 'building.delete', building: 'Cottage 2' });
    const r = checkLimits(one.house)[0]!;
    expect(r.status).toBe('met');                                 // one of 21.84 <= 30
    expect(r.missing).toEqual(['Cottage 2']);
    expect(r.findings.map((f) => f.rule)).toEqual(['missing']);
  });

  test('height and distance, with the number, the limit and the ground', () => {
    const r = status({ terrain: true, limits: limits('[{count: 2, footprint_each: 30}]', '      height_max: 2.5\n      distance_min: 5\n') });
    expect(r.rules).toEqual({ size: 'met', height: 'not-met', distance: 'not-met' });
    const said = r.findings.map((f) => f.message);
    expect(said).toContain('limit Outbuildings: Cottage 1 is 2.9 m high, 0.4 m over the limit of 2.5 m, measured from the average ground at 1.25 m');
    expect(said).toContain('limit Outbuildings: Cottage 1 is 4.8 m from Cottage 2, 0.2 m closer than the limit of 5 m');
    expect(said.filter((m) => m.includes(' from Cottage'))).toHaveLength(1);           // each pair once
    const written = status({ terrain: true, limits: limits('[{count: 2, footprint_each: 30}]', '      height_max: 3\n      height_from: 1\n') });
    expect(written.findings.map((f) => f.message)).toEqual([
      'limit Outbuildings: Cottage 1 is 3.15 m high, 0.15 m over the limit of 3 m, measured from the level written on the limit, 1 m',
      expect.stringContaining('Cottage 2 is 5.17 m high'),          // 2 + 2.4 + 1.6 + 0.17 - 1
    ]);
  });

  test('a rule that cannot be checked is not called met', () => {
    const r = status({ roofs: '', limits: limits('[{count: 2, footprint_each: 30}]', '      height_max: 4\n') });
    expect(r.status).toBe('unknown');
    expect(r.findings[0]!.message).toBe('limit Outbuildings: the height of Cottage 1 cannot be checked: it has no roof');
  });

  test('the file is checked', () => {
    const bad = (l: string) => () => load({ limits: l });
    expect(bad('  limits: {}')).toThrow('site.limits: a list');
    expect(bad('  limits: [{name: A, buildings: [B]}]')).toThrow('give options, height_max or distance_min');
    expect(bad('  limits: [{name: A, buildings: [], height_max: 4}]')).toThrow('buildings');
    expect(bad('  limits: [{name: A, buildings: [B], height_max: -1}]')).toThrow('more than 0');
    expect(bad('  limits: [{name: A, buildings: [B], options: [{count: 0, footprint_each: 5}]}]')).toThrow('count');
    expect(bad('  limits: [{name: A, buildings: [B], heigth_max: 4}]')).toThrow("'heigth_max' is not a key");
    expect(bad('  limits: [{name: A, buildings: [B], height_max: 4}, {name: A, buildings: [C], height_max: 4}]')).toThrow('already a limit');
    expect(loadHouse(house({ limits: limits('[{count: 1, footprint_each: 30}]') })).problems).toEqual([]);   // the schema
  });

  test('limit.set, limit.delete, and a rename follows', () => {
    const start = house();
    const added = run(start, { op: 'limit.set', name: 'Small', buildings: ['Cottage 1'], height_max: '400 cm' });
    expect(added.house.site.limits).toEqual([{ name: 'Small', buildings: ['Cottage 1'], height_max: 4 }]);
    const changed = run(added.text.replace('height_max: 4}', 'height_max: 4} # mine'), { op: 'limit.set', name: 'Small', distance_min: 2 });
    expect(changed.text).toContain('# mine');
    expect(changed.house.site.limits![0]).toMatchObject({ height_max: 4, distance_min: 2 });
    const renamed = run(changed.text, { op: 'building.set', building: 'Cottage 1', name: 'Guest house' });
    expect(renamed.house.site.limits![0]!.buildings).toEqual(['Guest house']);
    const gone = run(renamed.text, { op: 'building.delete', building: 'Guest house' });
    expect(gone.house.site.limits![0]!.buildings).toEqual(['Guest house']);
    expect(checkLimits(gone.house)[0]!.findings[0]!.message).toContain('there is no building Guest house');
    const moved = run(changed.text, { op: 'building.move', building: 'Cottage 1', by: [1, 0] });
    expect(moved.house.site.limits).toEqual(changed.house.site.limits);
    expect(run(changed.text, { op: 'limit.set', name: 'Small', distance_min: null, to: 'Tiny' }).house.site.limits).toEqual([{ name: 'Tiny', buildings: ['Cottage 1'], height_max: 4 }]);
    expect(run(changed.text, { op: 'limit.delete', name: 'Small' }).house.site.limits).toBeUndefined();
    expect(() => run(start, { op: 'limit.set', name: 'X', buildings: ['Cottage 1'] })).toThrow('give options');
    expect(() => run(start, { op: 'limit.delete', name: 'X' })).toThrow("there is no limit 'X'");
  });

  test('health lists each as a warning', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'limits-'));
    try {
      const text = house({ limits: limits('[{count: 1, footprint_each: 30}]', '      height_max: 2.5\n') });
      const r = await reportOf(loadHouse(text, { lenient: true }), dir, 'x');
      const found = r.issues.filter((i) => i.code === 'limit-not-met');
      expect(found).toHaveLength(3);                                // size, and both heights
      expect(found.every((i) => i.severity === 'warning')).toBe(true);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('alt compare --building', () => {
  test('only that building, with its figures and limits', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'limits-'));
    try {
      const path = join(dir, 'house.yaml');
      await writeFile(path, house({ limits: limits('[{count: 2, footprint_each: 25}]') }));
      await createAlt(path, 'wide', { ops: [{ op: 'building.delete', building: 'Cottage 1' }, { op: 'building.add', building: 'Cottage 1', rect: [10, 10, 16, 15], height: 2.4 }] });
      const r = await compareBuilding(path, 'Cottage 1', ['wide']);
      expect(r.figures.base!.footprint).toBeCloseTo(21.84, 3);
      expect(r.figures.wide!.footprint).toBeCloseTo(30, 3);           // building.add's rect is the outer faces
      expect(r.limits.base!.map((l) => l.status)).toEqual(['met']);
      expect(r.limits.wide!.map((l) => l.status)).toEqual(['not-met']);
      expect(r.metrics.base!.floors.map((f) => f.id)).toEqual(['c1']);
      expect(r.metrics.base!.area).toBeCloseTo(18.24, 3);
      expect(r.text).toContain('wide: limit Outbuildings NOT met');
      expect((await compareBuilding(path, 'house', ['wide'])).figures.base!.footprint).toBeCloseTo(6.2 * 6.2, 3);
      await expect(compareBuilding(path, 'Shed', ['wide'])).rejects.toThrow("there is no building 'Shed'");
      const cli = Bun.spawnSync(['bun', join(import.meta.dir, '../src/cli/main.ts'), 'alt', 'compare', path, 'wide', '--building', 'Cottage 1', '--json']);
      expect(JSON.parse(cli.stdout.toString()).figures.wide.footprint).toBeCloseTo(30, 3);
      const check = Bun.spawnSync(['bun', join(import.meta.dir, '../src/cli/main.ts'), 'check', path]);
      expect(check.stdout.toString()).not.toContain('limit Outbuildings:');
      await writeFile(path, house({ limits: limits('[{count: 2, footprint_each: 20}]') }));
      const failing = Bun.spawnSync(['bun', join(import.meta.dir, '../src/cli/main.ts'), 'check', path]);
      expect(failing.stdout.toString()).toContain('warning: limit Outbuildings: Cottage 1 covers 21.84 m²');
      expect(failing.exitCode).toBe(0);                               // a warning, not an error
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 60000);
});
