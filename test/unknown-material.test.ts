// #139: an id the house does not define is refused by the ops, reported by check --strict, and (lenient) drawn with a stand-in.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { applyCommands, stageCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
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

// the health fixture has one: lamp-shade, third in the furniture list, after `sofa` and `table`
test('a list shift does not make an old unknown material look new', () => {
  const run = (cmds: unknown[], text = fixture('health')) => stageCommands(text, cmds as any);
  const shade = (text: string) => YAML.parse(text).floors[0].furniture.findIndex((f: any) => f.material === 'no_such_paint');
  const gone = run([{ op: 'item.delete', id: 'sofa' }]).document.toString();
  expect(shade(gone)).toBe(1);
  run([{ op: 'item.delete', id: 'lamp-shade' }]);
  // back again at another position, with edits to the entry itself, in one batch
  run([{ op: 'item.delete', id: 'sofa' }, { op: 'item.delete', id: 'table' }, { op: 'move', id: 'lamp-shade', at: [1, 1] }, { op: 'item.set', id: 'lamp-shade', size: [0.2, 0.2, 0.2] }]);
  // entries re-ordered by hand keep working too: the next batch compares with the order it starts from
  const data = YAML.parse(fixture('health'));
  data.floors[0].furniture.reverse();
  run([{ op: 'item.delete', id: 'bust' }, { op: 'move', id: 'lamp-shade', at: [1, 1] }], YAML.stringify(data));
});

test('a new use of an unknown material is still refused when lists shift', () => {
  const run = (cmds: unknown[]) => () => stageCommands(fixture('health'), cmds as any);
  const box = { op: 'item.add', floor: 'ground', type: 'box', id: 'stool', at: [2, 2] };
  expect(run([{ op: 'item.delete', id: 'sofa' }, { op: 'item.set', id: 'table', material: 'nope' }])).toThrow(/unknown material 'nope'/);
  expect(run([{ op: 'item.delete', id: 'sofa' }, { op: 'item.set', id: 'table', material: 'no_such_paint' }])).toThrow(/furniture\[0\]\.material: unknown/);
  expect(run([{ ...box, material: 'no_such_paint' }])).toThrow(/unknown material 'no_such_paint'/);
  // the count in the file stays at one, but it is another entry that uses it
  expect(run([{ op: 'item.delete', id: 'lamp-shade' }, { op: 'item.set', id: 'table', material: 'no_such_paint' }])).toThrow(/unknown material/);
  expect(run([{ op: 'item.delete', id: 'lamp-shade' }, { ...box, material: 'no_such_paint' }])).toThrow(/unknown material/);
});

test('deleting past an unknown material is one editor undo step back to the exact text', () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    ed.load(fixture('health'), null);
    expect(ed.edit((d) => { applyCommands(d, [{ op: 'item.delete', id: 'sofa' } as any]); })).toBe(true);
    expect(ed.doc!.toString()).not.toContain('id: sofa');
    ed.undo();
    expect(ed.doc!.toString()).toBe(fixture('health'));
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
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
