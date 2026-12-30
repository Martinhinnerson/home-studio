// #585: two versions of a house as marks on the plan: what kind each difference is, where it was and is, and what
// has no place to draw.
import { describe, expect, test } from 'bun:test';
import { cpuNow } from './cpu-time.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareVersions } from '../src/app/version-marks.ts';

const HOUSE = `house: Test
site: {ground: false}
floors:
  - id: main
    name: Ground floor
    z: 0
    walls:
      - {id: w1, from: [0, 0], to: [6, 0]}
      - {id: w2, from: [6, 0], to: [6, 4], openings: [{id: win, type: window, offset: 1, width: 1}]}
      - {id: w3, from: [6, 4], to: [0, 4]}
      - {id: w4, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]], floor: wood_floor}
    furniture:
      - {id: table, type: box, name: Table, at: [3, 2], size: [1, 0.6, 0.8]}
      - {id: chest, type: box, name: Chest, at: [1, 1], size: [1, 0.6, 0.8]}
  - id: upper
    name: Upper floor
    z: 2.8
    walls:
      - {id: u1, from: [0, 0], to: [6, 0]}
    furniture: []
`;
const manifest = { alts: {}, assets: {} };
const compare = (to: string, from = HOUSE) => compareVersions({ text: from, manifest }, { text: to, manifest });
const change = (a: string, b: string) => { expect(HOUSE).toContain(a); return HOUSE.replace(a, b); };
const one = (to: string) => {
  const c = compare(to);
  expect(c.marks).toHaveLength(1);
  return c.marks[0]!;
};

describe('a difference as a mark', () => {
  test('the same text has none', () => {
    const c = compare(HOUSE);
    expect([c.marks, c.other]).toEqual([[], []]);
    expect(c.levels.map((l) => l.name)).toEqual(['Ground floor', 'Upper floor']);
  });

  test('added and removed, with an outline on the side that has it', () => {
    const added = one(change('    furniture: []\n', '    furniture:\n      - {id: bed, type: box, name: Bed, at: [2, 2], size: [2, 1.6, 0.5]}\n'));
    expect([added.kind, added.name, added.level, added.was.length, added.now.length]).toEqual(['added', 'Bed', 'upper', 0, 1]);
    const c = compare(change('      - {id: chest, type: box, name: Chest, at: [1, 1], size: [1, 0.6, 0.8]}\n', ''));
    expect(c.marks.map((m) => [m.kind, m.name, m.was.length, m.now.length])).toEqual([['removed', 'Chest', 1, 0]]);
    expect(c.other).toEqual([]);
  });

  test('the last thing of a list is not also a change of the floor’s settings', () => {
    const text = change('    furniture: []\n', '    furniture:\n      - {id: bed, type: box, at: [2, 2], size: [2, 1.6, 0.5]}\n');
    expect(compare(HOUSE, text).other).toEqual([]);
  });

  test('moved: the old and the new outline and how far', () => {
    const m = one(change('at: [3, 2]', 'at: [4.2, 2]'));
    expect([m.kind, m.detail]).toEqual(['moved', ['1.20 m']]);
    expect(Math.min(...m.now[0]!.map((p) => p[0])) - Math.min(...m.was[0]!.map((p) => p[0]))).toBeCloseTo(1.2, 6);
  });

  test('moved along its wall (a window)', () => {
    const m = one(change('offset: 1, width: 1', 'offset: 2.5, width: 1'));
    expect([m.kind, m.list, m.detail]).toEqual(['moved', 'openings', ['1.50 m']]);
  });

  test('resized is changed, not moved, also when one end stays', () => {
    expect([one(change('size: [1, 0.6, 0.8]}\n      - {id: chest', 'size: [1.6, 0.6, 0.8]}\n      - {id: chest')).kind]).toEqual(['changed']);
    const c = compare(change('{id: u1, from: [0, 0], to: [6, 0]}', '{id: u1, from: [0, 0], to: [8, 0]}'));
    expect(c.marks.map((m) => [m.kind, m.detail])).toEqual([['changed', ['Size']]]);
    // only the height: the outline is the same
    expect(one(change('name: Table, at: [3, 2], size: [1, 0.6, 0.8]', 'name: Table, at: [3, 2], size: [1, 0.6, 1.1]')).detail).toEqual(['Size']);
  });

  test('renamed, and another material', () => {
    const renamed = one(change('name: Table', 'name: Desk'));
    expect([renamed.kind, renamed.name, renamed.detail]).toEqual(['changed', 'Desk', ['Renamed from “Table”']]);
    const floor = one(change('floor: wood_floor', 'floor: tiles'));
    expect([floor.kind, floor.name, floor.detail]).toEqual(['changed', 'Studio', ['Material or colour']]);
  });

  test('to another floor is one move, not a removal and an addition', () => {
    const chest = '      - {id: chest, type: box, name: Chest, at: [1, 1], size: [1, 0.6, 0.8]}\n';
    const m = one(change(chest, '').replace('    furniture: []\n', `    furniture:\n${chest}`));
    expect([m.kind, m.level, m.detail]).toEqual(['moved', 'upper', ['From Ground floor']]);
  });

  test('another id on the same thing is said as that', () => {
    const m = one(change('id: chest,', 'id: trunk,'));
    expect([m.kind, m.detail]).toEqual(['changed', ['New id']]);
  });

  test('the count and order follow the floors', () => {
    const c = compare(change('at: [3, 2]', 'at: [4, 2]').replace('{id: u1, from: [0, 0], to: [6, 0]}', '{id: u1, from: [0, 1], to: [6, 1]}'));
    expect(c.marks.map((m) => [m.level, m.name, m.kind])).toEqual([['main', 'Table', 'moved'], ['upper', 'Wall', 'moved']]);
  });

  test('a floor that is gone is drawn from the older version', () => {
    const c = compare(HOUSE.slice(0, HOUSE.indexOf('  - id: upper')));
    expect(c.levels.find((l) => l.id === 'upper')).toMatchObject({ gone: true, name: 'Upper floor' });
    expect(c.marks.map((m) => [m.kind, m.level])).toEqual([['removed', 'upper']]);
    expect(c.other.join()).toContain('Upper floor');
  });

  test('settings and files have no place, so they are said in words', () => {
    const c = compare(change('house: Test', 'house: Other').replace('z: 2.8', 'z: 3'));
    expect(c.marks).toEqual([]);
    expect(c.other).toEqual(['Changed: The name of the house', 'Changed: Settings of the floor “Upper floor”']);
    const files = compareVersions({ text: HOUSE, manifest }, { text: HOUSE, manifest: { alts: { 'a.yaml': 'x' }, assets: {} } });
    expect(files.other).toEqual(['1 design alternative differs']);
  });

  test('garden things and roofs have levels of their own', () => {
    const garden = `${HOUSE.replace('site: {ground: false}', 'site:\n  ground: false\n  outdoor:\n    - {id: shed, type: box, name: Shed, at: [10, 2], size: [2, 2, 2]}')}`;
    const c = compare(garden);
    expect(c.marks.map((m) => [m.kind, m.level, m.name, m.now.length])).toEqual([['added', 'site', 'Shed', 1]]);
    expect(c.levels.map((l) => l.id)).toEqual(['main', 'upper', 'site']);
    expect(c.other).toEqual([]);
    const roofed = compare(HOUSE.replace('site: {ground: false}', 'site: {ground: false, roofs: [{type: gable, pitch: 30}]}'));
    expect(roofed.marks.map((m) => [m.kind, m.level])).toEqual([['added', 'roof']]);
  });

  test('a large example compares quickly', () => {
    const text = readFileSync(join(import.meta.dir, '../examples/hillside-house/house.yaml'), 'utf8');
    const to = text.replace(/at: \[(-?[\d.]+), /g, (_, x) => `at: [${Number(x) + 0.3}, `);
    compare(text, text);                      // the first call loads the modules
    // the quickest of three: other work on the machine slows one run, a slow comparison slows them all
    let c = compare(to, text), quickest = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = cpuNow();                 // processor time: a loaded machine does not count
      c = compare(to, text);
      quickest = Math.min(quickest, cpuNow() - start);
    }
    expect(quickest).toBeLessThan(1000);
    expect(c.marks.length).toBeGreaterThan(20);
    expect(c.marks.filter((m) => !m.was.length && !m.now.length).length).toBeLessThan(c.marks.length / 4);
  });
});
