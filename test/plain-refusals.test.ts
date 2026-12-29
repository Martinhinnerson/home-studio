// Refusals that reach people (toasts, CLI) are plain language; the exact refs and coordinates stay in `detail` for agents (#484).
import { describe, expect, test } from 'bun:test';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';

const HOUSE = `house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], openings: [{type: window, offset: 1, width: 1.2}]}
      - {from: [10, 0], to: [10, 8]}
      - {from: [10, 8], to: [0, 8]}
      - {from: [0, 8], to: [0, 0]}
      - {from: [0, 4], to: [3, 4]}
      - {from: [3, 4], to: [7, 4], openings: [{type: door, offset: 1, width: 0.9}]}
      - {from: [7, 4], to: [10, 4]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 10, 8]]}
`;
const refusal = (c: unknown): Error => {
  try { stageCommands(HOUSE, [c] as EditCommand[]); } catch (e) { return e as Error; }
  throw new Error('expected a refusal');
};
// internal names a person should not meet
const INTERNAL = /walls\[|openings\[|\[-?\d+(\.\d+)?, -?\d+(\.\d+)?\]|segment \d|\bfloors\[/;
const plain = (c: unknown, human: RegExp, detail: RegExp | null = null) => {
  const e = refusal(c);
  expect(e.message).not.toMatch(INTERNAL);
  expect(e.message).toMatch(human);
  const d = (e as any).detail;
  if (detail) expect(String(d)).toMatch(detail);
  return e;
};

describe('plain-language refusals', () => {
  test('a wall already there names its place, not its index', () => {
    const e = plain({ op: 'wall.add', floor: 'main', from: [0, 0], to: [10, 0] }, /A wall is already there, between 0 m and 10 m along the south side of Living room\./, /duplicate of main\.walls\[0\]/);
    expect(e.message).not.toMatch(/duplicate/);
  });
  test('the same wall twice in one drawing', () => {
    plain({ op: 'wall.add', floor: 'main', points: [[20, 0], [22, 0], [20, 0]] }, /same wall/, /duplicate of segment 1/);
  });
  test('a wall with no length', () => {
    plain({ op: 'wall.add', floor: 'main', from: [20, 0], to: [20, 0] }, /no length/, /zero length/);
  });
  test('a window that no longer fits', () => {
    plain({ op: 'wall.move-end', wall: 'main.walls[0]', end: 'to', at: [1, 0] }, /off the end of its wall/, /would strand the window/);   // strict (#914)
  });
  test('cutting a wall across a door', () => {
    plain({ op: 'wall.split', wall: 'main.walls[5]', at: 1.2 }, /door in the north wall of Living room/, /openings\[0\] is across the cut/);
  });
  test('cutting a wall too close to its end', () => {
    plain({ op: 'wall.split', wall: 'main.walls[5]', at: 0.01 }, /5 cm/, /at must be between/);
  });
  test('a room that already exists', () => {
    plain({ op: 'room.add', floor: 'main', key: 'living', rects: [[1, 1, 3, 3]] }, /already a room called 'living'/, /already exists on floor main/);
  });
  test('a room too small', () => {
    plain({ op: 'room.add', floor: 'main', key: 'tiny', rects: [[1, 1, 1.01, 1.01]] }, /too small/, /rect 1 is too small/);
  });
  test('a wall name already used', () => {
    stageCommands(HOUSE, [{ op: 'wall.set', wall: 'main.walls[1]', id: 'east' }] as EditCommand[]);
    const two = stageCommands(HOUSE, [{ op: 'wall.set', wall: 'main.walls[1]', id: 'east' }] as EditCommand[]).document.toString();
    let err: any;
    try { stageCommands(two, [{ op: 'wall.set', wall: 'main.walls[2]', id: 'east' }] as EditCommand[]); } catch (e) { err = e; }
    expect(err.message).not.toMatch(INTERNAL);
    expect(err.message).toMatch(/Another wall already uses the name 'east'/);
    expect(err.detail).toMatch(/taken by main\.walls\[1\]/);
  });
});
