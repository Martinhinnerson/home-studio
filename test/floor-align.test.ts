import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { outerWallsOff, wallAgainst } from '../src/core/floor-align.ts';
import { lHouse, OUT } from './fixtures/floor-align-l.ts';

// Upper: 0.2 m walls round 8 × 6, faces at -0.1 and 8.1 / 6.1. Basement: 0.4 m walls. South flush (centre 0.1),
// east 0.12 outside, north centred under (0.1 outside), west 0.7 outside, an inner wall 0.15 off.
const HOUSE = `# kept
house: Made up
floors:
  - id: low
    name: Basement
    z: 0
    walls:
      - {from: [-0.6, 0.1], to: [8.02, 0.1], thickness: 0.4, outer: true}
      - {from: [8.02, 0.1], to: [8.02, 6], thickness: 0.4, outer: true}
      - {from: [8.02, 6], to: [-0.6, 6], thickness: 0.4, outer: true}
      - {from: [-0.6, 6], to: [-0.6, 0.1], thickness: 0.4, outer: true}
      - {from: [3.15, 0.1], to: [3.15, 6], thickness: 0.12}
    rooms: [{key: hall, name: Hall, rects: [[-0.4, 0.3, 3.09, 5.8]]}]
  - id: up
    name: Main floor
    z: 2.7
    walls:
      - {from: [0, 0], to: [8, 0], thickness: 0.2, outer: true}
      - {from: [8, 0], to: [8, 6], thickness: 0.2, outer: true}
      - {from: [8, 6], to: [0, 6], thickness: 0.2, outer: true}
      - {from: [0, 6], to: [0, 0], thickness: 0.2, outer: true}
      - {from: [3, 0], to: [3, 6], thickness: 0.12}
`;
const house = (text = HOUSE) => HouseDocument.parse(text).house();
const run = (ops: Record<string, unknown>[], text = HOUSE) => {
  const r = stageCommands(text, ops as any);
  const text2 = r.document.toString();
  return { text: text2, raw: HouseDocument.parse(text2).raw(), changes: r.changes as any[] };
};

describe('wallAgainst', () => {
  const m = (wi: number) => wallAgainst(house(), 'low', wi, 'above')!;
  test('outer walls by their outer faces, inner by centre lines', () => {
    expect([m(0).how, m(0).off]).toEqual(['face', 0]);
    expect([m(1).how, m(1).off, m(1).by]).toEqual(['face', 0.12, [-0.12, 0]]);
    expect([m(2).off, m(2).by]).toEqual([0.1, [0, -0.1]]);
    expect(m(3).off).toBe(0.7);
    expect([m(4).how, m(4).off, m(4).by]).toEqual(['centre', 0.15, [-0.15, 0]]);
  });
  test('inside is negative, and seen from the floor above too', () => {
    const up = wallAgainst(house(), 'up', 1, 'below')!;
    expect([up.off, up.by]).toEqual([-0.12, [0.12, 0]]);
  });
  test('walls not marked outer are found by which side the outside is on', () => {
    const w = wallAgainst(house(HOUSE.replaceAll(', outer: true', '')), 'low', 1, 'above')!;
    expect([w.how, w.off]).toEqual(['face', 0.12]);
  });
  test('nothing for a wall with none near, no floor, or another building', () => {
    expect(wallAgainst(house(), 'low', 0, 'below')).toBeNull();
    expect(wallAgainst(house(HOUSE.replace('- id: up\n', '- id: up\n    building: shed\n')), 'low', 1, 'up')).toBeNull();
    expect(wallAgainst(house(HOUSE.replace('[8.02, 0.1], to: [8.02, 6]', '[5.5, 0.1], to: [5.5, 6]')), 'low', 1, 'above')).toBeNull();
  });
  test('the whole floor: off by more than 5 mm and less than 0.5 m', () => {
    expect(outerWallsOff(house(), 'low', 'above').map((w) => [w.index, w.match.off])).toEqual([[1, 0.12], [2, 0.1]]);
  });
});

describe('wall.align-floor', () => {
  test('moves the outer walls that are off; joined walls and rooms follow', () => {
    const { text, raw, changes } = run([{ op: 'wall.align-floor', floor: 'low', with: 'above' }]);
    const w = raw.floors[0].walls;
    expect([w[1].from[0], w[1].to[0]]).toEqual([7.9, 7.9]);
    expect([w[2].from[1], w[2].to[1]]).toEqual([5.9, 5.9]);
    expect(w[0].to).toEqual([7.9, 0.1]);                 // the joined wall stretched
    expect(w[3].from).toEqual([-0.6, 5.9]);              // and the one far out stays out
    expect(changes[0].moved.map((x: any) => x.off)).toEqual([0.1, 0.12]);   // the longest first
    expect(changes[0].left).toBeUndefined();
    expect(text).toStartWith('# kept');
    expect(outerWallsOff(HouseDocument.parse(text).house(), 'low', 'above')).toEqual([]);
  });
  test('named walls, inner ones by centre line, rooms follow', () => {
    const { raw } = run([{ op: 'wall.align-floor', floor: 'low', with: 'up', walls: ['low.walls[4]'] }]);
    expect(raw.floors[0].walls[4].from[0]).toBe(3);
    expect(raw.floors[0].rooms[0].rects[0][2]).toBeCloseTo(2.94);
  });
  test('a confirmed measurement is not changed, and a floor that is not there is refused', () => {
    const marked = HOUSE.replace('to: [8.02, 0.1], thickness: 0.4, outer: true', 'to: [8.02, 0.1], thickness: 0.4, outer: true, confirmed: [length]');
    expect(() => run([{ op: 'wall.align-floor', floor: 'low', with: 'above' }], marked)).toThrow(/confirmed/i);
    expect(() => run([{ op: 'wall.align-floor', floor: 'low', with: 'below' }])).toThrow(/no floor/);
  });
});

// A fixed shuffle: every run tries the same orders.
const orders = (n: number) => {
  let seed = 1;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const all = [...Array(n).keys()];
  return [all, [...all].reverse(), ...Array.from({ length: 4 }, () => all.map((i) => [next(), i]).sort((a, b) => a[0]! - b[0]!).map((x) => x[1]!))];
};
const align = (text: string, order: number[]) => run([{ op: 'wall.align-floor', floor: 'low', with: 'up', walls: order.map((i) => `low.walls[${i}]`) }], text);

describe('wall.align-floor, many joined walls', () => {
  test('an L with twelve walls 0.05 to 0.42 m out: all in line, rooms whole, the same in any order', () => {
    const text = lHouse();
    expect(outerWallsOff(house(text), 'low', 'above').map((w) => w.match.off)).toEqual(OUT);
    const results = orders(12).map((o) => align(text, o));
    for (const r of results) {
      expect(r.changes[0].moved.length).toBe(12);
      expect(r.changes[0].left).toBeUndefined();
      expect(r.raw.floors[0]).toEqual(results[0]!.raw.floors[0]);
    }
    const after = house(results[0]!.text);
    expect(outerWallsOff(after, 'low', 'above')).toEqual([]);
    // the rooms still reach the inner faces of the walls round them
    expect(results[0]!.raw.floors[0].rooms.map((r: any) => r.points)).toEqual([
      [[0.2, 0.2], [3.8, 0.2], [3.8, 1], [6.2, 1], [6.2, 0.2], [9.8, 0.2], [9.8, 2.44], [0.2, 2.44]],
      [[0.2, 2.56], [4.44, 2.56], [4.44, 7.8], [3.2, 7.8], [3.2, 6.8], [0.2, 6.8]],
      [[4.56, 2.56], [9.8, 2.56], [9.8, 3.8], [5.8, 3.8], [5.8, 7.8], [4.56, 7.8]],
    ]);
  });
  test('a jog that one wall has no room to pass until its neighbour has moved', () => {
    const house2 = (pts: number[][]) => pts.map((p, i) => `      - {from: [${p}], to: [${pts[(i + 1) % pts.length]}], thickness: 0.2, outer: true}`).join('\n');
    const upper = [[0, 0], [8, 0], [8, 6], [3, 6], [3, 5.8], [0, 5.8]], low = [[0, 0], [8, 0], [8, 6.3], [3, 6.3], [3, 6.2], [0, 6.2]];
    const text = `floors:\n  - id: low\n    z: 0\n    walls:\n${house2(low)}\n  - id: up\n    z: 2.7\n    walls:\n${house2(upper)}\n`;
    for (const order of [[2, 4], [4, 2]]) {
      const r = align(`house: Jog\n${text}`, order);
      expect(r.changes[0].left).toBeUndefined();
      expect(outerWallsOff(house(r.text), 'low', 'above')).toEqual([]);
    }
  });
  test('two walls on one straight line that want different places: the longer wins, the other is named', () => {
    const house2 = (pts: number[][]) => pts.map((p, i) => `      - {from: [${p}], to: [${pts[(i + 1) % pts.length]}], thickness: 0.2, outer: true}`).join('\n');
    const upper = [[0, 0], [8, 0], [8, 6], [3, 6], [3, 5.8], [0, 5.8]], low = [[0, 0], [8, 0], [8, 6.2], [3, 6.2], [0, 6.2]];
    const text = `house: Step\nfloors:\n  - id: low\n    z: 0\n    walls:\n${house2(low)}\n  - id: up\n    z: 2.7\n    walls:\n${house2(upper)}\n`;
    const a = align(text, [2, 3]), b = align(text, [3, 2]);
    expect(a.raw.floors[0]).toEqual(b.raw.floors[0]);
    expect(a.changes[0].moved.map((x: any) => x.wall)).toEqual(['low.walls[2]']);
    expect(a.changes[0].left).toEqual([{ wall: 'low.walls[3]', off: 0.2 }]);
  });
});
