// #906: a door's side lights (#883) lose heat as windows; the post between stays with the door.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { heatLoss } from '../src/core/heatloss.ts';

const house = (style: string, door = '', head = 2.1) => {
  const l = loadHouse(`house: T
opening_styles:
  lit: ${style}
heat: {constructions: {door: {u: 2}, window: {u: 1}}}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, openings: [{type: door, offset: 1, width: 1.8, head: ${head}, style: lit${door}}]}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: hall, rects: [[0, 0, 6, 4]]}
`, { lenient: true });
  expect(l.problems).toEqual([]);
  return heatLoss(l.house);
};
const of = (e: ReturnType<typeof heatLoss>, type: string) => e.rooms[0]!.elements.filter((x) => x.type === type);
const area = (e: ReturnType<typeof heatLoss>, type: string) => of(e, type).reduce((s, x) => s + x.area, 0);

describe('heat loss of side lights', () => {
  test('without side lights the whole hole is door', () => {
    const e = house('{like: flush}');
    expect(area(e, 'door')).toBeCloseTo(1.8 * 2.1, 2);
    expect(of(e, 'window')).toEqual([]);
  });

  test('the glass beside the leaf is window, with the window U-value; posts stay door', () => {
    const plain = house('{like: flush}'), e = house('{like: flush, side_light: {side: both, width: 0.3, bar: 0.06}}');
    expect(area(e, 'window')).toBeCloseTo(2 * 0.3 * 2.1, 2);
    expect(area(e, 'door')).toBeCloseTo((1.8 - 2 * 0.3) * 2.1, 2);
    expect(of(e, 'window')[0]!.u).toBe(1);
    expect(of(e, 'door')[0]!.u).toBe(2);
    expect(area(e, 'wall')).toBeCloseTo(area(plain, 'wall'), 6);
    expect(e.byType.window).toBeGreaterThan(0);
  });

  test('under a transom the side light stops where the transom starts', () => {
    const e = house('{like: flush, transom: {height: 0.3, bar: 0.04}, side_light: {side: hinge, width: 0.3}}', '', 2.4);
    expect(area(e, 'window')).toBeCloseTo(0.3 * (2.4 - 0.34), 2);
  });

  test('a door U-value of its own stays with the door', () => {
    const e = house('{like: flush, side_light: {side: hinge, width: 0.3}}', ', u: 0.8');
    expect(of(e, 'door')[0]!.u).toBe(0.8);
    expect(of(e, 'window')[0]!.u).toBe(1);
  });
});

describe('openings in one wall with U-values of their own', () => {
  const windows = (a: string, b: string) => {
    const l = loadHouse(`house: T
heat: {constructions: {window: {u: 1.1}}}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, openings: [{type: window, offset: 1, width: 1, sill: 1, head: 2${a}}, {type: window, offset: 3, width: 2, sill: 1, head: 2${b}}]}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: hall, rects: [[0, 0, 6, 4]]}
`, { lenient: true });
    expect(l.problems).toEqual([]);
    return of(heatLoss(l.house), 'window').map((x) => [x.area, x.u]).sort((p, q) => p[1]! - q[1]!);
  };
  test('each counts with its own, in either order', () => {
    expect(windows('', ', u: 2.8')).toEqual([[1, 1.1], [2, 2.8]]);
    expect(windows(', u: 2.8', '')).toEqual([[2, 1.1], [1, 2.8]]);
  });
  test('alike they are one line, as before', () => { expect(windows('', '')).toEqual([[3, 1.1]]); });
});
