import { expect, test, describe } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any);
const fails = (cmds: unknown[], re: RegExp, text = source) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
  return err;
};
const add = { op: 'material.add', id: 'fasad', name: 'Light brick', color: '#D9CFC0', pattern: 'brick', scale: 1.2, rough: 0.9, metal: 0, alpha: 1, cover: 'paved' };

describe('material.add', () => {
  test('writes every field, lowercases the colour', () => {
    const r = stage([add]);
    expect(r.document.raw().materials.fasad).toEqual({ name: 'Light brick', color: '#d9cfc0', pattern: 'brick', scale: 1.2, rough: 0.9, metal: 0, alpha: 1, cover: 'paved' });
    expect(r.changes[0]).toMatchObject({ op: 'material.add', id: 'fasad' });
  });
  test('the new material is usable by id and normalizes', () => {
    const r = stage([add, { op: 'floor.set', floor: 'main', facade: 'fasad' }]);
    expect(r.document.house().materials.fasad.color).toBe('#d9cfc0');
  });
  test('like takes a builder or house material', () => {
    const r = stage([add, { op: 'material.add', id: 'sockel', color: '#333333', like: 'fasad' }, { op: 'material.add', id: 'b2', color: '#111111', like: 'brick' }]);
    expect(r.document.raw().materials.sockel.like).toBe('fasad');
  });
  test('errors', () => {
    fails([{ op: 'material.add', id: 'x' }], /needs a color/);
    fails([{ op: 'material.add', id: 'X y', color: '#000000' }], /lowercase/);
    fails([{ op: 'material.add', id: 'x', color: 'red' }], /#rrggbb/);
    fails([{ op: 'material.add', id: 'x', color: '#000000', rough: 2 }], /0 to 1/);
    fails([{ op: 'material.add', id: 'x', color: '#000000', pattern: 'zebra' }], /pattern is one of/);
    fails([{ op: 'material.add', id: 'x', color: '#000000', scale: 0 }], /scale/);
    fails([{ op: 'material.add', id: 'x', color: '#000000', cover: 'snow' }], /cover is/);
    fails([{ op: 'material.add', id: 'x', color: '#000000', like: 'nope' }], /no material 'nope'/);
    fails([{ op: 'material.add', id: 'x', color: '#000000', shine: 1 }], /unknown field/);
    fails([add, add], /exists already/);
  });
});

describe('material.set', () => {
  test('changes and removes fields', () => {
    const r = stage([add, { op: 'material.set', id: 'fasad', color: '#112233', scale: null, rough: 0.2 }]);
    const m = r.document.raw().materials.fasad;
    expect(m).toMatchObject({ color: '#112233', rough: 0.2, pattern: 'brick' });
    expect(m.scale).toBeUndefined();
  });
  test('errors', () => {
    fails([{ op: 'material.set', id: 'nope', color: '#000000' }], /no material 'nope'/);
    fails([add, { op: 'material.set', id: 'fasad' }], /give a field/);
    fails([add, { op: 'material.set', id: 'fasad', color: null }], /needs a color/);
    fails([add, { op: 'material.set', id: 'fasad', like: 'fasad' }], /like itself/);
  });
});

describe('material.delete', () => {
  test('an unused material goes, and the section with the last one', () => {
    const r = stage([add, { op: 'material.delete', id: 'fasad' }]);
    expect(r.document.raw().materials).toBeUndefined();
  });
  test('refused while used, naming where', () => {
    fails([add, { op: 'floor.set', floor: 'main', facade: 'fasad' }, { op: 'material.delete', id: 'fasad' }], /used in 1 place.*floors\.0\.facade.*replace_with/);
    fails([add, { op: 'material.add', id: 'b', color: '#000000', like: 'fasad' }, { op: 'material.delete', id: 'fasad' }], /materials\.b\.like/);
  });
  test('replaced everywhere it is used', () => {
    const r = stage([add, { op: 'floor.set', floor: 'main', facade: 'fasad' }, { op: 'wall.set', wall: 'main.walls[0]', material: 'fasad' },
      { op: 'material.delete', id: 'fasad', replace_with: 'brick' }]);
    const raw = r.document.raw();
    expect(raw.floors[0].facade).toBe('brick');
    expect(raw.floors[0].walls[0].material).toBe('brick');
    expect(raw.materials).toBeUndefined();
    expect(r.changes.at(-1)).toMatchObject({ op: 'material.delete', replaced: 2 });
  });
  test('replacement may be a colour or another house material, not itself or nothing', () => {
    const used = [add, { op: 'floor.set', floor: 'main', facade: 'fasad' }];
    expect(stage([...used, { op: 'material.delete', id: 'fasad', replace_with: '#aabbcc' }]).document.raw().floors[0].facade).toBe('#aabbcc');
    fails([...used, { op: 'material.delete', id: 'fasad', replace_with: 'fasad' }], /different/);
    fails([...used, { op: 'material.delete', id: 'fasad', replace_with: 'ghost' }], /no material 'ghost'/);
    fails([{ op: 'material.delete', id: 'nope' }], /no material 'nope'/);
  });
  test('a name that equals the id is not a use', () => {
    const r = stage([{ op: 'material.add', id: 'oakx', color: '#000000' }, { op: 'floor.set', floor: 'main', name: 'oakx' }, { op: 'material.delete', id: 'oakx' }]);
    expect(r.document.raw().floors[0].name).toBe('oakx');
  });
});
