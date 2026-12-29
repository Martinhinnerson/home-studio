// #580: things far off the plot or house, floors of one building in the same height, and the odd refusals.
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadHouse, normalize } from '../src/core/index.ts';
import { houseChecks, placementLimit } from '../src/core/house-checks.ts';
import { makeHouse, templates } from '../src/core/templates.ts';
import { stageCommands } from '../src/app/commands.ts';
import { inspect } from '../src/cli/inspect.ts';

const root = join(import.meta.dir, '..');
const examples = [join(root, 'examples'), join(root, '../ha-home-studio/examples')];

const floor = (id: string, z: number, extra: object = {}, at = 0) => ({
  id, z, height: 2.5,
  walls: [[at, 0, at + 8, 0], [at + 8, 0, at + 8, 6], [at + 8, 6, at, 6], [at, 6, at, 0]].map(([x0, y0, x1, y1]) => [x0, y0, x1, y1]),
  rooms: [{ key: id + '-room', name: id, rects: [[at + 0.15, 0.15, at + 7.85, 5.85]] }],
  ...extra,
});
const house = (floors: object[], site: object = {}) => normalize({ house: 'T', floors, site } as never);
const codes = (h: ReturnType<typeof house>) => houseChecks(h).map((c) => c.code);

describe('floors in the same height', () => {
  test('stacked floors are fine, an upper floor inside the lower one is not', () => {
    expect(codes(house([floor('a', 0), floor('b', 2.7)]))).toEqual([]);
    expect(codes(house([floor('a', 0), floor('b', 2.5)]))).toEqual([]);
    for (const z of [0, 0.5, 2.2]) expect(codes(house([floor('a', 0), floor('b', z)]))).toEqual(['floor-overlap']);
    const [c] = houseChecks(house([floor('a', 0), floor('b', 0.5)]));
    expect(c.message).toBe('floors a and b overlap in height: b is at z 0.50 m, below the top of a (z 0.00 m + height 2.50 m = 2.50 m)');
  });

  test('split levels, detached buildings, mezzanines and voids are legitimate', () => {
    expect(codes(house([floor('a', 0), floor('b', 1.25, {}, 8)]))).toEqual([]);                        // beside each other
    expect(codes(house([floor('a', 0), floor('g', 0.5, { building: 'Garage' })]))).toEqual([]);
    const loft = floor('b', 2.4, { rooms: [{ key: 'loft', name: 'Loft', rects: [[0.15, 0.15, 3, 5.85]] }] });
    expect(codes(house([floor('a', 0, { height: 5 }), loft]))).toEqual([]);                             // a mezzanine
    expect(codes(house([floor('a', 0, { height: 5 }), floor('b', 2.4, { voids: [{ rect: [2, 0.5, 7.5, 5.5] }] })]))).toEqual([]);
    expect(codes(house([floor('a', 0, { height: 5 }), floor('b', 2.4)]))).toEqual(['floor-overlap']);   // a whole floor is no mezzanine
  });
});

describe('far off', () => {
  const plot = { plot: [-10, -10, 20, 16] };
  const things = (at: number[]) => ({ furniture: [{ type: 'sofa', id: 'sofa', at }] });

  test('an item, a wall and an outdoor thing far off the plot are named, with where and the limit', () => {
    expect(codes(house([floor('a', 0, things([25, 3]))], plot))).toEqual([]);      // outside the plot, not far
    const h = house([floor('a', 0, things([500, 500]))], { ...plot, outdoor: [{ type: 'tree', id: 'oak', at: [-300, 0] }] });
    expect(houseChecks(h).map((c) => c.message)).toEqual([
      'sofa at [500.00 m, 500.00 m] is far off the plot: more than 15.00 m outside it (limit: x -25.00 m to 35.00 m, y -25.00 m to 31.00 m)',
      'oak at [-300.00 m, 0.00 m] is far off the plot: more than 15.00 m outside it (limit: x -25.00 m to 35.00 m, y -25.00 m to 31.00 m)',
    ]);
    const stray = floor('a', 0);
    (stray.walls as number[][]).push([400, 0, 404, 0]);
    expect(houseChecks(house([stray], plot)).map((c) => c.message)[0]).toContain('a.walls[4] at [404');
  });

  test('without a plot it is measured from the house, and a stray wall does not stretch the house', () => {
    const stray = floor('a', 0, things([30, 3]));
    (stray.walls as number[][]).push([400, 0, 404, 0]);
    const h = house([stray]);
    expect(placementLimit(h)!.of).toBe('house');
    expect(houseChecks(h).map((c) => c.code === 'far-off' && c.id)).toEqual(['a.walls[4]']);
    expect(houseChecks(house([floor('a', 0, things([90, 3]))]))[0].message).toContain('far off the house');
  });

  test('no example or template warns', () => {
    for (const dir of examples.filter(existsSync)) for (const name of readdirSync(dir)) {
      const file = join(dir, name, 'house.yaml');
      if (existsSync(file)) expect({ file, checks: houseChecks(loadHouse(readFileSync(file, 'utf8'), { dir: dirname(file) }).house) }).toEqual({ file, checks: [] });
    }
    for (const t of templates()) expect({ id: t.id, checks: houseChecks(loadHouse(makeHouse(t.id, {}, { name: 'T' }), { lenient: true }).house) }).toEqual({ id: t.id, checks: [] });
  });
});

describe('on the command line', () => {
  const villa = readFileSync(join(root, 'examples/small-villa/house.yaml'), 'utf8');
  const copy = () => { const f = join(mkdtempSync(join(tmpdir(), 'checks-')), 'v.yaml'); writeFileSync(f, villa); return f; };
  const run = (args: string[], stdin = '') => {
    const r = Bun.spawnSync(['bun', join(root, 'src/cli/main.ts'), ...args], { stdin: Buffer.from(stdin) });
    return { code: r.exitCode, out: r.stdout.toString() };
  };

  test('edit warns about the thing just moved, check and health keep saying so', () => {
    const file = copy();
    const rev = JSON.parse(run(['inspect', file]).out).revision;
    const batch = JSON.stringify([{ op: 'move', id: 'ground:sofa:sofa', at: [500, 500] }]);
    const edit = run(['edit', file, '--write', '--expect', rev], batch);
    expect(edit.code).toBe(0);
    expect(JSON.parse(edit.out).warnings[0]).toStartWith('ground:sofa:sofa at [500.00 m, 500.00 m] is far off the plot');
    const check = run(['check', file]);
    expect(check.code).toBe(0);
    expect(check.out).toContain('warning: ground:sofa:sofa at [500.00 m');
    expect(run(['health', file]).out).toContain('is far off the plot');
    // another edit does not repeat it
    const next = JSON.parse(run(['inspect', file]).out).revision;
    const other = JSON.parse(run(['edit', file, '--expect', next], JSON.stringify([{ op: 'move', id: 'ground:box:cushion-1', at: [1.55, 1.03] }])).out);
    expect(other.warnings.join()).not.toContain('far off');
  });

  test('inspect gives an opening its own bounds, on every wall of the examples', async () => {
    const file = copy();
    const { result } = await inspect([file, '--kind', 'opening', '--limit', '100', '--fields', 'id,width,bounds']) as { result: { id: string; width?: number; bounds: number[] }[] };
    expect(result.length).toBeGreaterThan(5);
    for (const o of result.filter((o) => o.width !== undefined)) {
      const [x0, y0, x1, y1] = o.bounds, curved = o.id.startsWith('dining-bay');   // a curved wall's piece is not axis-aligned
      expect(Math.hypot(x1 - x0, y1 - y0)).toBeLessThan(o.width! + 0.5);
      if (curved) expect(Math.max(x1 - x0, y1 - y0)).toBeGreaterThan(o.width! * 0.65);
      else expect(Math.max(x1 - x0, y1 - y0)).toBeCloseTo(o.width!, 3);
    }
  });
});

describe('an opening wider than its wall', () => {
  const src = 'house: T\nfloors:\n  - id: a\n    z: 0\n    walls:\n      - {from: [0, 0], to: [10, 0]}\n';

  test('the refusal gives both widths', () => {
    expect(() => stageCommands(src, [{ op: 'opening.add', wall: 'a.walls[0]', kind: 'door', width: 25, from_start: 0 }], false))
      .toThrow('25.00 m door is wider than the 10.00 m wall');
    // free editing (#914): a file with one loads, the opening built as wide as the wall; the house check names it
    const op = normalize({ floors: [{ id: 'a', walls: [{ from: [0, 0], to: [10, 0], openings: [{ type: 'door', offset: 0, width: 25 }] }] }] } as never).floors[0]!.walls[0]!.ops[0]!;
    expect([op.a, op.b]).toEqual([0, 10]);
  });

  test('a wall too short to cut says so', () => {
    expect(() => stageCommands(src.replace('[10, 0]', '[0.08, 0]'), [{ op: 'wall.split', wall: 'a.walls[0]', at: 0.04 } as never], false))
      .toThrow('too short to cut');
  });
});
