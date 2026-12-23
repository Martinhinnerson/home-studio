import { describe, expect, test } from 'bun:test';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { followRooms } from '../src/core/ops/room-follow.ts';
import { roomGeometry } from '../src/geom/room-geometry.ts';

const wrap = (walls: string[], rooms: string[]) => `# a made-up floor
house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
${walls.map((w) => `      - ${w}`).join('\n')}
    rooms:
${rooms.map((r) => `      - ${r}`).join('\n')}
`;
const w = (x0: number, y0: number, x1: number, y1: number, extra = '') => `{from: [${x0}, ${y0}], to: [${x1}, ${y1}]${extra}}`;

const SHELL = [w(0, 0, 10, 0), w(10, 0, 10, 8), w(10, 8, 0, 8), w(0, 8, 0, 0)];
// walls: 4 = long y=4.6, 5 = x=6 below it, 6 = x=3.5 and 7 = x=6.5 above
const VILLA = wrap(
  [...SHELL, w(0, 4.6, 10, 4.6), w(6, 0, 6, 4.6), w(3.5, 4.6, 3.5, 8), w(6.5, 4.6, 6.5, 8)],
  [
    '{key: living, name: Living room, rects: [[0, 0, 6, 4.6]]}   # by the garden',
    '{key: kitchen, name: Kitchen, rects: [[6, 0, 10, 4.6]]}',
    '{key: bed, name: Bedroom, rects: [[0, 4.6, 3.5, 8]]}',
    '{key: hall, name: Hall, rects: [[3.5, 4.6, 6.5, 8]]}',
    '{key: bath, name: Bathroom, rects: [[6.5, 4.6, 10, 8]]} # tiled',
  ],
);
// a divider at x=4 that stops at y=3: the rest of the line between the two rooms is open
const OPEN = wrap([...SHELL, w(4, 0, 4, 3)], [
  '{key: a, rects: [[0, 0, 4, 8]]}',
  '{key: b, rects: [[4, 0, 10, 8]]}',
]);

const stage = (text: string, ...c: unknown[]) => {
  const r = stageCommands(text, c as EditCommand[]);
  const floor = r.document.raw().floors[0];
  return { text: r.document.toString(), change: r.changes[0] as any, walls: floor.walls as any[], rooms: Object.fromEntries((floor.rooms as any[]).map((x) => [x.key, x])) };
};
const area = (room: any) => roomGeometry(room).area;
const lineOf = (text: string, key: string) => text.split('\n').find((l) => l.includes(`key: ${key}`));

describe('rooms follow walls', () => {
  test('a shared divider updates both rooms, keeps the area and leaves the rest byte for byte', () => {
    const r = stage(VILLA, { op: 'wall.move', wall: 'main.walls[5]', by: [0.5, 0] });
    expect(r.rooms.living.rects).toEqual([[0, 0, 6.5, 4.6]]);
    expect(r.rooms.kitchen.rects).toEqual([[6.5, 0, 10, 4.6]]);
    expect(area(r.rooms.living) + area(r.rooms.kitchen)).toBeCloseTo(46, 6);
    expect(r.change.rooms).toEqual(['living', 'kitchen']);
    for (const key of ['bed', 'hall', 'bath']) expect(lineOf(r.text, key)).toBe(lineOf(VILLA, key)!);
    expect(r.text).toContain('# a made-up floor');
    expect(lineOf(r.text, 'living')).toContain('# by the garden');
  });

  test('a long wall with T-junctions takes all five rooms with it', () => {
    const r = stage(VILLA, { op: 'wall.move', wall: 'main.walls[4]', by: [0, 0.4] });
    expect(r.change.rooms).toEqual(['living', 'kitchen', 'bed', 'hall', 'bath']);
    expect(r.rooms.living.rects).toEqual([[0, 0, 6, 5]]);
    expect(r.rooms.hall.rects).toEqual([[3.5, 5, 6.5, 8]]);
    expect(['living', 'kitchen', 'bed', 'hall', 'bath'].reduce((a, k) => a + area(r.rooms[k]), 0)).toBeCloseTo(80, 6);
  });

  test('the open part of a divider goes along', () => {
    const r = stage(OPEN, { op: 'wall.move', wall: 'main.walls[4]', by: [1, 0] });
    expect(r.rooms.a.rects).toEqual([[0, 0, 5, 8]]);
    expect(r.rooms.b.rects).toEqual([[5, 0, 10, 8]]);
  });

  test('a wall that only gets longer or shorter changes no room', () => {
    const r = stage(OPEN, { op: 'wall.move-end', wall: 'main.walls[4]', end: 'to', at: [4, 5] });
    expect(r.change.rooms).toBeUndefined();
    expect(lineOf(r.text, 'a')).toBe(lineOf(OPEN, 'a')!);
  });

  test('two walls along one edge: moving one leaves a jog', () => {
    const at = (x: number, y0: number, y1: number) => ({ old: [[x, y0], [x, y1]] as [[number, number], [number, number]], next: [[x, y0], [x, y1]] as [[number, number], [number, number]], thickness: 0.1 });
    const first = { ...at(4, 0, 3), next: [[5, 0], [5, 3]] as [[number, number], [number, number]] };
    const r = followRooms([{ key: 'a', rects: [[0, 0, 4, 8]] }], [first, at(4, 3.5, 8)]);
    expect(r.changed).toEqual([{ index: 0, shape: { points: [[0, 0], [5, 0], [5, 3.5], [4, 3.5], [4, 8], [0, 8]] } }]);
  });

  test('a rotated wall end takes the corner of a points room', () => {
    const text = wrap([w(0, 0, 4, 0), w(4, 0, 4, 3), w(4, 3, 0, 3), w(0, 3, 0, 0)], ['{key: a, points: [[0, 0], [4, 0], [4, 3], [0, 3]]}']);
    const r = stage(text, { op: 'wall.move-end', wall: 'main.walls[1]', end: 'to', at: [5, 3] });
    expect(r.rooms.a.points).toEqual([[0, 0], [4, 0], [5, 3], [0, 3]]);
    expect(r.rooms.a.rects).toBeUndefined();
  });

  test('a rect room that stops being a rect gets points', () => {
    const text = wrap([w(0, 0, 4, 0), w(4, 0, 4, 3), w(4, 3, 0, 3), w(0, 3, 0, 0)], ['{key: a, rects: [[0, 0, 4, 3]]}']);
    const r = stage(text, { op: 'wall.move-end', wall: 'main.walls[1]', end: 'to', at: [5, 3] });
    expect(r.rooms.a).toEqual({ key: 'a', points: [[0, 0], [4, 0], [5, 3], [0, 3]] });
  });

  test('a room drawn on wall faces keeps its offset', () => {
    const text = wrap([...SHELL, w(4, 0, 4, 8, ', thickness: 0.2')], ['{key: a, rects: [[0.1, 0.1, 3.9, 7.9]]}', '{key: b, rects: [[4.1, 0.1, 9.9, 7.9]]}']);
    const r = stage(text, { op: 'wall.move', wall: 'main.walls[4]', by: [-1, 0] });
    expect(r.rooms.a.rects).toEqual([[0.1, 0.1, 2.9, 7.9]]);
    expect(r.rooms.b.rects).toEqual([[3.1, 0.1, 9.9, 7.9]]);
  });

  test('a room of several rects follows as one outline', () => {
    const text = wrap([...SHELL, w(10, 0, 10, 4)], ['{key: l, rects: [[0, 0, 10, 4], [0, 4, 4, 8]]}']);
    const r = stage(text, { op: 'wall.move', wall: 'main.walls[1]', by: [1, 0], detach: false });
    expect(r.rooms.l.rects).toBeUndefined();
    expect(r.rooms.l.points).toEqual([[0, 0], [11, 0], [11, 4], [4, 4], [4, 8], [0, 8]]);
  });

  test('keep_rooms and detach leave rooms alone', () => {
    for (const flag of ['keep_rooms', 'detach']) {
      const r = stage(VILLA, { op: 'wall.move', wall: 'main.walls[5]', by: [0.5, 0], [flag]: true });
      expect(r.change.rooms).toBeUndefined();
      expect(r.rooms.living.rects).toEqual([[0, 0, 6, 4.6]]);
    }
    const e = stage(VILLA, { op: 'wall.move-end', wall: 'main.walls[5]', end: 'to', at: [6.5, 4.6], keep_rooms: true });
    expect(e.rooms.kitchen.rects).toEqual([[6, 0, 10, 4.6]]);
  });

  test('group.move: a selected room is translated once, a fixed one stays, the others follow', () => {
    const r = stage(VILLA, { op: 'group.move', refs: ['main.walls[5]', 'main.rooms[1]'], by: [0.5, 0] });
    expect(r.rooms.kitchen.rects).toEqual([[6.5, 0, 10.5, 4.6]]);
    expect(r.rooms.living.rects).toEqual([[0, 0, 6.5, 4.6]]);
    expect(r.change.rooms).toEqual(['living']);
    const f = stage(VILLA, { op: 'group.move', refs: ['main.walls[5]'], by: [0.5, 0], fixed: ['main.rooms[0]'] });
    expect(f.rooms.living.rects).toEqual([[0, 0, 6, 4.6]]);
    expect(f.rooms.kitchen.rects).toEqual([[6.5, 0, 10, 4.6]]);
  });

  test('a move that would close a room is refused', () => {
    expect(() => stage(VILLA, { op: 'wall.move', wall: 'main.walls[5]', by: [4.5, 0] })).toThrow("the wall would close the room 'Kitchen'");
    expect(() => stage(VILLA, { op: 'room.move-side', room: 'kitchen', side: 'w', by: -4, keep_walls: true })).toThrow(/close the room 'Kitchen'/);
    expect(() => stage(VILLA, { op: 'room.move-side', room: 'kitchen', sides: [{ side: 'w', by: -5 }, { side: 'n', by: -6 }], keep_walls: true })).toThrow(/close the room/);
  });
});

describe('room.move-side', () => {
  test('by letter moves the wall and every room along it', () => {
    const r = stage(VILLA, { op: 'room.move-side', room: 'living', side: 'e', by: '50 cm' });
    expect(r.walls[5]).toEqual(expect.objectContaining({ from: [6.5, 0], to: [6.5, 4.6] }));
    expect(r.rooms.living.rects).toEqual([[0, 0, 6.5, 4.6]]);
    expect(r.rooms.kitchen.rects).toEqual([[6.5, 0, 10, 4.6]]);
    expect(r.change).toMatchObject({ op: 'room.move-side', id: 'living', walls: ['main.walls[5]'], rooms: ['living', 'kitchen'] });
  });

  test('walls that carry on the straight line of a side move with it, so none is left slanted', () => {
    // the joint at x=8 has no crossing wall (where one stands, the next wall stays: test/wall-split.test.ts)
    const split = VILLA.replace(w(0, 4.6, 10, 4.6), w(0, 4.6, 8, 4.6)).replace('    rooms:', `      - ${w(8, 4.6, 10, 4.6)}\n    rooms:`);
    const r = stage(split, { op: 'room.move-side', room: 'living', side: 'n', by: 0.3 });
    expect(r.walls[4]).toEqual(expect.objectContaining({ from: [0, 4.9], to: [8, 4.9] }));
    expect(r.walls[8]).toEqual(expect.objectContaining({ from: [8, 4.9], to: [10, 4.9] }));
    expect(Object.values(r.rooms).every((x: any) => x.rects)).toBe(true);
    expect(Object.values(r.rooms).reduce((n: number, x) => n + area(x), 0)).toBeCloseTo(80, 3);
  });

  test('by edge index; a negative length moves inward', () => {
    const r = stage(VILLA, { op: 'room.move-side', room: 'kitchen', side: 3, by: -1 });
    expect(r.rooms.kitchen.rects).toEqual([[7, 0, 10, 4.6]]);
    expect(r.rooms.living.rects).toEqual([[0, 0, 7, 4.6]]);
  });

  test('two sides drag a corner in one step', () => {
    const r = stage(VILLA, { op: 'room.move-side', room: 'living', sides: [{ side: 'e', by: 0.5 }, { side: 'n', by: 0.4 }] });
    expect(r.rooms.living.rects).toEqual([[0, 0, 6.5, 5]]);
    expect(r.rooms.kitchen.rects).toEqual([[6.5, 0, 10, 5]]);
    expect(r.rooms.hall.rects).toEqual([[3.5, 5, 6.5, 8]]);
    expect(r.walls[5]).toEqual(expect.objectContaining({ from: [6.5, 0], to: [6.5, 5] }));
    expect(r.walls[4]).toEqual(expect.objectContaining({ from: [0, 5], to: [10, 5] }));
  });

  test('a side without a wall moves the line and the rooms sharing it', () => {
    const text = wrap(SHELL, ['{key: a, rects: [[0, 0, 4, 8]]}', '{key: b, rects: [[4, 0, 10, 8]]}']);
    const r = stage(text, { op: 'room.move-side', room: 'a', side: 'e', by: 1 });
    expect(r.rooms.a.rects).toEqual([[0, 0, 5, 8]]);
    expect(r.rooms.b.rects).toEqual([[5, 0, 10, 8]]);
    expect(r.change.walls).toEqual([]);
    expect(r.change.rooms).toEqual(['a', 'b']);
  });

  test('a partly walled side moves the wall and the open part', () => {
    const r = stage(OPEN, { op: 'room.move-side', room: 'b', side: 'w', by: 1 });
    expect(r.walls[4].from).toEqual([3, 0]);
    expect(r.rooms.a.rects).toEqual([[0, 0, 3, 8]]);
    expect(r.rooms.b.rects).toEqual([[3, 0, 10, 8]]);
  });

  test('keep_walls reshapes this room only', () => {
    const r = stage(VILLA, { op: 'room.move-side', room: 'living', side: 'e', by: -1, keep_walls: true });
    expect(r.rooms.living.rects).toEqual([[0, 0, 5, 4.6]]);
    expect(r.rooms.kitchen.rects).toEqual([[6, 0, 10, 4.6]]);
    expect(r.walls[5].from).toEqual([6, 0]);
    expect(r.change).toMatchObject({ walls: [], rooms: ['living'] });
  });

  test('openings in the moved wall and the walls it stretches keep their place', () => {
    const text = wrap([w(0, 0, 4, 0), w(4, 0, 4, 3, ', openings: [{type: window, offset: 1, width: 1}]'), w(4, 3, 0, 3), w(0, 3, 0, 0)], ['{key: a, rects: [[0, 0, 4, 3]]}']);
    const r = stage(text, { op: 'room.move-side', room: 'a', side: 'e', by: 1 });
    expect(r.walls[1].openings[0]).toMatchObject({ offset: 1, width: 1 });
    expect(r.rooms.a.rects).toEqual([[0, 0, 5, 3]]);
  });

  test('a side that cannot be named is refused', () => {
    const l = wrap(SHELL, ['{key: l, points: [[0, 0], [10, 0], [10, 4], [4, 4], [4, 8], [0, 8]]}']);
    expect(() => stage(l, { op: 'room.move-side', room: 'l', side: 'n', by: 1 })).toThrow(/more than one edge .* faces n/);
    expect(() => stage(l, { op: 'room.move-side', room: 'l', side: 9, by: 1 })).toThrow(/edges 0 to 5/);
    expect(() => stage(l, { op: 'room.move-side', room: 'l', side: 'up', by: 1 })).toThrow(/n, e, s, w/);
    expect(() => stage(l, { op: 'room.move-side', room: 'l', by: 1, sides: [] })).toThrow(/side and by, or sides/);
  });
});

describe('confirmed measurements (#362)', () => {
  test('a confirmed room size refuses a wall move or a side that would resize it; the document stays', () => {
    const marked = stage(VILLA, { op: 'confirm', id: 'kitchen', quantities: ['size'] }).text;
    for (const c of [
      { op: 'wall.move', wall: 'main.walls[5]', by: [0.5, 0] },
      { op: 'group.move', refs: ['main.walls[5]'], by: [0.5, 0] },
      { op: 'room.move-side', room: 'living', side: 'e', by: 0.5 },                    // the neighbour's side
    ]) expect(() => stage(marked, c)).toThrow(/confirmed/i);
    const other = stage(marked, { op: 'wall.move', wall: 'main.walls[6]', by: [0.5, 0] });   // not on the kitchen
    expect(other.rooms.bed.rects).toEqual([[0, 4.6, 4, 8]]);
    expect(other.rooms.kitchen.rects).toEqual([[6, 0, 10, 4.6]]);
  });
});
