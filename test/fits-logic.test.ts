// #462: the DOM-free half of "Does it fit?": the core's answers in plain words and plan geometry.
import { expect, test } from 'bun:test';
import { checkIsland } from '../src/core/feasibility.ts';
import { loadHouse } from '../src/core/index.ts';
import { violationsOf } from '../src/cli/query.ts';
import { clearanceCount, closest, compareRows, DEFAULT_WALKING, findings, gapLines, islandShortfall, outside, things, wallStretch } from '../src/app/fits-logic.ts';
import { wallId } from '../src/geom/wall-graph.ts';
import type { Poly } from '../src/geom/clearance.ts';

const HOUSE = `house: Fitting
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: window, offset: 1, width: 1.5}]}
      - {from: [10, 0], to: [10, 6], outer: true}
      - {from: [10, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [7, 0], to: [7, 6], openings: [{type: door, offset: 2, width: 0.8, door: {name: Study door}}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 7, 6]]}
      - {key: study, name: Study, rects: [[7, 0, 10, 6]]}
    furniture:
      - {type: closet, id: tall, name: Tall closet, at: [1.75, 0.4], size: [1.4, 0.6, 2.4]}
      - {type: table, id: table, at: [1.6, 5], size: [1.4, 0.8, 0.74]}
      - {type: chair, id: chair, at: [1.6, 5.55], rot: 180, size: [0.45, 0.5, 0.9]}
      - {type: sofa, id: sofa, name: Grey sofa, at: [6.45, 2.4], rot: 90, size: [2, 0.9, 0.8]}
`;
const house = loadHouse(HOUSE, { lenient: true }).house;
const box = (x0: number, y0: number, x1: number, y1: number): Poly => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test('the walking space offered is the core\'s own default', () => {
  expect(checkIsland(HOUSE, { room: 'kitchen', size: [1.8, 0.9], grid: 0.2 }).island.clearance).toBe(DEFAULT_WALKING);
});

test('the gap line joins the facing sides in their middle', () => {
  const [a, b] = closest(box(0, 0, 2, 1), box(3, 0, 4, 1));
  expect([a, b]).toEqual([[2, 0.5], [3, 0.5]]);
  const m = things(house, 'ground');
  const lines = gapLines(box(3, 2, 4, 3), [{ id: 'sofa', kind: 'furniture', gap: 2 }, { id: 'gone', kind: 'wall', gap: 1 }], m);
  expect(lines.map((l) => [l.name, l.gap])).toEqual([['Grey sofa', 2]]);
});

test('an island that does not fit: centimetres, direction and names, no ids', () => {
  const r = checkIsland(HOUSE, { room: 'kitchen', size: [6, 0.9], grid: 0.1 });
  const s = islandShortfall(r, things(house, 'ground'));
  expect(s.text[0]).toMatch(/^Left to right on the plan, \d+ cm is missing: .* free and 8\.20 m is needed\.$/);
  expect(s.text.join(' ')).toContain('In the way: ');
  expect(s.text.join(' ')).not.toMatch(/ground[.:]|walls\[/);
  expect(s.inWay.length).toBeGreaterThan(0);
});

test('cut up floor and no walking space at all are said as such', () => {
  const r = checkIsland(HOUSE, { room: 'kitchen', size: [6, 0.9], grid: 0.1 });
  const cut = { ...r, evidence: { ...r.evidence, orientations: r.evidence.orientations.map((o) => ({ ...o, axes: o.axes.map((a) => ({ ...a, short: 0 })) })),
    bestAchievable: { clearance: 0.375, endClearance: 0.375, at: [3, 3] as [number, number], rot: 0, limitedBy: [] } } };
  expect(islandShortfall(cut, things(house, 'ground')).text[0]).toContain('73 cm is missing on each long side');
  const none = { ...cut, evidence: { ...cut.evidence, bestAchievable: undefined } };
  expect(islandShortfall(none, things(house, 'ground')).text.at(-1)).toContain('even with no walking space');
});

test('layout findings point at what they are about', () => {
  const list = findings(house);
  const of = (check: string) => list.filter((f) => f.check === check);
  expect(of('doors')).toHaveLength(1);
  expect(of('doors')[0]).toMatchObject({ text: 'Grey sofa is in the way of Study door.', pick: { kind: 'opening', wall: 'ground.walls[4]', index: 0 } });
  expect(of('seating')[0]!.pick).toEqual({ kind: 'item', uid: 'chair' });
  expect(of('windows').map((f) => f.pick)).toEqual([{ kind: 'item', uid: 'tall' }, { kind: 'room', src: 'ground.rooms[1]' }]);
});

test('overlaps are counted as `feasibility --compare` counts them, and compared without a verdict', () => {
  const v = violationsOf(loadHouse(HOUSE, { lenient: true })).reduce((s, m: any) => s + (m.overlaps?.length ?? 0) + (m.doors?.length ?? 0) + (m.outside?.length ?? 0) + (m.inWalls?.length ?? 0) + (m.walls?.length ?? 0), 0);
  expect(clearanceCount(HOUSE)).toBe(v);
  const without = loadHouse(HOUSE.replace(/      - \{type: sofa.*\n/, ''), { lenient: true }).house;
  const rows = compareRows({ house, clearance: v }, { house: without, clearance: 0 });
  expect(rows.find((r) => r.label === 'Door swings in the way')!.values).toEqual(['1', '0']);
  expect(rows.find((r) => r.label === 'Furniture to move or remove')!.values).toEqual(['', '1']);
});

test('the wall taken out and built up', () => {
  expect(outside([2, 3.2], [2.1, 2.9])).toEqual([[2, 2.1], [2.9, 3.2]]);
  expect(outside([2, 2.8], [2, 3])).toEqual([]);
  const wall = wallId(house.floors[0]!.walls[4]!);
  expect(wallStretch(house, 'ground', wall, 2, 2)).toBeNull();
  expect(wallStretch(house, 'ground', wall, 2, 2.8)).toHaveLength(4);
});
