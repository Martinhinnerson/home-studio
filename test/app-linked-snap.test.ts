import { describe, expect, test } from 'bun:test';
import { linkAt, linkPair } from '../src/app/linked-snap.ts';
import { floorWalls } from '../src/app/edits.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';

const HOUSE = `house: Test
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.2, openings: [{type: window, offset: 1, width: 1.2}]}
      - {from: [6, 0], to: [6, 4], thickness: 0.2}
      - {from: [6, 4], to: [0, 4], thickness: 0.2}
      - {from: [0, 4], to: [0, 0], thickness: 0.2}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
`;
const doc = HouseDocument.parse(HOUSE), raw = doc.raw(), walls = floorWalls(raw, 0), floor = normalize(raw).floors[0];
const at = (x: number, y: number) => linkAt([x, y], raw, 0, walls, floor, 0.08)!;

describe('what the Dimension tool sticks to (#440)', () => {
  test('opening edges, wall ends and corners, faces and room sides; nothing in the open', () => {
    expect(at(2.21, 0.05).ref).toEqual({ opening: 'main.walls[0].openings[0]', edge: 'end' });
    expect(at(-0.1, -0.1).ref).toMatchObject({ face: 'right' });
    expect(at(0.11, 2).ref).toEqual({ wall: 'main.walls[3]', face: 'left' });
    expect(at(3, 4.02).ref).toEqual({ room: 'studio', side: 'n' });
    expect(linkAt([3, 2], raw, 0, walls, floor, 0.08)).toBeNull();
  });

  test('two faces make the clear width; a pair that would measure something else does not link', () => {
    const link = linkPair(doc.toString(), 0, at(0.1, 1), at(5.9, 2))!;
    expect(Math.abs(link.p[1][0] - link.p[0][0])).toBeCloseTo(5.8, 6);
    // faces at right angles
    expect(linkPair(doc.toString(), 0, at(0.1, 2), at(3, 0.1))).toBeNull();
    // two corners across the room on a slant: the core measures along a wall only
    expect(linkPair(doc.toString(), 0, at(-0.1, -0.1), at(6.1, 4.1))).toBeNull();
    // the file is only tried on a copy
    expect(doc.toString()).toBe(HOUSE);
  });
});
