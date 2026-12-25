// Command friction (#128, part A): seed revision, empty floors in a batch, room.set, wall ids.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { stageCommands } from '../src/app/commands.ts';
import { inspect } from '../src/cli/inspect.ts';
import { loadHouse } from '../src/core/index.ts';

const stage = (cmds: unknown[], text = '') => stageCommands(text, cmds as any);
const fails = (cmds: unknown[], re: RegExp, text = '') => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(String(err?.message)).toMatch(re);
};
const box = (floor: string, extra: Record<string, unknown> = {}) => ({ op: 'wall.add', floor, points: [[0, 0], [4, 0], [4, 3], [0, 3]], closed: true, outer: true, ...extra });

test('inspect gives an empty or seed file its revision', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fa-'));
  try {
    for (const text of ['', '# just a comment\n', 'format: 1\n']) {
      const file = join(dir, 'seed.yaml');
      writeFileSync(file, text);
      const r = await inspect([file]);
      expect(r.revision).toBe(createHash('sha256').update(text).digest('base64url'));
      expect(r.result).toMatchObject({ floors: [] });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('floors can be stacked before their walls exist, in one batch', () => {
  const r = stage([{ op: 'house.init', name: 'T' }, { op: 'floor.add', id: 'ground' }, { op: 'floor.add', id: 'up' }, box('up'), box('ground')]);
  expect(r.document.raw().floors.map((f: any) => f.walls?.length)).toEqual([4, 4]);
  // an empty floor in the finished file is a warning for check --strict, not a load error
  const h = loadHouse(stage([{ op: 'house.init', name: 'T' }, { op: 'floor.add', id: 'ground' }, { op: 'floor.add', id: 'up' }, box('up')]).document.toString());
  expect(h.warnings.join()).toContain('floor ground has no walls');
  // no walls anywhere: a house just begun, with a warning (#611)
  expect(loadHouse(stage([{ op: 'house.init', name: 'T' }, { op: 'floor.add', id: 'ground' }]).document.toString()).warnings.join()).toContain('nothing is built yet');
});

test('room.set changes floor material, area and climate entities; null removes', () => {
  const base = [{ op: 'house.init', name: 'T' }, { op: 'floor.add', id: 'ground' }, box('ground'), { op: 'room.add', floor: 'ground', name: 'Hall', rect: [0, 0, 4, 3] }];
  const r = stage([...base, { op: 'room.set', room: 'hall', material: '#aabbcc', area: 'hall', temperature: 'sensor.hall_t' }]);
  expect(r.document.raw().floors[0].rooms[0]).toMatchObject({ key: 'hall', floor: '#aabbcc', area: 'hall', temperature: 'sensor.hall_t' });
  const r2 = stage([...base, { op: 'room.set', room: 'hall', area: 'x' }, { op: 'room.set', room: 'hall', area: null, name: 'Entry' }]);
  const room = r2.document.raw().floors[0].rooms[0];
  expect(room.area).toBeUndefined();
  expect(room.name).toBe('Entry');
  fails([...base, { op: 'room.set', room: 'hall' }], /needs something to change/);
  fails([...base, { op: 'room.set', room: 'nope', area: 'x' }], /no room/);
  fails([...base, { op: 'room.set', room: 'hall', material: 'no_such_material' }], /material/);
});

test('walls take a stable id that every op accepts as the wall', () => {
  const base = [{ op: 'house.init', name: 'T' }, { op: 'floor.add', id: 'ground' }, box('ground'),
    { op: 'wall.add', floor: 'ground', from: [2, 0], to: [2, 3], id: 'divider' }];
  const r = stage([...base, { op: 'wall.set', wall: 'divider', thickness: 0.2 },
    { op: 'opening.add', wall: 'divider', kind: 'door', width: 0.9, centre: 1.5 },
    { op: 'opening.set', opening: 'divider.openings[0]', width: 1 }]);
  const w = r.document.raw().floors[0].walls[4];
  expect(w).toMatchObject({ id: 'divider', thickness: 0.2 });
  expect(w.openings).toHaveLength(1);
  // ids survive a later batch on the saved text, also when it needs --expect
  const text = r.document.toString();
  expect(() => stageCommands(text, [{ op: 'wall.set', wall: 'divider', material: 'brick' }] as any, true)).not.toThrow();
  fails([{ op: 'wall.set', wall: 'divider', id: 'other' }, { op: 'wall.set', wall: 'divider', thickness: 0.1 }], /wall/, text);
  fails([{ op: 'wall.add', floor: 'ground', from: [1, 0], to: [1, 3], id: 'divider' }], /already uses the name/, text);
  fails([{ op: 'wall.add', floor: 'ground', from: [1, 0], to: [1, 3], id: 'ground' }], /floor id/, text);
  fails([{ op: 'wall.add', floor: 'ground', points: [[1, 0], [1, 3], [3, 3]], id: 'two' }], /one wall/, text);
});
