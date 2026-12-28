import { test, expect } from 'bun:test';
import { CATALOGUE, searchCatalogue, insertFurniture, footprint } from '../src/app/catalogue.ts';
import { HouseDocument } from '../src/app/document.ts';
import { TYPES, GROUND_TYPES } from '../src/geom/furniture.ts';
import { BOATS } from '../src/geom/boats.ts';
import { PlaceTool } from '../src/app/place.ts';

test('catalogue covers indoor built-ins and the boats, with positive dimensions', () => {
  expect(CATALOGUE.map(x => x.type).sort()).toEqual(Object.keys(TYPES).filter(t => (!GROUND_TYPES.has(t) || t in BOATS) && t !== 'parts').sort());
  expect(CATALOGUE.every(x => x.size.every(n => n > 0))).toBe(true);
  expect(searchCatalogue('Living SOFA 2.2')[0].size).toEqual([2.2,.9,.8]);
  expect(searchCatalogue('round table')[0].type).toBe('round_table');
  expect(searchCatalogue('cylinder')[0].size).toEqual([.6,.6,.8]);
  expect(searchCatalogue('unknown')).toEqual([]);
  expect(searchCatalogue('aktersnurra').map(x => x.type)).toEqual(['small_motorboat']);
  expect(searchCatalogue('båt').map(x => x.type)).toEqual(['sport_boat', 'small_motorboat']);
});

test('preview rotates about centre and stays aligned with click', () => {
  const shape = footprint([3,5],[2,1,1],90);
  expect(shape[0][0]).toBeCloseTo(3.5);
  expect(shape[0][1]).toBeCloseTo(4);
});

test('insertion without an existing list preserves siblings and unique identities', () => {
  const doc = HouseDocument.parse('house: Test\nfloors:\n  - id: basement # keep\n    z: -2.6\n    walls: [[0, 0, 4, 0]]\n    furniture: [{type: box, id: sofa-1}]\n  - id: ground\n    z: 0\n    walls: [[0, 0, 4, 0]]\n');
  expect(insertFurniture(doc,1,'sofa',[2,3],90,.5)).toBe('sofa-2');
  expect(insertFurniture(doc,1,'sofa',[1,3],0,0)).toBe('sofa-3');
  expect(doc.findItem('sofa-2')?.item).toMatchObject({at:[2,3],rot:90,z:.5});
  expect(doc.toString()).toContain('# keep');
});

test('placement stays transient until click, rotates, snaps and exits', () => {
  const doc = HouseDocument.parse('house: Test\nfloors: [{id: ground, z: 0, walls: [[0, 0, 4, 0]]}]\n');
  const before = doc.toString();
  let finished = 0;
  let selected = '';
  const ed = {
    vp: { floor: 0, floorZ: () => 0, floorPoint: () => [2.41,3.8], metresPerPixel: () => .01 },
    overlay: { set() {}, label() {} }, raw: doc.raw(), gridStep: .5,
    live() {},
    edit(fn: (d: HouseDocument) => void) { fn(doc); return true; },
    selectionFrom: ({uid}: {uid:string}) => uid, select(uid: string) { selected = uid; },
    states: { hides: () => false, version: 0 },
  };
  const tool = new PlaceTool(ed as any, () => { finished++; });
  tool.choose('chair');
  tool.hover({} as PointerEvent);
  tool.key({key:'Escape'} as KeyboardEvent);
  expect(doc.toString()).toBe(before);
  tool.choose('chair');
  tool.key({key:'r'} as KeyboardEvent);
  tool.click({} as PointerEvent);
  expect(doc.findItem(selected)?.item).toMatchObject({at:[2.5,4],rot:90});
  expect(finished).toBe(2);
});

test('library models are listed for the Library category and place as a box with model and size', async () => {
  const { LIBRARY_MODELS, searchLibraryModels, libraryPlacement } = await import('../src/app/catalogue.ts');
  expect(LIBRARY_MODELS.map(m => m.id)).toContain('sofa-jattebo');
  expect(searchLibraryModels('sofa').map(m => m.id)).toContain('sofa-jattebo');
  expect(searchLibraryModels('blue cabinet').map(m => m.id)).toEqual(['cabinet-blue']);
  expect(searchLibraryModels('zzz')).toEqual([]);
  const m = LIBRARY_MODELS.find(x => x.id === 'cabinet-blue')!;
  expect(libraryPlacement(m)).toEqual({ type: 'box', extra: { model: 'lib:cabinet-blue', size: m.size } });
});
