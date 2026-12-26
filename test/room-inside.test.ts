// #712: a room's floor inside the walls, worked by hand. Both ways a house file draws rooms (on the walls' centre lines
// or on their inner faces), mixed, slanted, curved, concave, with a stub, a chimney, voids and no walls at all.
import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { PRACTICE_HOUSE } from '../src/app/lesson-steps.ts';
import { addRoomBySize, planRoom, type RoomRequest } from '../src/app/room-by-size.ts';
import { roomSummary } from '../src/app/room-list.ts';
import { planDimensions } from '../src/core/auto-dims.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { insideSide, roomInside } from '../src/geom/room-inside.ts';
import type { P2 } from '../src/core/spec.ts';

const floor = (walls: string, rooms: string, extra = '') => normalize(HouseDocument.parse(`house: Inside
floors:
  - id: g
    z: 0
    walls: [${walls}]
    rooms: [${rooms}]
${extra}`).raw()).floors[0]!;
const of = (walls: string, rooms: string, extra = '') => { const f = floor(walls, rooms, extra); return roomInside(f, f.rooms[0]!); };
const wall = (a: P2, b: P2, t = 0.3, more = '') => `{from: [${a}], to: [${b}], thickness: ${t}${more}}`;
/** Four walls round a box of centre lines. */
const box = (x0: number, y0: number, x1: number, y1: number, t = 0.3) =>
  [wall([x0, y0], [x1, y0], t), wall([x1, y0], [x1, y1], t), wall([x1, y1], [x0, y1], t), wall([x0, y1], [x0, y0], t)].join(', ');
// 4 x 3 m inside: centre lines 0.15 m outside it
const WALLS = box(-0.15, -0.15, 4.15, 3.15);
const centred = '{key: a, rects: [[-0.15, -0.15, 4.15, 3.15]]}', faced = '{key: a, rects: [[0, 0, 4, 3]]}';
const near = (r: { area: number; perimeter: number }, area: number, perimeter: number, d = 3) => { expect(r.area).toBeCloseTo(area, d); expect(r.perimeter).toBeCloseTo(perimeter, d); };

describe('a room inside its walls', () => {
  test('4 x 3 m reads 12 m² and 14 m however it is drawn', () => {
    near(of(WALLS, centred), 12, 14);
    near(of(WALLS, faced), 12, 14);
    near(of(WALLS, '{key: a, points: [[0, -0.15], [4.15, -0.15], [4.15, 3], [0, 3]]}'), 12, 14);   // two sides each way
    expect(of(WALLS, centred).bounds).toEqual([0, 0, 4, 3]);
  });
  test('each wall its own thickness', () => {
    const walls = [wall([0, 0], [5, 0], 0.4), wall([5, 0], [5, 4], 0.1), wall([5, 4], [0, 4], 0.2), wall([0, 4], [0, 0], 0.3)].join(', ');
    near(of(walls, '{key: a, rects: [[0, 0, 5, 4]]}'), (5 - 0.15 - 0.05) * (4 - 0.2 - 0.1), 2 * (4.8 + 3.7));
  });
  test('a door leaves its threshold out of the area, and the boundary runs across it at the wall face', () => {
    const walls = WALLS.replace('thickness: 0.3}', 'thickness: 0.3, openings: [{type: door, offset: 1, width: 0.9}]}');
    near(of(walls, centred), 12, 14);
  });
  test('a partition stub is not floor, and the boundary goes round it', () => {
    // 10 cm thick from the middle of the lower wall, 1 m from its face; the free end runs on by 5 cm, as it is built
    near(of(`${WALLS}, ${wall([2, -0.15], [2, 1], 0.1)}`, centred), 12 - 0.1 * 1.05, 14 + 2 * 1.05);
  });
  test('a chimney in the middle: not floor, its sides are boundary', () => {
    near(of(WALLS, centred, '    blocks: [{rect: [1, 1, 1.6, 1.6]}]'), 12 - 0.36, 14 + 2.4);
  });
  test('a slanted wall', () => {
    // a right triangle with 4 m legs on the centre lines, every wall 0.2 m: x, y >= 0.1 and x + y <= 4 - 0.1 √2
    const walls = [wall([0, 0], [4, 0], 0.2), wall([4, 0], [0, 4], 0.2), wall([0, 4], [0, 0], 0.2)].join(', ');
    const leg = 4 - 0.1 * Math.SQRT2 - 0.2;
    near(of(walls, '{key: a, points: [[0, 0], [4, 0], [0, 4]]}'), (leg * leg) / 2, leg * (2 + Math.SQRT2), 2);
  });
  test('a concave room', () => {
    // an L: 6 x 4 m less a 2 x 2 m corner, all on centre lines of 0.2 m walls
    const pts: P2[] = [[0, 0], [6, 0], [6, 2], [4, 2], [4, 4], [0, 4]];
    const walls = pts.map((p, i) => wall(p, pts[(i + 1) % pts.length]!, 0.2)).join(', ');
    near(of(walls, `{key: a, points: ${JSON.stringify(pts)}}`), 5.8 * 1.8 + 3.8 * 2, 2 * (5.8 + 3.8));
  });
  test('a curved wall: a round room loses a ring as wide as half the wall', () => {
    const half = (a: P2, b: P2) => wall(a, b, 0.2, ', bulge: 2');
    const pts: P2[] = [];
    for (let i = 0; i < 96; i++) pts.push([+(2 * Math.cos((i / 96) * 2 * Math.PI)).toFixed(4), +(2 * Math.sin((i / 96) * 2 * Math.PI)).toFixed(4)]);
    const r = of(`${half([-2, 0], [2, 0])}, ${half([2, 0], [-2, 0])}`, `{key: a, points: ${JSON.stringify(pts)}}`);
    expect(r.area).toBeCloseTo(Math.PI * 1.9 ** 2, 1);
    expect(r.perimeter).toBeCloseTo(2 * Math.PI * 1.9, 1);
  });
  test('no walls, and an open border between two rooms: the outline as it is', () => {
    near(of('', faced), 12, 14);
    const f = floor('', '{key: a, rects: [[0, 0, 4, 3]]}, {key: b, rects: [[4, 0, 6, 3]]}');
    near(roomInside(f, f.rooms[1]!), 6, 10);
  });
  test('a room of rects that touch is one floor', () => {
    near(of('', '{key: a, rects: [[0, 0, 2, 3], [2, 0, 4, 3]]}'), 12, 14);
  });
  test('an outline a few millimetres past a wall adds no sliver', () => {
    near(of(WALLS, '{key: a, rects: [[-0.305, -0.15, 4.15, 3.15]]}'), 12, 14);
  });
  test('a part walled off inside another room is that room\'s, not both', () => {
    // a 2 x 2 m store (centre lines, 0.2 m walls) drawn inside the outline of a 6 x 4 m room with no walls of its own
    const walls = box(1, 1, 3, 3, 0.2), rooms = '{key: a, rects: [[0, 0, 6, 4]]}, {key: b, rects: [[1, 1, 3, 3]]}';
    const f = floor(walls, rooms);
    near(roomInside(f, f.rooms[0]!), 24 - 2.2 * 2.2, 20 + 4 * 2.2);
    near(roomInside(f, f.rooms[1]!), 1.8 * 1.8, 7.2);
  });
  test('a void takes its part of the floor inside the walls, once', () => {
    const r = of(WALLS, centred, '    voids: [{rect: [-0.15, -0.15, 1, 1]}]');
    near(r, 12, 14);
    expect(r.open).toBeCloseTo(1, 4);
    expect(r.net).toBeCloseTo(11, 4);
  });
  test('walls change, the answer with them', () => {
    const f = floor(WALLS, centred);
    expect(roomInside(f, f.rooms[0]!).area).toBe(12);
    f.walls = [];
    expect(roomInside(f, f.rooms[0]!).area).toBeCloseTo(4.3 * 3.3, 4);
  });
});

describe('sizes as typed and shown', () => {
  const req: RoomRequest = { floor: 0, name: 'Room', width: 4, depth: 3, walls: true, near: [0, 0] };
  const added = () => {
    const doc = HouseDocument.parse(PRACTICE_HOUSE), p = planRoom(doc.raw(), req);
    if (!p.ok) throw new Error(p.message);
    addRoomBySize(doc, req, p.plan);
    return doc;
  };
  const read = (doc: HouseDocument) => { const f = normalize(doc.raw()).floors[0]!; return { f, s: roomSummary(doc.raw().floors[0].rooms[0], f, f.rooms[0]) }; };

  test('a room added as 4 x 3 m reads 12.00 m² and 14.00 m, and is dimensioned 4 x 3', () => {
    const { f, s } = read(added());
    expect(s).toMatchObject({ measured: '12.00 m²', perimeter: '14.00 m' });
    const chains = planDimensions(f).chains.filter((c) => c.kind === 'room').map((c) => +(c.pts[1]! - c.pts[0]!).toFixed(3));
    expect(chains).toEqual([4, 3]);
  });
  test('typing a room side is typing its inside length', () => {
    const doc = added(), key = String(doc.raw().floors[0].rooms[0].key);
    applyCommands(doc, [{ op: 'dimension.edit', room: key, side: 'n', value: '5 m', keep: 'start' } as never]);
    const { f, s } = read(doc);
    expect(s.measured).toBe('15.00 m²');
    const ring = f.rooms[0]!.points ?? (([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[])(f.rooms[0]!.rects[0]!);
    expect([0, 1, 2, 3].map((i) => +insideSide(f, ring, i).toFixed(3)).sort()).toEqual([3, 3, 5, 5]);
  });
});
