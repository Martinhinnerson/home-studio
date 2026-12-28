// Single garden things from the Furniture tab (#853).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOGUE, insertFurniture, searchCatalogue } from '../src/app/catalogue.ts';
import { GARDEN_THINGS, searchGarden } from '../src/app/garden-things.ts';
import { applyCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { TYPES, GROUND_TYPES } from '../src/geom/furniture.ts';
import { BOATS } from '../src/geom/boats.ts';
import { uids } from '../src/core/normalize.ts';

const villa = readFileSync(join(import.meta.dir, '../examples/small-villa/house.yaml'), 'utf8');

function editor(text: string) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    ed.load(text, null);
    return ed;
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

test('the garden things are types the builder draws, and none of them is indoor furniture', () => {
  for (const g of GARDEN_THINGS) {
    expect(TYPES[g.builds]).toBeDefined();
    expect(GROUND_TYPES.has(g.builds)).toBe(true);
    expect(g.size.every((n) => n > 0)).toBe(true);
  }
  const keys = GARDEN_THINGS.map((g) => g.type);
  expect(new Set(keys).size).toBe(keys.length);
  // AI furnishing, the recipes and Replace with read CATALOGUE: a garden thing is never in it
  expect(CATALOGUE.filter((c) => keys.includes(c.type) || (GROUND_TYPES.has(c.type) && !(c.type in BOATS)))).toEqual([]);
  for (const not of ['paving', 'hedge', 'fence', 'water', 'flowerbed', 'stones', 'shed']) expect(GARDEN_THINGS.map((g) => g.builds)).not.toContain(not);
});

test('search finds them in English and Swedish, and leaves the indoor search as it was', () => {
  const found = (q: string) => searchGarden(q).map((g) => g.type);
  const trees = ['tree', 'birch', 'spruce', 'pine'];
  expect(found('tree')).toEqual(trees);
  expect(found('träd')).toEqual(trees);
  expect(found('tall')).toEqual(['pine']);
  expect(found('gran')).toEqual(['spruce']);
  expect(found('björk')).toEqual(['birch']);
  expect(found('buske')).toEqual(['bush']);
  expect(found('Pine')).toEqual(['pine']);
  expect(found('trädgård')).toEqual(GARDEN_THINGS.map((g) => g.type));
  expect(found('sofa')).toEqual([]);
  for (const q of ['tree', 'träd', 'tall', 'gran', 'björk', 'buske']) expect(searchCatalogue(q)).toEqual([]);
});

test('small-villa: a pine and a bush at the plot, the pine moved, undone step by step to the exact text', () => {
  const ed = editor(villa);
  const ids = () => [...uids(ed.doc!.raw()).values()];
  const was = ids();
  let pine = '', bush = '';
  ed.edit((d) => { pine = insertFurniture(d, 'site', 'pine', [-8, -4], 0, 0); });
  const withPine = ed.doc!.toString();
  ed.edit((d) => { bush = insertFurniture(d, 'site', 'bush', [-6, -4], 0, 0); });
  const both = ed.doc!.toString();
  expect([pine, bush]).toEqual(['tree-1', 'bush-1']);
  expect(ed.doc!.findItem(pine)!.item).toMatchObject({ type: 'tree', shape: 'pine', name: 'Pine 1', at: [-8, -4], h: 7 });
  expect(ed.doc!.findItem(bush)!.item).toMatchObject({ type: 'bush', name: 'Bush 1', r: 0.5 });
  expect(ids().filter((i) => i !== pine && i !== bush)).toEqual(was);
  // exactly two lines more, everything else byte for byte
  const added = (text: string) => text.split('\n').filter((l) => !/name: (Pine|Bush) 1\b/.test(l)).join('\n');
  expect(both.split('\n').length).toBe(villa.split('\n').length + 2);
  expect(added(both)).toBe(villa);

  ed.edit((d) => { applyCommands(d, [{ op: 'item.set', id: pine, at: [-9, -5] }]); });
  expect(ed.doc!.findItem(pine)!.item.at).toEqual([-9, -5]);
  ed.undo(); ed.undo();                       // the move, then the bush
  expect(ed.doc!.toString()).toBe(withPine);
  ed.undo();
  expect(ed.doc!.toString()).toBe(villa);
});

test('the tree kinds number their names each on its own, and a floor takes no garden thing', () => {
  const ed = editor(villa);
  const names: string[] = [], made: string[] = [];
  for (const [kind, x] of [['pine', 1], ['spruce', 2], ['pine', 3]] as const) ed.edit((d) => { made.push(insertFurniture(d, 'site', kind, [x, -4], 0, 0)); });
  for (const id of made) names.push(String(ed.doc!.findItem(id)!.item.name));
  // the villa already has Spruce 1 to 3
  expect(names).toEqual(['Pine 1', 'Spruce 4', 'Pine 2']);
  expect(made).toEqual(['tree-1', 'tree-2', 'tree-3']);
  expect(() => insertFurniture(ed.doc!, 0, 'pine', [1, 1], 0, 0)).toThrow('Whole plot');
});
