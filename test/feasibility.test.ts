import { expect, test, describe } from 'bun:test';
import { join } from 'node:path';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { checkIsland, checkWidenDoor, FeasibilityError } from '../src/core/feasibility.ts';
import { stageCommands } from '../src/app/commands.ts';

const room = (w: number, d: number, extra = '') => `house: Feasibility
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [${w}, 0]}
      - {from: [${w}, 0], to: [${w}, ${d}]}
      - {from: [${w}, ${d}], to: [0, ${d}]}
      - {from: [0, ${d}], to: [0, 0]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, ${w}, ${d}]]}
${extra}`;
const err = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof FeasibilityError) return e; throw e; } throw new Error('expected a FeasibilityError'); };

describe('island', () => {
  test('a 4.5x4.5 kitchen fits a 2.0x0.9 island at 1.1 m; proposes an item.add', () => {
    const r = checkIsland(room(4.5, 4.5), { room: 'kitchen', size: [2, 0.9] });
    expect(r.feasible).toBe(true);
    expect(r.placements[0].at[0]).toBeCloseTo(2.25, 1);
    expect(r.placements[0].at[1]).toBeCloseTo(2.25, 1);
    expect(r.placements[0].rot).toBe(0);
    expect(r.placements[0].nearest[0].gap).toBeGreaterThanOrEqual(1.1 - 0.01);
    expect(r.ops).toEqual([{ op: 'item.add', floor: 'main', type: 'island', at: r.placements[0].at, rot: 0, size: [2, 0.9, 0.91] }]);
    expect(() => stageCommands(room(4.5, 4.5), r.ops)).not.toThrow();
  });
  test('a 3x3 kitchen does not: evidence names the limiting dimension and walls', () => {
    const r = checkIsland(room(3, 3), { room: 'kitchen', size: [2, 0.9] });
    expect(r.feasible).toBe(false);
    expect(r.ops).toEqual([]);
    const rot0 = r.evidence.orientations.find(o => o.rot === 0)!;
    const y = rot0.axes.find(a => a.axis === 'y')!;
    expect(y.required).toBeCloseTo(3.1, 2);
    expect(y.free).toBeCloseTo(2.88, 1);
    expect(y.short).toBeGreaterThan(0.15);
    expect(y.limitedBy.every(n => n.kind === 'wall')).toBe(true);
    expect(r.summary).toContain('short');
    expect(r.evidence.bestAchievable!.clearance).toBeLessThan(1.1);
    expect(r.evidence.bestAchievable!.limitedBy[0].id).toMatch(/main\.walls\[\d\]/);
  });
  test('furniture in the way: a counter run takes the free depth, naming the counter', () => {
    const counter = '    furniture:\n      - {id: counter, type: box, at: [2, 0.45], size: [3.6, 0.9, 0.9]}\n';
    const r = checkIsland(room(4.5, 4, counter), { room: 'kitchen', size: [2, 0.9] });
    expect(r.feasible).toBe(false);
    expect(JSON.stringify(r.evidence)).toContain('counter');
    expect(checkIsland(room(4.5, 4, counter), { room: 'kitchen', size: [2, 0.9], clearance: 0.8 }).feasible).toBe(true);
  });
  test('unknown room is not_found', () => {
    expect(err(() => checkIsland(room(4.5, 4.5), { room: 'attic', size: [2, 0.9] })).code).toBe('not_found');
  });
});

const door = (off: number, extra = '', len = 6, wallPart = `{type: door, offset: ${off}, width: 0.8}`) => `house: Feasibility
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [${len}, 0], openings: [${wallPart}]}
      - {from: [${len}, 0], to: [${len}, 4]}
      - {from: [${len}, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
${extra}    rooms:
      - {key: r, name: R, rects: [[0, 0, ${len}, 4]]}
`;

describe('widen-door', () => {
  test('mid-wall: widens in place, quantities for the extra wall', () => {
    const src = door(2.5);
    const r = checkWidenDoor(src, { opening: 'main.walls[0].openings[0]', width: 1.0 });
    expect(r.feasible).toBe(true);
    expect(r.move!.by).toBe(0);
    expect(r.quantities!.removeLength).toBeCloseTo(0.2, 3);
    expect(r.quantities!.lintelSpan).toBe(1);
    expect(r.quantities!.removeArea).toBeCloseTo(0.2 * r.quantities!.height, 3);
    expect(r.verified).toBe(true);
    const staged = stageCommands(src, r.ops);
    expect(staged.changes.at(-1)).toMatchObject({ width: 1 });
  });
  test('near a corner: needs a shift; ops stage and land inside the allowed window', () => {
    const src = door(0.2);
    const r = checkWidenDoor(src, { opening: 'main.walls[0].openings[0]', width: 1.2 });
    expect(r.feasible).toBe(true);
    expect(r.move!.by).toBeGreaterThan(0.1);
    expect(r.move!.newSpan[0]).toBeGreaterThanOrEqual(r.evidence.allowed[0] - 1e-6);
    expect(r.evidence.limiters[0].kind).toBe('corner');
    expect(r.verified).toBe(true);
    expect(r.quantities!.infillLength).toBe(0);   // the new opening swallows the old one
    const staged = stageCommands(src, r.ops);
    expect(staged.changes.at(-1)).toMatchObject({ offset: r.move!.from, width: 1.2 });
  });
  test('wall too short even when shifted: infeasible, widest that fits', () => {
    const r = checkWidenDoor(door(0.2, '', 1.5), { opening: 'main.walls[0].openings[0]', width: 1.4 });
    expect(r.feasible).toBe(false);
    expect(r.width.max).toBeLessThan(1.4);
    expect(r.ops).toEqual([]);
  });
  test('a T-junction on both sides makes it infeasible and names the stem wall', () => {
    const stems = '      - {from: [1.9, 0], to: [1.9, 4]}\n      - {from: [3.1, 0], to: [3.1, 4]}\n';
    const src = door(2.05, stems);
    const ok = checkWidenDoor(src, { opening: 'main.walls[0].openings[0]', width: 1.0 });
    expect(ok.feasible).toBe(false);
    expect(ok.evidence.limiters.map(l => l.kind)).toEqual(['t-junction', 't-junction']);
    expect(ok.evidence.limiters[0].id).toBe('main.walls[4]');
    expect(ok.evidence.limiters[1].id).toBe('main.walls[5]');
    expect(ok.width.max).toBeLessThan(1.0);
    expect(ok.summary).toContain('main.walls[4]');
  });
  test('a neighbouring window limits it; opening ids resolve from the file order', () => {
    const src = door(3, '', 6, `{type: window, offset: 1, width: 1}, {type: door, offset: 3, width: 0.8}`);
    const r = checkWidenDoor(src, { opening: 'main.walls[0].openings[1]', width: 1.0 });
    expect(r.feasible).toBe(true);
    const tight = checkWidenDoor(door(2.2, '', 6, `{type: door, offset: 2.2, width: 0.8}, {type: window, offset: 1, width: 1}`), { opening: 'main.walls[0].openings[0]', width: 1.2 });
    expect(tight.evidence.limiters[0]).toMatchObject({ kind: 'opening', id: 'main.walls[0].openings[1]' });
  });
  test('unknown opening is not_found', () => {
    expect(err(() => checkWidenDoor(door(2), { opening: 'main.walls[0].openings[9]', width: 1 })).code).toBe('not_found');
  });
});

describe('CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'feas-'));
  const f = join(dir, 'h.yaml');
  writeFileSync(f, room(4.5, 4.5));
  const cmd = join(import.meta.dir, '../src/cli/main.ts');
  const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, 'feasible', f, ...a]); return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
  test('island --json: exit 0 feasible, 6 infeasible', () => {
    const ok = run('island', '--room', 'kitchen', '--size', '2.0x0.9', '--json');
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.out).feasible).toBe(true);
    const no = run('island', '--room', 'kitchen', '--size', '3.5x0.9', '--json');
    expect(no.status).toBe(6);
    expect(JSON.parse(no.out).feasible).toBe(false);
    expect(run('island', '--room', 'nope', '--size', '2x1').status).toBe(4);
    expect(run('island', '--size', '2x1').status).toBe(2);
  });
  test('widen-door text output', () => {
    const g = join(dir, 'd.yaml');
    writeFileSync(g, door(0.2));
    const p = Bun.spawnSync([process.execPath, cmd, 'feasible', g, 'widen-door', 'main.walls[0].openings[0]', '--width', '1.2']);
    expect(p.exitCode).toBe(0);
    expect(p.stdout.toString()).toContain('quantities');
    rmSync(dir, { recursive: true, force: true });
  });
});
