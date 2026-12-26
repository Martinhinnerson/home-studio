import { test, expect } from 'bun:test';
import { materialEntries, materialItems, searchMaterials, MATERIAL_CATEGORIES, newMaterial, addMaterial } from '../src/app/materials-library.ts';
import { filterItems } from '../src/app/controls.ts';
import { houseModels } from '../src/app/library.ts';
import { HouseDocument } from '../src/app/document.ts';
import { normalize } from '../src/core/normalize.ts';

test('the library lists patterned materials by category and puts the house\'s own first', () => {
  const all = materialEntries({ my_oak: { color: '#a77b52', pattern: 'decking', name: 'My oak' } });
  expect(MATERIAL_CATEGORIES).toEqual(['floor', 'wall', 'façade', 'roof', 'outdoor']);
  const own = all.filter(e => e.source === 'house');
  expect(own.map(e => e.id)).toEqual(['my_oak']);
  expect(own[0]).toMatchObject({ name: 'My oak', pattern: 'decking', category: 'outdoor', color: '#a77b52' });
  expect(all.find(e => e.id === 'herringbone')).toMatchObject({ category: 'floor', pattern: 'herringbone', source: 'library' });
  expect(all.find(e => e.id === 'roof_tiles')?.category).toBe('roof');
  expect(all.find(e => e.id === 'brick')?.category).toBe('façade');
  expect(all.find(e => e.id === 'glass')).toBeUndefined();
  expect(new Set(all.map(e => e.category))).toEqual(new Set(MATERIAL_CATEGORIES));
});

test('search matches name, id, pattern and category', () => {
  const all = materialEntries({});
  expect(searchMaterials(all, 'herring').map(e => e.id)).toEqual(['herringbone']);
  expect(searchMaterials(all, 'roof').every(e => /roof/.test(e.id + e.name + e.category + (e.pattern ?? '')))).toBe(true);
  expect(searchMaterials(all, 'zzzz')).toEqual([]);
});

test('New material writes a materials: section and validates', () => {
  const raw = 'house: T\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - {from: [0, 0], to: [4, 0], outer: true}\n      - {from: [4, 0], to: [4, 3], outer: true}\n      - {from: [4, 3], to: [0, 3], outer: true}\n      - {from: [0, 3], to: [0, 0], outer: true}\n    rooms: []\n';
  const doc = HouseDocument.parse(raw);
  const { id, spec } = newMaterial({ name: 'Red brick', color: '#b0634c', pattern: 'brick', scale: 1.5 }, ['brick']);
  expect(id).toBe('red_brick');
  expect(spec).toEqual({ name: 'Red brick', color: '#b0634c', pattern: 'brick', scale: 1.5 });
  addMaterial(doc as any, id, spec);
  expect(doc.toString()).toContain('materials:');
  expect((normalize(doc.raw() as any) as any).materials.red_brick.scale).toBe(1.5);
  // a taken id gets a number
  expect(newMaterial({ name: 'Red brick', color: '#b0634c', pattern: '', scale: 1 }, ['red_brick']).id).toBe('red_brick_2');
  expect(newMaterial({ name: 'x', color: '#b0634c', pattern: '', scale: 1 }, []).spec.pattern).toBeUndefined();
});

test('the Furniture library lists the house\'s own models', () => {
  const raw = { floors: [{ furniture: [
    { type: 'chair', model: 'lib:chair-oak', size: [0.5, 0.5, 0.9], name: 'A' },
    { type: 'chair', model: 'lib:chair-oak', name: 'B' },
    { type: 'sofa', model: 'models/mine.glb', name: 'C' },
    { type: 'sofa', name: 'plain' },
  ] }] };
  const m = houseModels(raw);
  expect(m.map(x => x.model)).toEqual(['lib:chair-oak', 'models/mine.glb']);
  expect(m[0]).toMatchObject({ type: 'chair', count: 2, size: [0.5, 0.5, 0.9] });
});

import { copyId, sheen } from '../src/app/materials-library.ts';
test('copy ids and the sheen preview', () => {
  expect(copyId('fasad', ['fasad'])).toBe('fasad_copy');
  expect(copyId('fasad', ['fasad', 'fasad_copy'])).toBe('fasad_copy_2');
  expect(sheen('#b0634c', 0.2, 0, 1)).toContain('#b0634c');
  expect(sheen('#b0634c', 0.2, 0, 0.5)).toContain('repeating-conic-gradient');
});

test('a material field lists every material, the house\'s own first; an exact id is picked over names (#356)', () => {
  const items = materialItems({ my_blue: { name: 'My blue', color: '#2244cc' }, brick: { color: '#112233' } });
  expect(items.slice(0, 2).map((i) => i.value)).toEqual(['my_blue', 'brick']);
  expect(items[0]).toMatchObject({ label: 'My blue', color: '#2244cc', hint: 'my_blue' });
  expect(items.filter((i) => i.value === 'brick')).toHaveLength(1);   // the house's replaces the library's
  for (const id of ['glass', 'wall', 'slabs']) expect(items.some((i) => i.value === id)).toBe(true);
  expect(filterItems(items, 'slabs')[0]!.value).toBe('slabs');
});

test('a built-in material is found in English and Swedish, by name, by kind and by colour word (#717)', () => {
  const first = (q: string) => filterItems(materialItems({}), q)[0]?.value;
  expect(['vit', 'svart', 'ek', 'trägolv', 'klinker', 'tegel', 'sten', 'white', 'oak'].map(first)).toEqual(['white', 'black', 'oak', 'wood_floor', 'floor_tiles', 'brick', 'stone', 'white', 'oak']);
  const all = (q: string) => filterItems(materialItems({ sage: { name: 'Mitt kök', color: '#8fae9c' } }), q).map((i) => i.value);
  expect(all('grön')).toEqual(expect.arrayContaining(['sage', 'grass', 'hedge']));
  expect(all('trä')).toEqual(expect.arrayContaining(['wood_floor', 'oak', 'decking', 'boards']));
  expect(all('ek')).toEqual(['oak']);                                    // not "fasadbeklädnad"
  const tab = searchMaterials(materialEntries({ sage: { name: 'Mitt kök', color: '#8fae9c' } }), 'grön').map((e) => e.id);
  expect(tab).toEqual(expect.arrayContaining(['sage', 'grass', 'lawn']));
  expect(tab).not.toContain('wood_floor');
});

import { LIBRARY } from '../src/geom/materials.ts';
import { builtInName, colourWords, patternName } from '../src/app/material-names.ts';
import { PATTERN_DEFS } from '../src/app/patterns.ts';
import { words as SV } from '../src/app/lang/sv.ts';
test('every built-in material and pattern has a Swedish name; English names are the library\'s (#717)', () => {
  for (const [id, [name]] of Object.entries(LIBRARY)) { expect(builtInName(id)).toBe(name); expect(SV[`${name}|material`], id).toBeTruthy(); }
  for (const p of Object.values(PATTERN_DEFS)) { expect(patternName(p.id)).toBe(p.name); expect(SV[`${p.name}|material`], p.id).toBeTruthy(); }
  const swedish = Object.keys(LIBRARY).map((id) => SV[`${LIBRARY[id]![0]}|material`]);
  expect(new Set(swedish).size).toBe(swedish.length);                    // no two read the same
  expect(['#ffffff', '#1d1e21', '#8a8f94', '#b5533c', '#c8d6e5', '#758568', '#665649'].map((c) => colourWords(c).split(' ')[0])).toEqual(['white', 'black', 'grey', 'red', 'blue', 'green', 'brown']);
});
