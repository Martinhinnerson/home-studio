// #139: an id the house does not define is refused by the ops, reported by check --strict, and (lenient) drawn with a stand-in.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { stageCommands } from '../src/app/commands.ts';
import { unknownMaterials } from '../src/core/ops/material.ts';
import { Materials } from '../src/geom/materials.ts';

const fixture = (n: string) => readFileSync(join(import.meta.dir, 'fixtures', n, 'house.yaml'), 'utf8');
const fails = (cmds: unknown[], re: RegExp) => expect(() => stageCommands(fixture('editor'), cmds as any)).toThrow(re);

test('item.add and item.set refuse an unknown id, accept builder ids, colours and the house\'s own', () => {
  fails([{ op: 'item.add', floor: 'main', type: 'box', at: [1, 1], material: 'nope' }], /unknown material 'nope'/);
  fails([{ op: 'item.set', id: 'cabinet', material: 'nope' }], /floors\[0\]\.furniture\[0\]\.material: unknown material/);
  stageCommands(fixture('editor'), [{ op: 'item.set', id: 'cabinet', material: 'brick' }, { op: 'item.add', floor: 'main', type: 'box', at: [1, 1], material: '#aabbcc' }] as any);
  stageCommands(fixture('editor'), [{ op: 'material.add', id: 'mine', color: '#112233' }, { op: 'item.set', id: 'cabinet', material: 'mine' }] as any);
});

test('other ops that take a material refuse it too', () => {
  fails([{ op: 'wall.set', wall: 'main.walls[0]', material: 'nope' }], /unknown material 'nope'/);
  fails([{ op: 'floor.set', floor: 'main', facade: 'nope' }], /unknown material 'nope'/);
});

test('a file that already has one can still be edited elsewhere', () => {
  const r = stageCommands(fixture('badmat'), [{ op: 'move', id: 'shelf', at: [2, 2] }] as any);
  expect(r.changes.length).toBe(1);
});

test('unknownMaterials lists the path of each', () => {
  const bad = unknownMaterials(YAML.parse(fixture('badmat')));
  expect(bad.map((b) => [b.at.join('.'), b.id])).toEqual([['floors.0.furniture.0.material', 'no_such_paint']]);
  expect(unknownMaterials(YAML.parse(fixture('editor')))).toEqual([]);
});

test('Materials: strict throws, lenient gives a stand-in and remembers the id', () => {
  expect(() => new Materials({}).get('nope')).toThrow(/unknown material/);
  const m = new Materials({}, true);
  expect(m.get('nope').color).toBe('#ff00ff');
  expect([...m.missing]).toEqual(['nope']);
});

test('check --strict reports it with the item path; plain check still passes', async () => {
  const run = (...a: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'check', join(import.meta.dir, 'fixtures/badmat/house.yaml'), ...a]);
  expect(run().exitCode).toBe(0);
  const s = run('--strict');
  expect(s.exitCode).toBe(2);
  expect(s.stderr.toString()).toMatch(/floors\[0\]\.furniture\[0\]\.material: unknown material 'no_such_paint'/);
});
