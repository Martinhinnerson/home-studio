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

describe('floor.set', () => {
  test('sets façade, plinth start, cut and a knee ceiling; lengths parse', () => {
    const r = stage([{ op: 'floor.set', floor: 'main', facade: 'brick', facade_from: '1.8 m', cut: '120 cm', ceiling: { knee: 0.85 }, name: 'Ground' }]);
    const f = r.document.raw().floors[0];
    expect(f).toMatchObject({ facade: 'brick', facade_from: 1.8, cut: 1.2, ceiling: { knee: 0.85 }, name: 'Ground' });
    expect(r.changes[0]).toMatchObject({ op: 'floor.set', id: 'main' });
  });
  test('facade false, a colour, and null removes', () => {
    let r = stage([{ op: 'floor.set', floor: 'main', facade: false }]);
    expect(r.document.raw().floors[0].facade).toBe(false);
    r = stage([{ op: 'floor.set', floor: 'main', facade: '#aabbcc' }, { op: 'floor.set', floor: 'main', facade: null }]);
    expect(r.document.raw().floors[0].facade).toBeUndefined();
  });
  test('a plain number ceiling and a sloped one', () => {
    const r = stage([{ op: 'floor.set', floor: 'main', ceiling: { knee: 1, slope: 0.6, across: 'x' } }]);
    expect(r.document.raw().floors[0].ceiling).toEqual({ knee: 1, slope: 0.6, across: 'x' });
  });
  test('clear errors', () => {
    fails([{ op: 'floor.set', floor: 'nope', cut: 1 }], /no floor 'nope'/);
    fails([{ op: 'floor.set', floor: 'main' }], /give a setting/);
    fails([{ op: 'floor.set', floor: 'main', colour: 'red' }], /unknown field/);
    fails([{ op: 'floor.set', floor: 'main', facade: '#12' }], /#rrggbb/);
    fails([{ op: 'floor.set', floor: 'main', facade: true }], /material id/);
    fails([{ op: 'floor.set', floor: 'main', height: -1 }], /negative|at least/);
    fails([{ op: 'floor.set', floor: 'main', height: 'tall' }], /height/);
    fails([{ op: 'floor.set', floor: 'main', z: null }], /needs its z/);
    fails([{ op: 'floor.set', floor: 'main', ceiling: { knee: 99 } }], /above the floor's height/);
    fails([{ op: 'floor.set', floor: 'main', ceiling: { slope: 1 } }], /needs a knee/);
    fails([{ op: 'floor.set', floor: 'main', ceiling: { across: 'z', knee: 1 } }], /across/);
  });
});

describe('house.set and house.init seed', () => {
  test('house.set renames, sets language (with a warning) and merges defaults', () => {
    const r = stage([{ op: 'house.set', name: 'Villa', language: 'sv', defaults: { cut: '1.1 m', furniture: 'simple' } }]);
    const raw = r.document.raw();
    expect(raw.house).toBe('Villa');
    expect(raw.language).toBe('sv');
    expect(raw.defaults).toMatchObject({ cut: 1.1, furniture: 'simple' });
    expect(JSON.stringify(r.changes)).toMatch(/language changed/);
  });
  test('defaults merge and null removes a key', () => {
    const r = stage([{ op: 'house.set', defaults: { cut: 1.1, sill: 0.8 } }, { op: 'house.set', defaults: { cut: null } }]);
    expect(r.document.raw().defaults.cut).toBeUndefined();
    expect(r.document.raw().defaults.sill).toBe(0.8);
  });
  test('errors', () => {
    fails([{ op: 'house.set' }], /give name, language or defaults/);
    fails([{ op: 'house.set', language: 'de' }], /"en" or "sv"/);
    fails([{ op: 'house.set', defaults: { colour: 1 } }], /defaults\.colour/);
    fails([{ op: 'house.set', defaults: { furniture: 'x' } }], /library/);
    fails([{ op: 'house.set', defaults: { wall: -1 } }], /negative|at least/);
  });
  test('house.init starts a house with language and defaults', () => {
    const r = stage([{ op: 'house.init', name: 'Cabin', language: 'sv', defaults: { height: 2.4, cut: 1.2 } }, { op: 'floor.add', id: 'g' }, { op: 'wall.add', floor: 'g', points: [[0, 0], [4, 0], [4, 4], [0, 4]], closed: true, outer: true }], '');
    expect(r.document.raw()).toMatchObject({ house: 'Cabin', language: 'sv', defaults: { height: 2.4, cut: 1.2 } });
  });
});

describe('site.set', () => {
  test('sets grade, plot, ground, centre, lift; creates the site when absent', () => {
    const r = stage([{ op: 'site.set', grade: -0.8, ground: false, plot: [-5, -5, 20, 15], center: [5, 3], outdoor_center: ['1 m', 2], lift: 1.2, latitude: 59.3 }]);
    expect(r.document.raw().site).toMatchObject({ grade: -0.8, ground: false, plot: [-5, -5, 20, 15], center: [5, 3], outdoor_center: [1, 2], lift: 1.2, latitude: 59.3 });
    const r2 = stage([{ op: 'house.init', name: 'X' }, { op: 'floor.add', id: 'g' }, { op: 'wall.add', floor: 'g', points: [[0, 0], [4, 0], [4, 4], [0, 4]], closed: true, outer: true }, { op: 'site.set', grade: -0.3 }], '');
    expect(r2.document.raw().site).toEqual({ grade: -0.3 });
  });
  test('errors', () => {
    fails([{ op: 'site.set' }], /give a setting/);
    fails([{ op: 'site.set', roofs: [] }], /unknown field/);
    fails([{ op: 'site.set', plot: [5, 5, 0, 0] }], /south-west/);
    fails([{ op: 'site.set', plot: [1, 2] }], /plot is/);
    fails([{ op: 'site.set', center: [1] }], /\[x, y\]/);
    fails([{ op: 'site.set', latitude: 99 }], /±90/);
    fails([{ op: 'site.set', grade: 'low' }], /grade/);
  });
});
