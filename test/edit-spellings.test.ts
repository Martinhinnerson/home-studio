// #862: other spellings an agent may write are taken as the documented one, and health says when rooms repeat.
import { expect, test } from 'bun:test';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { healthOf } from '../src/cli/health.ts';
import { loadHouse } from '../src/core/index.ts';
import { sameOutlines } from '../src/core/house-checks.ts';

const HOUSE = `house: T
floors:
  - id: main
    z: 0
    walls: [{from: [0, 0], to: [6, 0]}, {from: [6, 0], to: [6, 4]}, {from: [6, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}]
    rooms: [{key: studio, rects: [[0, 0, 6, 4]]}]
    furniture: [{id: cabinet, type: box, at: [3, 2], size: [1, 0.6, 0.8]}]
`;
const run = (...ops: object[]) => stageCommands(HOUSE, ops as never);
const text = (...ops: object[]) => String(run(...ops).document);
const yaml = (...ops: object[]) => { const t = text(...ops); expect(t).toContain('house: T'); return t; };

test('type for kind, floor for material and remove for delete make the same file as the documented spelling', () => {
  const same = (other: object, documented: object) => expect(text(other)).toBe(text(documented));
  same({ op: 'opening.add', wall: 'main.walls[0]', type: 'door', centre: 3 }, { op: 'opening.add', wall: 'main.walls[0]', kind: 'door', centre: 3 });
  same({ op: 'lamp.add', floor: 'main', type: 'ceiling', at: [3, 2] }, { op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [3, 2] });
  same({ op: 'room.set', room: 'studio', floor: 'wood_floor' }, { op: 'room.set', room: 'studio', material: 'wood_floor' });
  same({ op: 'item.remove', id: 'cabinet' }, { op: 'item.delete', id: 'cabinet' });
  same({ op: 'room.remove', room: 'studio' }, { op: 'room.delete', room: 'studio' });
  const dim = { op: 'dimension.add', id: 'd1', a: { wall: 'main.walls[0]', end: 'start' }, b: { wall: 'main.walls[0]', end: 'end' } };
  expect(text(dim, { op: 'dimension.delete', id: 'd1' })).toBe(text(dim, { op: 'dimension.remove', id: 'd1' }));
});

test('what meant something before means the same: both keys, a real floor, and what is neither', () => {
  expect(text({ op: 'device.add', floor: 'main', kind: 'screen', type: 'box', at: [3, 0.2] })).toContain('kind: screen');
  expect(text({ op: 'room.set', room: 'studio', floor: 'main', name: 'Loft' })).toContain('name: Loft');
  expect(() => run({ op: 'room.set', room: 'studio', floor: 'mian', name: 'Loft' })).toThrow(/mian/);
  expect(() => run({ op: 'room.set', room: 'studio', floor: 'wood_floor', material: 'oak' })).toThrow(/wood_floor/);
  expect(() => run({ op: 'lamp.add', floor: 'main', kind: 'ceiling', type: 'x', at: [1, 1] })).toThrow(/unknown field 'type'/);
  expect(() => run({ op: 'room.erase', room: 'studio' })).toThrow(/unknown op/);
});

test('health warns once of rooms with the same outline on one floor, and removes nothing', async () => {
  const twice = HOUSE.replace('rooms: [{key: studio, rects: [[0, 0, 6, 4]]}]',
    'rooms: [{key: studio, rects: [[0, 0, 6, 4]]}, {key: copy, points: [[6, 4], [0, 4], [0, 0], [3, 0], [6, 0]]}, {key: parts, rects: [[0, 0, 3, 4], [3, 0, 6, 4]]}, {key: other, rects: [[0, 0, 6, 3]]}]');
  const file = join(await mkdtemp(join(tmpdir(), 'hs-')), 'house.yaml');
  await writeFile(file, twice);
  const r = await healthOf({ file });
  const found = r.json.issues.filter((i) => i.code === 'same-room-outline');
  expect(found.length).toBe(1);
  expect(found[0]!.ids).toEqual(['copy', 'parts', 'studio']);
  expect(found[0]!.severity).toBe('warning');
  expect(await readFile(file, 'utf8')).toBe(twice);
  expect(sameOutlines(loadHouse(HOUSE, { lenient: true }).house)).toEqual([]);
});
