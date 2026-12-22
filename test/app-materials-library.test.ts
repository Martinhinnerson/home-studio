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
