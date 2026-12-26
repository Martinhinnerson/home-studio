import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { assess } from '../src/core/feasibility-checks.ts';
import { checkWidenDoor } from '../src/core/feasibility.ts';
import { createAlt } from '../src/cli/alt.ts';

// a fictional 6 x 4 m room: a door in the south wall, a window in the east wall
const house = (furniture: string, rooms = '      - {id: living, key: living, name: Living, rects: [[0, 0, 6, 4]]}') => `house: Checks
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], openings: [{id: d1, type: door, offset: 2.5, width: 0.8}]}
      - {id: w-e, from: [6, 0], to: [6, 4], openings: [{id: win, type: window, offset: 1.5, width: 1}]}
      - {id: w-n, from: [6, 4], to: [0, 4]}
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
${rooms}
    furniture:
${furniture}`;
const run = (furniture: string, rooms?: string) => { const l = loadHouse(house(furniture, rooms), { lenient: true }); expect(l.problems).toEqual([]); return assess(l.house); };
const TABLE = '      - {id: table, type: table, at: [2, 2.6], size: [1.4, 0.8, 0.75]}\n';

describe('seating pull-out', () => {
  test('a chair with its back to a wall is flagged with the free room; one in the open is not', () => {
    const a = run(TABLE.replace('2.6', '3.2') + '      - {id: c1, type: chair, at: [2, 3.85], size: [0.45, 0.45, 0.9], rot: 180}\n      - {id: c2, type: chair, at: [2, 2.55], size: [0.45, 0.45, 0.9]}\n');
    expect(a.seating.map(s => s.seat)).toEqual(['c1']);
    expect(a.seating[0]).toMatchObject({ at: 'table', need: 0.75 });
    expect(a.seating[0].free).toBeGreaterThan(0.2);
    expect(a.seating[0].free).toBeLessThan(0.5);
    expect(a.seating[0].by[0].kind).toBe('wall');
  });
  test('a sideboard behind a stool at an island blocks it', () => {
    const a = run('      - {id: island, type: island, at: [3, 2], size: [1.8, 0.9, 0.91]}\n      - {id: s1, type: stool, at: [3, 2.7], size: [0.4, 0.4, 0.75]}\n      - {id: sb, type: sideboard, at: [3, 3.3], size: [1.6, 0.45, 0.8]}\n');
    expect(a.seating[0]).toMatchObject({ seat: 's1', at: 'island' });
    expect(a.seating[0].by.map(h => h.id)).toContain('sb');
  });
});

describe('appliance doors', () => {
  test('a fridge facing a bookcase 0.25 m away is blocked; a dishwasher facing open floor is not', () => {
    const a = run('      - {id: fridge, type: fridge, at: [0.4, 1.5], size: [0.6, 0.6, 1.8], rot: -90}\n      - {id: shelf, type: bookcase, at: [1.4, 1.5], size: [0.9, 0.35, 2]}\n      - {id: dw, type: dishwasher, at: [4, 3.65], size: [0.6, 0.6, 0.85], rot: 180}\n');
    expect(a.appliances.map(x => x.item)).toEqual(['fridge']);
    expect(a.appliances[0].free).toBeCloseTo(0.25, 2);
    expect(a.appliances[0].by[0].id).toBe('shelf');
  });
});

describe('windows', () => {
  test('a tall wardrobe in front of the window is flagged; a low sofa is not', () => {
    expect(run('      - {id: sofa, type: sofa, at: [5.5, 2], size: [2, 0.9, 0.8], rot: 90}\n').windows.blocked).toEqual([]);
    const a = run('      - {id: wardrobe, type: wardrobe, at: [5.7, 2], size: [1.2, 0.6, 2], rot: 90}\n');
    expect(a.windows.blocked).toHaveLength(1);
    expect(a.windows.blocked[0]).toMatchObject({ by: 'wardrobe', room: 'main/living' });
  });
  test('a habitable room without a window is flagged; a bathroom is not', () => {
    const rooms = '      - {key: bedroom, name: Bedroom, rects: [[0, 0, 3, 4]]}\n      - {key: bath, name: Bathroom, rects: [[3, 0, 6, 4]]}';
    const a = run('      []\n', rooms.replace('[[3, 0, 6, 4]]', '[[3, 0, 6, 4]]'));
    // the window is in the east wall: the bathroom has it, the bedroom has none
    expect(a.windows.dark.map(d => d.room)).toEqual(['main/bedroom']);
    const b = run('      []\n', '      - {key: bedroom, name: Bedroom, rects: [[3, 0, 6, 4]]}\n      - {key: bath, name: Bathroom, rects: [[0, 0, 3, 4]]}');
    expect(b.windows.dark).toEqual([]);
  });
});

describe('door swings', () => {
  test('widening a door re-checks its leaf: a plant beside it is hit only at the new width', () => {
    const src = house('      - {id: plant, type: box, at: [3.45, 0.5], size: [0.3, 0.3, 0.5]}\n');
    const now = loadHouse(src, { lenient: true });
    expect(assess(now.house).doors).toEqual([]);
    const r = checkWidenDoor(src, { opening: 'main.walls[0].openings[0]', width: 1.2 });
    expect(r.feasible).toBe(true);
    expect(r.swing).toMatchObject({ checked: true, clear: false, before: 0 });
    expect(r.swing!.conflicts.map(c => c.by.id)).toContain('plant');
    expect(r.summary).toContain('plant');
    const free = checkWidenDoor(house('      []\n'), { opening: 'main.walls[0].openings[0]', width: 1.0 });
    expect(free.swing).toMatchObject({ checked: true, clear: true, conflicts: [] });
  });
});

describe('compare alternatives', () => {
  test('table and facts: one alternative keeps the furniture, the other moves two pieces and blocks the window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'feas-cmp-'));
    try {
      const f = join(dir, 'h.yaml');
      writeFileSync(f, house(TABLE + '      - {id: shelf, type: bookcase, at: [0.5, 1], size: [0.9, 0.35, 2], rot: 90}\n'));
      writeFileSync(join(dir, 'costs.yaml'), 'floor_m2: 100\nopening: 500\n');
      await createAlt(f, 'keep', { ops: [{ op: 'opening.set', opening: 'main.walls[0].openings[0]', width: 0.9, anchor: 'centre' }] });
      await createAlt(f, 'shuffle', { ops: [{ op: 'item.set', id: 'shelf', at: [5.7, 2] }, { op: 'item.set', id: 'table', at: [2, 1.6] }] });
      const cmd = join(import.meta.dir, '../src/cli/main.ts');
      const p = Bun.spawnSync([process.execPath, cmd, 'feasibility', f, '--compare', 'keep,shuffle', '--costs', join(dir, 'costs.yaml'), '--json']);
      expect(p.stderr.toString()).toBe('');
      expect(p.exitCode).toBe(0);
      const r = JSON.parse(p.stdout.toString());
      expect(r.columns.map((c: any) => c.name)).toEqual(['base', 'keep', 'shuffle']);
      const [base, keep, shuffle] = r.columns;
      expect(base.pass).toBe(true);
      expect(keep.pass).toBe(true);
      expect(keep.furniture).toEqual({ moved: [], removed: [], added: [] });
      expect(keep.scope.openingsAdded).toBe(1);
      expect(shuffle.furniture.moved).toEqual(['shelf', 'table']);
      expect(shuffle.checks.windows).toBe(1);
      expect(shuffle.pass).toBe(false);
      expect(base.cost.total).toBeCloseTo(2281.4 + 1000, 6);   // 5.88 x 3.88 m inside the walls
      expect(r.facts).toContain('keep keeps all furniture in place');
      expect(r.facts).toContain('shuffle needs 2 moves (shelf, table)');
      expect(r.facts.some((x: string) => x.startsWith('shuffle adds 1 problem') && x.includes('shelf'))).toBe(true);
      const t = Bun.spawnSync([process.execPath, cmd, 'feasible', f, '--compare', 'keep,shuffle']);
      const out = t.stdout.toString();
      expect(out).toMatch(/windows\s+pass\s+pass\s+FAIL 1/);
      expect(out).toContain('furniture moved');
      expect(Bun.spawnSync([process.execPath, cmd, 'feasible', f, '--compare', 'nope']).exitCode).toBe(4);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
