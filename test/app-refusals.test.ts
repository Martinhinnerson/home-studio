// #484: what the editor shows for a refused change, from the commands' own precise messages.
import { expect, test } from 'bun:test';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { HouseDocument } from '../src/app/document.ts';
import { plainRefusal } from '../src/app/refusals.ts';
import { words } from '../src/app/lang/sv.ts';

const text = await Bun.file(new URL('./fixtures/editor/house.yaml', import.meta.url)).text();
const refusal = (...cmds: Record<string, unknown>[]): string => {
  try { applyCommands(HouseDocument.parse(text), cmds as unknown as EditCommand[]); } catch (e) { return (e as Error).message; }
  throw new Error('not refused: ' + JSON.stringify(cmds));
};
const wall = 'main.walls[0]';
const roof = { op: 'roof.add', floor: 'main', rect: [0, 0, 6, 4], type: 'gable' };
const window = { op: 'opening.add', wall, kind: 'window', from_start: 1, width: 2 };

const CASES: [Record<string, unknown>[], string][] = [
  [[{ op: 'wall.add', floor: 'main', points: [[0, 0], [6, 0]] }], 'A wall is already there'],
  [[{ op: 'wall.add', floor: 'main', points: [[1, 1], [1, 1]] }], 'A wall would have no length there'],
  [[{ op: 'wall.move', wall, by: [0, 4] }], 'A wall would have no length there'],
  [[{ op: 'opening.add', wall, kind: 'window', centre: 0.1, width: 1.2 }], 'The door or window does not fit in the wall there'],
  [[{ op: 'opening.add', wall, kind: 'door', from_start: 1, width: 60 }], 'The door or window does not fit in the wall there'],
  [[window, { op: 'opening.add', wall, kind: 'door', from_start: 1.5, width: 1 }], 'There is already a door or window there'],
  [[{ op: 'room.add', floor: 'main', points: [[0, 0], [2, 2], [2, 0], [0, 2]] }], 'The outline crosses itself'],
  [[{ op: 'room.add', floor: 'main', rect: [1, 1, 1.01, 3] }], 'That is too small for a room'],
  [[{ op: 'room.add', floor: 'main', from_click: [50, 50] }], 'The walls here do not close: no room to fill'],
  [[{ op: 'room.add', floor: 'main', rect: [1, 1, 3, 3], key: 'studio' }], 'There is already a room with that name'],
  [[{ op: 'stair.add', floor: 'main', rect: [1, 1, 2, 1.4], up: 'n', landing: 1 }], 'The stair is too short for its landing or turn'],
  [[{ op: 'stair.add', floor: 'main', rect: [1, 1, 3, 2], up: 'n', shape: 'u', turn: 'left', width: 2 }], 'The stair is too narrow for two flights of that width'],
  [[{ op: 'void.add', floor: 'main', rect: [1, 1, 1.01, 3] }], 'The opening must be more than 5 cm each way'],
  [[{ op: 'void.add', floor: 'main', points: [[0, 0], [1, 1], [2, 0], [0, 2]] }], 'Every edge of the opening must be straight across or straight up'],
  [[{ op: 'void.delete', void: 'main.voids[0]' }], 'That is no longer in the house'],
  [[{ op: 'roof.add', floor: 'upper', type: 'gable' }], 'There are no outer walls for the roof to rest on. Draw them first.'],
  [[roof, { op: 'roof_window.add', roof: 'site.roofs[0]', side: 'n', at: 100, up: 0 }], 'The roof window does not fit on the roof there'],
  [[roof, { op: 'dormer.add', roof: 'site.roofs[0]', side: 'e', at: 1 }], 'The dormer does not fit on the roof there'],
];

test('common refusals are plain English from the command, and Swedish in the editor', () => {
  for (const [cmds, plain] of CASES) {
    const precise = refusal(...cmds);
    expect(precise).not.toMatch(/walls\[|\bsegment \d|\[-?[\d.]+, -?[\d.]+\]/);
    expect(words[plain]).toBeTruthy();
    expect(plainRefusal(precise, true)).toBe(plain);   // Swedish side maps to the canned key (t() translates it)
    expect(plainRefusal(plain)).toBe(plain);
  }
});

test('the command keeps its precise message, and an unmapped one shows as it is', () => {
  expect(refusal(...CASES[0]![0])).toBe('A wall is already there, between 0 m and 6 m along the south side of Studio.');
  expect(plainRefusal('something nobody listed [1, 2]')).toBe('something nobody listed [1, 2]');
  expect(plainRefusal('')).toBe('');
});
