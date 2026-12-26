// #741: an outline with a corner twice or a zero-width spike is measured, edited and imported as the shape it draws.
import { expect, test } from 'bun:test';
import { parse } from 'yaml';
import { applyCommands } from '../src/app/commands.ts';
import { roomSummary } from '../src/app/room-list.ts';
import { roomShape } from '../src/app/tool-logic.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { roomRing } from '../src/core/ops/room-follow.ts';
import { insideSide, roomInside } from '../src/geom/room-inside.ts';
import { liveHomeXml } from '../src/io/livehome.ts';
import type { P2 } from '../src/core/spec.ts';
import { project, room, storey, wall } from './fixtures/livehome.ts';

const SQUARE: P2[] = [[0, 0], [4, 0], [4, 3], [0, 3]];
const TWICE: P2[] = [[0, 0], [4, 0], [4, 3], [4, 3], [0, 3]];
const SPIKE: P2[] = [[0, 0], [4, 0], [4, 3], [6, 3], [4, 3], [0, 3], [0, 0]];
const WALLS = ([[[0, 0], [4, 0]], [[4, 0], [4, 3]], [[4, 3], [0, 3]], [[0, 3], [0, 0]]] as [P2, P2][])
  .map(([a, b], i) => `      - {id: w${i}, from: [${a}], to: [${b}], thickness: 0.2}`).join('\n');
const house = (points: P2[]) => `house: Slips
floors:
  - id: g
    z: 0
    walls:
${WALLS}
    rooms:
      - {key: hall, points: ${JSON.stringify(points)}}
`;

for (const [name, points] of [['a corner twice', TWICE], ['a spike', SPIKE]] as const) {
  test(`${name}: area, sides and editor corners are those of the plain room`, () => {
    const d = HouseDocument.parse(house(points)), text = d.toString(), f = normalize(d.raw()).floors[0]!, r = f.rooms[0]!;
    expect(roomInside(f, r).area).toBeCloseTo(3.8 * 2.8, 4);
    expect(roomInside(f, r).perimeter).toBeCloseTo(2 * (3.8 + 2.8), 4);
    expect(roomSummary(r, f, r)).toMatchObject({ error: null, measured: '10.64 m²' });
    expect(roomRing(r)).toEqual(SQUARE);
    expect(roomShape(r)).toEqual({ points: SQUARE });
    expect(insideSide(f, roomRing(r)!, 1)).toBeCloseTo(2.8, 4);
    expect(d.toString()).toBe(text);
  });

  test(`${name}: walls and sides move the room, and the edit writes it clean`, () => {
    for (const command of [{ op: 'room.move-side', room: 'hall', side: 'e', by: 0.5 }, { op: 'wall.move', wall: 'w1', by: [0.5, 0] as P2 }] as const) {
      const d = HouseDocument.parse(house(points));
      applyCommands(d, [command]);
      expect((d.raw().floors[0].rooms[0] as { points: P2[] }).points).toEqual([[0, 0], [4.5, 0], [4.5, 3], [0, 3]]);
    }
  });
}

test('a wall moved so that a side folds back onto its neighbour is still refused', () => {
  const d = HouseDocument.parse(house(SQUARE));
  expect(() => applyCommands(d, [{ op: 'wall.move', wall: 'w1', by: [-4, 0] }])).toThrow(/no length|close the room/);
});

test('Live Home 3D: a repeated corner and a spike are not written', () => {
  const walls = [wall([0, 0], [6, 0], 0.2), wall([6, 0], [6, 4], 0.2), wall([6, 4], [0, 4], 0.2), wall([0, 4], [0, 0], 0.2)];
  const drawn = room([[0.1, 0.1], [3, 0.1], [3, 0.1], [3, 2], [4, 2], [3, 2], [2, 3.9], [2.003, 3.9], [0.1, 3.9]], 'Hall');
  const r = liveHomeXml(new TextEncoder().encode(project([storey(0, 2.6, ...walls, drawn)])), { name: 'Cabin' });
  expect(parse(r.text).floors[0].rooms[0].points).toEqual([[0, 0], [3, 0], [3, 2], [2, 4], [0, 4]]);
});
