// Furniture a drag puts into a wall (#361): src/app/wall-clash.ts.
import { expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { intoWalls, overlap, piecesOf, solidWalls } from '../src/app/wall-clash.ts';

const HOUSE = `house: Clash
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], thickness: 0.2}
      - {from: [8, 0], to: [8, 5], thickness: 0.2}
      - {from: [8, 5], to: [0, 5], thickness: 0.2}
      - {from: [0, 5], to: [0, 0], thickness: 0.2}
      - {from: [4, 0], to: [4, 5], thickness: 0.1, openings: [{type: door, offset: 2, width: 0.9}]}
    rooms: [{key: a, rects: [[0, 0, 4, 5]]}, {key: b, rects: [[4, 0, 8, 5]]}]
    furniture:
      - {id: desk, type: desk, at: [4.75, 1]}                                  # 1.4 x 0.7: its side against the wall
      - {id: chair, type: chair, at: [5, 2.45]}                                # in line with the doorway
      - {id: rug, type: rug, at: [5, 4]}
      - {id: built-in, type: closet, at: [6, 4.7], size: [2, 0.6, 2.4]}        # 10 cm into the outer wall already
    devices:
      - {id: tv, kind: screen, type: tv, at: [4.08, 4], rot: 90}               # on the wall
`;
const read = (text: string) => HouseDocument.parse(text).raw();
const floor = (raw: any) => ({ pieces: piecesOf(raw, 0), walls: solidWalls(raw, 0) });
const after = (cmds: unknown[]) => intoWalls(floor(read(HOUSE)), floor(stageCommands(HOUSE, cmds as any).document.raw())).map((p) => p.id).sort();

test('the overlap of two outlines is the push that parts them', () => {
  const box = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  expect(overlap(box(0, 0, 2, 2), box(1.5, 0.5, 2, 1))).toBeCloseTo(0.5);
  expect(overlap(box(0, 0, 2, 2), box(2, 0, 2, 2))).toBe(0);
  expect(overlap(box(0, 0, 1, 1), box(3, 0, 1, 1))).toBe(0);
});

test('a moved wall: what it lands in, not what stood against or in a wall, not a rug, not a doorway', () => {
  expect(after([{ op: 'wall.move', wall: 'main.walls[4]', by: [0.01, 0] }])).toEqual([]);
  expect(after([{ op: 'wall.move', wall: 'main.walls[4]', by: [0.5, 0] }])).toEqual(['desk']);      // the chair is in the doorway
  expect(after([{ op: 'wall.move', wall: 'main.walls[2]', by: [0, -0.3] }])).toContain('built-in'); // clearly deeper than before
});

test('moved furniture', () => {
  expect(after([{ op: 'move', id: 'chair', at: [4, 1] }])).toEqual(['chair']);
  expect(after([{ op: 'move', id: 'chair', at: [4, 2.45] }])).toEqual([]);
  expect(after([{ op: 'move', id: 'tv', at: [4.08, 3.6] }])).toEqual([]);
});
