// The floor list by building (#598) and what the 3D floor view shows of other buildings (#599).
import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { floorGroups, groundFloor, keptFloor, manyBuildings, otherBuildings, shownFloor, stepLevel, type Level } from '../src/app/building-floors.ts';
import { applyVisibility } from '../src/app/viewport.ts';
import { readFileSync } from 'node:fs';
import { HouseDocument } from '../src/core/document.ts';
import { roofBuildings } from '../src/app/building-view.ts';
import { roofPick, roofPlanSvg } from '../src/app/plan-roof.ts';

// file order: the house's floors with a cottage's in between, as they sort by z
const floors = [
  { id: 'cellar', z: -2.6 },
  { id: 'main', z: 0 },
  { id: 'upper', z: 3 },
  { id: 'c1', z: -0.3, building: 'Cottage' },
  { id: 'c2', z: 2.3, building: 'Cottage' },
];
const at = (floor: number, more: Partial<Level> = {}): Level => ({ site: false, roof: false, floor, roofBuilding: null, ...more });

test('floors by building, the house first, top down', () => {
  expect(floorGroups(floors)).toEqual([{ building: null, floors: [2, 1, 0] }, { building: 'Cottage', floors: [4, 3] }]);
  expect(manyBuildings(floors)).toBe(true);
  expect(manyBuildings(floors.slice(0, 3))).toBe(false);
  expect(manyBuildings(floors.slice(3))).toBe(false);                  // every floor in one detached building
  expect(floorGroups([{ id: 'a', z: 0, building: 'A' }, { id: 'b', z: 0, building: 'B' }]).map((g) => g.building)).toEqual(['A', 'B']);
});

test('a step up or down stays in the building, the roof above and the site below', () => {
  expect(stepLevel(floors, at(3), 1, true)).toEqual({ to: 'floor', floor: 4 });
  expect(stepLevel(floors, at(4), 1, true)).toEqual({ to: 'roof', building: 'Cottage' });
  expect(stepLevel(floors, at(4), 1, false)).toBeNull();
  expect(stepLevel(floors, at(2), 1, true)).toEqual({ to: 'roof', building: null });
  expect(stepLevel(floors, at(3), -1, true)).toEqual({ to: 'site' });              // not the house's main floor
  expect(stepLevel(floors, at(0), -1, true)).toEqual({ to: 'site' });
  expect(stepLevel(floors, at(1, { roof: true, roofBuilding: 'Cottage' }), -1, true)).toEqual({ to: 'floor', floor: 4 });
  expect(stepLevel(floors, at(1, { roof: true, roofBuilding: 'Cottage' }), 1, true)).toBeNull();
  expect(stepLevel(floors, at(3, { site: true }), 1, true)).toEqual({ to: 'floor', floor: 4 });
});

test('a building opens on its ground floor', () => {
  expect(groundFloor(floors, null, -0.3)).toBe(1);                     // not the cellar
  expect(groundFloor(floors, 'Cottage', -0.3)).toBe(3);
  expect(groundFloor([{ id: 'x', z: -3 }], null)).toBe(0);
});

test('a floor taken away leaves the view in its building', () => {
  const was = shownFloor(floors, 4);
  expect(keptFloor(floors, was, 4)).toBe(4);
  expect(keptFloor(floors.filter((f) => f.id !== 'c2'), was, 3)).toBe(3);              // the cottage's other floor
  expect(keptFloor(floors.filter((f) => f.id !== 'main'), was, 3)).toBe(3);            // the same floor, moved
  const c1 = shownFloor(floors, 3);
  expect(keptFloor(floors.filter((f) => f.id !== 'cellar'), c1, 3)).toBe(2);           // the index now means c2: stay on c1
  expect(keptFloor(floors.slice(0, 3), c1, 2)).toBe(1);                                // the building is gone: the house
  expect(keptFloor(floors.filter((f) => f.id !== 'cellar'), c1, 0)).toBe(0);           // another floor was chosen
});

test('with the surroundings on, other buildings stand closed round the floor and the ground shows', () => {
  const model = new THREE.Group();
  const node = (data: Record<string, unknown>) => Object.assign(new THREE.Object3D(), { userData: data });
  const parts = floors.map((f) => {
    const root = node({ floor: f.id }), room = node({ room: f.id }), lawn = node({ role: 'ground' }), roof = node({ exterior: f.id });
    root.add(room, roof, ...(f.id === 'main' ? [lawn] : []));
    model.add(root);
    return { root, room, lawn, roof };
  });
  const seen = (o: THREE.Object3D): boolean => o.visible && (!o.parent || seen(o.parent));
  for (const floor of [3, 4]) {                                        // in the cottage
    applyVisibility(model, { floors: floors as never, floor, outside: false, isolated: false, wholeOwn: false });
    expect(seen(parts[1].lawn)).toBe(true);
    expect([0, 1, 2].map((i) => seen(parts[i].room))).toEqual([false, false, false]);
    expect([0, 1, 2].map((i) => seen(parts[i].roof))).toEqual([true, true, true]);
  }
  applyVisibility(model, { floors: floors as never, floor: 3, outside: false, isolated: true, wholeOwn: false });
  expect(parts.map((p) => p.root.visible)).toEqual([false, false, false, true, false]);
});

test('a roof shows with its own building, whatever floor root it hangs under', () => {
  // as the build does it: both roofs in the exterior of the house's main floor
  const model = new THREE.Group();
  const node = (data: Record<string, unknown>) => Object.assign(new THREE.Object3D(), { userData: data });
  const roots = floors.map((f) => node({ floor: f.id }));
  const exterior = node({ exterior: 'main' }), mine = node({ src: 'roof.roofs[0]' }), theirs = node({ src: 'roof.roofs[1].posts' }), pergola = node({ role: 'furniture' });
  exterior.add(mine, theirs, pergola);
  roots[1].add(exterior, node({ role: 'ground' }));
  model.add(...roots);
  const seen = (o: THREE.Object3D): boolean => o.visible && (!o.parent || seen(o.parent));
  const roofs = new Map([[0, null], [1, 'Cottage']]);
  const show = (floor: number, more: { outside?: boolean; isolated?: boolean } = {}) => {
    applyVisibility(model, { floors: floors as never, floor, outside: false, isolated: false, wholeOwn: false, roofs, ...more });
    return [seen(mine), seen(theirs), seen(pergola)];
  };
  for (const floor of [3, 4]) expect(show(floor)).toEqual([true, false, true]);     // in the cottage: the house closed
  for (const floor of [0, 1, 2]) expect(show(floor)).toEqual([false, true, false]); // in the house, its base root shown or not
  expect(show(0, { outside: true })).toEqual([true, true, true]);
  expect(show(1, { isolated: true })).toEqual([false, false, false]);
  expect(show(3)).toEqual([true, false, true]);                                     // and back again
});

test('at the roof level the other buildings\' roofs are told apart, turned or not (#738)', () => {
  const house = HouseDocument.parse(readFileSync(new URL('./fixtures/roof-view/yard.yaml', import.meta.url), 'utf8').replace(/^buildings:\n.*\n/m, '')).house();
  const of = roofBuildings(house)!;
  expect([0, 1].map((i) => otherBuildings(of, 'Shed', i))).toEqual([true, false]);
  expect([0, 1].map((i) => otherBuildings(of, null, i))).toEqual([false, true]);
  expect(otherBuildings(of, 'Shed', 7)).toBe(false);                // a roof just added, not drawn yet
  expect(otherBuildings(undefined, null, 0)).toBe(false);           // a house alone

  // both stand in the same coordinates: only whose they are keeps a click off the other one
  const skip = (here: string | null) => (i: number) => otherBuildings(of, here, i);
  expect(roofPick(house, [21, 1], undefined, skip(null))).toBeNull();
  expect(roofPick(house, [21, 1], undefined, skip('Shed'))).toBe('roof.roofs[1]');
  const svg = roofPlanSvg(house, house.floors[0]!, skip('Shed'));
  expect([...svg.matchAll(/data-roof="(\d)"( opacity)?/g)].map((m) => `${m[1]}${m[2] ? ' dim' : ''}`).sort()).toEqual(['0 dim', '1']);
});
