// A thing's key in the comparison of two houses (core/alternatives.ts elements) is made of ids and names people choose:
// a floor called `top`, a roof called "In order" or a wall called `o` must not read as one of the keys' own words.
import { describe, expect, test } from 'bun:test';
import { parse, stringify } from 'yaml';
import { changeList } from '../src/app/change-list.ts';
import { diffElements, floorKey, floorOfKey, mergeAlt, wallOfKey } from '../src/core/alternatives.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { outsideBuilding } from '../src/core/designs.ts';
import { houseToBatch } from '../src/core/house-batch.ts';

interface Names { floor?: string; roof?: string; building?: string; item?: string; wall?: string }
const house = ({ floor = 'main', roof = 'Main roof', building = 'Shed', item = 'sofa', wall = 'w2' }: Names): any => ({
  house: 'Made up', buildings: [{ name: building, at: [20, 0], rot: 10 }],
  floors: [
    { id: 'under', z: -2.6, height: 2.4, walls: [{ id: 'x1', from: [0, 0], to: [8, 0] }] },
    { id: floor, name: 'Living', z: 0, height: 2.5, walls: [{ id: 'w1', from: [0, 0], to: [8, 0] },
      { id: wall, from: [8, 0], to: [8, 5], openings: [{ id: 'o1', type: 'window', offset: 1, width: 1 }] }, { id: 'w3', from: [8, 5], to: [0, 5] }, { id: 'w4', from: [0, 5], to: [0, 0] }],
      furniture: [{ id: item, type: 'sofa', at: [1, 4] }] },
    { id: 'shed', building, z: 0, height: 2.4, walls: [{ id: 'b1', from: [0, 0], to: [4, 0] }] },
  ],
  site: { roofs: [{ name: roof, floor, type: 'gable', pitch: 30 }] },
});
const EDITS: Record<string, (h: any) => void> = {
  'a wall': (h) => { h.floors[1].walls[0].thickness = 0.3; },
  'an opening': (h) => { h.floors[1].walls[1].openings[0].width = 1.2; },
  'a wall gone': (h) => { h.floors[1].walls.splice(1, 1); },
  'furniture moved': (h) => { h.floors[1].furniture[0].at = [2, 4]; },
  'furniture added': (h) => { h.floors[1].furniture.push({ id: 'chair', type: 'chair', at: [5, 2] }); },
  'furniture gone': (h) => { h.floors[1].furniture = []; },
  'the floor': (h) => { h.floors[1].name = 'Sitting'; },
  'the floor gone': (h) => { h.floors.splice(1, 1); Object.assign(h.site.roofs[0], { floor: 'under', rect: [0, 0, 8, 5] }); },
  'the roof': (h) => { h.site.roofs[0].pitch = 33; },
  'the building': (h) => { h.buildings[0].at = [21, 0]; },
};
const NAMES: Names[] = [
  ...['top', '@site', '@buildings', 'floors', 'floors order', 'floor', 'walls', 'buildings', 'floor:top', 'top/walls', 'a/floor', 'half%2Fup', 'new order'].map((floor) => ({ floor })),
  ...['In order', 'top/x', 'floor', 'x/o/y'].flatMap((n) => [{ roof: n }, { building: n }, { item: n }]),
  ...['o', 'floor', 'walls', 'top'].map((wall) => ({ wall })),
];

describe('whatever things are called', () => {
  for (const names of NAMES) test(JSON.stringify(names), () => {
    for (const [what, edit] of Object.entries(EDITS)) {
      const a = house(names), b = structuredClone(a);
      edit(b);
      const from = stringify(a), r = houseToBatch(from, stringify(b));
      expect([what, r.uncovered]).toEqual([what, []]);
      let text = from;
      for (const ops of r.batches) text = stageWithConstraints(text, ops as any).document.toString();
      expect([what, parse(text)]).toEqual([what, b]);
      // and as an alternative, taken onto a house that was changed elsewhere since
      const m = mergeAlt(from, stringify(b), stringify({ ...structuredClone(a), house: 'Renamed' }));
      expect([what, parse(m.text ?? '{}')]).toEqual([what, { ...b, house: 'Renamed' }]);
    }
  });
  test('an opening added to a wall called o', () => {
    const a = house({ wall: 'o' }), b = structuredClone(a);
    b.floors[1].walls[1].openings.push({ id: 'o2', type: 'window', offset: 3, width: 1 });
    expect(houseToBatch(stringify(a), stringify(b)).whole).toBe(true);
    expect(parse(mergeAlt(stringify(a), stringify(b), stringify({ ...a, house: 'Renamed' })).text!).floors).toEqual(b.floors);
  });
  test('a thing left out of the batch is named, also beside one whose id begins the same', () => {
    const a = house({}), b = structuredClone(a);
    b.floors[1].furniture.push({ id: 'x', type: 'no-such-thing', at: [1, 1] }, { id: 'x.y', type: 'no-such-thing', at: [2, 2] });
    const r = houseToBatch(stringify(a), stringify(b));
    expect(r.whole).toBe(false);
    expect(r.uncovered.map((u) => u.thing)).toEqual(expect.arrayContaining(['main/furniture/x', 'main/furniture/x.y']));
  });
});

describe('the keys', () => {
  test('a floor keeps its id as key unless that would read as something else, and is found again', () => {
    for (const id of ['ground', 'floors', 'floor', '100%']) expect(floorKey(id)).toBe(id);
    expect(floorKey('top')).toBe('floor:top');
    for (const id of ['ground', '100%', 'top', '@site', 'a/b%2F', 'floor:top', '%2F']) expect(floorOfKey(`${floorKey(id)}/walls/w1`)).toBe(id);
    expect(['top/site', '@site/roofs/a', '@buildings/name:a'].map(floorOfKey)).toEqual([null, null, null]);
    expect(['g/walls/o/o/x', 'g/walls/o', 'g/furniture/a/o/b'].map(wallOfKey)).toEqual(['g/walls/o', null, null]);
  });
  test('the words of the changes, and a design of a building whose floor is called top', () => {
    const a = house({ floor: 'top' }), b = structuredClone(a);
    b.floors[1].furniture[0].at = [2, 4];
    expect(changeList(stringify(a), stringify(b)).changes.map((c) => c.where)).toEqual(['Living']);
    b.floors[1].name = 'Sitting';
    expect(outsideBuilding(stringify(a), stringify(b), 'Shed')).toEqual(['floor top: furniture sofa (changed)', 'floor top (changed)']);
    for (const h of [a, b]) h.floors[1].building = 'Shed';
    expect(diffElements(a, b)).toHaveLength(2);
    expect(outsideBuilding(stringify(a), stringify(b), 'Shed')).toEqual([]);
  });
});
