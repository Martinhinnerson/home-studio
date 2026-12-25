// Every shipped model has a readable name in English and Swedish (#574), and the search finds it by either and by id.
import { expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MODEL_NAMES, modelName, modelWords } from '../src/app/model-names.ts';
import { words as SV } from '../src/app/lang/sv.ts';
import { LIBRARY_MODELS, searchCatalogue, searchLibraryModels } from '../src/app/catalogue.ts';

const kit = readdirSync(join(import.meta.dir, '../library/kenney')).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
const shipped = [...kit, ...LIBRARY_MODELS.map((m) => m.model)];

test('every shipped model has an English and a Swedish name', () => {
  expect(shipped.filter((id) => !MODEL_NAMES[id] || !SV[MODEL_NAMES[id]!])).toEqual([]);
  expect(Object.keys(MODEL_NAMES).filter((id) => !shipped.includes(id))).toEqual([]);
  // no two models of one collection read the same
  for (const list of [kit, LIBRARY_MODELS.map((m) => m.model)]) expect(new Set(list.map(modelName)).size).toBe(list.length);
});

test('names read as words; a model without one gets one from its id', () => {
  expect(modelName('tableCoffee')).toBe('Coffee table');
  expect(modelName('pillowBlue')).toBe('Blue cushion');
  expect(modelName('lib:tv-wall')).toBe('TV, flat, wall-mounted');
  expect(modelName('models/MyOwnChair_v2.glb')).toBe('My own chair v 2');
  expect(modelName('models/wall.glb')).toBe('Wall');
  expect(modelName('lib:not-there')).toBe('Not there');
  expect(modelName('constructor')).toBe('Constructor');
});

test('search finds a model by its English name, its Swedish name and its old id', () => {
  for (const q of ['coffee table', 'soffbord', 'tablecoffee']) expect(modelWords('tableCoffee')).toContain(q);
  for (const q of ['kettle', 'vattenkokare', 'lib:kettle']) expect(searchLibraryModels(q).map((m) => m.id)).toContain('kettle');
  expect(searchCatalogue('soffa').map((e) => e.type)).toContain('sofa');
});
