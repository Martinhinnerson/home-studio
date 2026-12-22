import { expect, test, describe } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any);
const walls = (r: any, fi = 0) => r.document.raw().floors[fi].walls;

describe('friction B: wall.add', () => {
  test('a finish on a chain applies to the segments it suits', () => {
    const r = stage([{ op: 'wall.add', floor: 'upper', points: [[0, 0], [5, 0], [5, 4]], finish: { n: 'wall_tiles', e: '#336699' } }]);
    const w = walls(r, 1);
    expect(w[0].finish).toEqual({ n: 'wall_tiles' });
    expect(w[1].finish).toEqual({ e: '#336699' });
  });
  test('extend, top, facade and out go on the new walls', () => {
    const r = stage([{ op: 'wall.add', floor: 'upper', from: [1, 1], to: [2, 1], thickness: 0.6, extend: false, top: '2 m', facade: 'brick', out: 'n' }]);
    expect(walls(r, 1)[0]).toMatchObject({ extend: false, top: 2, facade: 'brick', out: 'n' });
    expect(() => stage([{ op: 'wall.add', floor: 'upper', from: [1, 1], to: [2, 1], extend: 'no' }])).toThrow();
  });
});

describe('friction B: openings', () => {
  test('at [x, y] is projected onto the wall; hinge takes a compass side', () => {
    const r = stage([{ op: 'opening.add', wall: 'main.walls[1]', kind: 'door', width: 0.9, at: [6.1, 2], door: { hinge: 'n' } }]);
    const o = walls(r)[1].openings[0];
    expect(o.offset).toBe(1.55);
    expect(o.door.hinge).toBe('start');                       // wall 1 runs north to south: its `from` is the north end
    const r2 = stage([{ op: 'opening.add', wall: 'main.walls[1]', kind: 'door', width: 0.9, centre: 2, door: { hinge: 's' } }]);
    expect(walls(r2)[1].openings[0].door.hinge).toBe('end');
    const r3 = stage([{ op: 'opening.add', wall: 'main.walls[2]', kind: 'door', width: 0.9, centre: 3, door: { hinge: 'e' } }]);
    expect(walls(r3)[2].openings[0].door.hinge).toBe('start'); // wall 2 runs west: its `from` is the east end
  });
  test('at is refused far from the wall, and a compass hinge on the wrong axis', () => {
    expect(() => stage([{ op: 'opening.add', wall: 'main.walls[1]', kind: 'door', at: [3, 2] }])).toThrow(/from the wall/);
    expect(() => stage([{ op: 'opening.add', wall: 'main.walls[1]', kind: 'door', centre: 2, door: { hinge: 'e' } }])).toThrow(/east-west/);
    expect(() => stage([{ op: 'opening.add', wall: 'main.walls[1]', kind: 'door', centre: 2, at: [6, 2] }])).toThrow(/at or one of/);
  });

  // a 2 m stem T-joins the north wall at x=3 (thickness 0.1: its faces are at 2.95 and 3.05)
  const tee = (extra: unknown[]) => stage([{ op: 'wall.add', floor: 'main', from: [3, 0], to: [3, 2], thickness: 0.1 }, ...extra]);
  test('an opening flush against a T-join is a warning; a sliver of wall is an error; an overlap is an error', () => {
    const flush = tee([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'door', width: 0.9, from_start: 3.05 }]);
    expect((flush.changes.find((c: any) => c.op === 'opening.add') as any).warnings?.[0]).toMatch(/need 10\.0 cm/);
    expect(() => tee([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 0.9, from_start: 3.1 }])).toThrow(/need 10\.0 cm/);
    expect(() => tee([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 0.9, from_start: 2.5 }])).toThrow(/occupies/);
  });
  test('an open passage within 10 cm of a joining wall is a warning', () => {
    const r = tee([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'open', width: 0.9, from_start: 3.1 }]);
    expect((r.changes.find((c: any) => c.op === 'opening.add') as any).warnings?.[0]).toMatch(/need 10\.0 cm/);
  });
});

describe('friction B: room.add from_click', () => {
  test('free-standing walls inside the room are ignored', () => {
    const r = stage([
      { op: 'wall.add', floor: 'main', points: [[2, 1], [3, 1], [3, 2], [2, 2]], closed: true },
      { op: 'room.add', floor: 'main', key: 'hall', from_click: [5, 3] },
    ]);
    const room = r.document.raw().floors[0].rooms.find((x: any) => x.key === 'hall');
    expect(room.rects ?? room.points).toBeDefined();
  });
  test('steps between walls under 1 cm do not stop it (points closer than 1 cm merge)', () => {
    const r = stage([
      { op: 'wall.add', floor: 'main', from: [0, 1], to: [3, 1], thickness: 0.1 },
      { op: 'wall.add', floor: 'main', from: [3, 1], to: [6, 1], thickness: 0.108 },
      { op: 'room.add', floor: 'main', key: 'hall', from_click: [3, 2] },
    ]);
    const room = r.document.raw().floors[0].rooms.find((x: any) => x.key === 'hall');
    expect(room).toBeDefined();
  });
});
