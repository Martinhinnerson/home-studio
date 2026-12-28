// The walls of a floor in Live (#831): nothing of a roof stands over them, what stands on the ceiling goes with the
// roof, and the walls are the host's choice, which the viewer does not write down. The card's defaults are as before.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import * as THREE from 'three';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { HouseCore } from '../src/viewer/core.ts';
import { bareConfig } from '../src/viewer/host.ts';
import { showsWithFloor } from '../src/viewer/roles.ts';

const model = async (file: string) => (await build(normalize(HouseDocument.parse(await Bun.file(join(import.meta.dir, 'fixtures', file)).text()).raw()), { now: new Date(0), readFile: async () => { throw new Error('no files here'); } })).nodes;

/** The parts of the outside that a floor view with whole walls shows, by name. */
const shown = async (file: string, gables?: boolean) => (await model(file)).flatMap((r) => (r.children ?? []).filter((c) => c.extras?.exterior !== undefined).flatMap((c) => c.children ?? []))
  .filter((n) => showsWithFloor({ name: n.name, userData: n.extras ?? {} }, gables)).map((n) => n.name);

test('no gable, dormer or roof window stands over a floor: gable, shed and joined roofs, and a building of its own', async () => {
  for (const file of ['model/roofs.yaml', 'model/roof-windows.yaml', 'buildings/house.yaml']) expect(await shown(file, false)).toEqual([]);
  // the card shows what it always did
  expect(await shown('model/roofs.yaml')).toEqual(['Facade gable Main', 'Facade gable Lean-to']);
  expect(await shown('model/roof-windows.yaml')).toContain('Main window 1');
});

test('an outer wall and its window in the outside group are still the floor\'s', () => {
  for (const o of [{ name: 'Facade', userData: { role: 'facade', src: 'ground.walls[0]' } }, { name: 'Window 3', userData: { role: 'window' } }]) expect(showsWithFloor(o, false)).toBe(true);
  expect(showsWithFloor({ name: 'Facade_gable', userData: { role: 'facade' } }, false)).toBe(false);          // an older model says it only in the name
});

function core(): any {
  const c = Object.create(HouseCore.prototype), floor = new THREE.Group(), box = (role: string, z0: number, z1: number, extra = {}) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, z1 - z0, 1));
    m.position.y = (z0 + z1) / 2;
    m.userData = { role, ...extra };
    floor.add(m);
    return m;
  };
  floor.userData = { floor: 'ground' };
  const wall = box('wall_upper', 1.25, 2.5, { upper: 1 });
  const parts = { shelf: box('furniture', 1.9, 2.3), high: box('furniture', 2.3, 3), chimney: box('furniture', 2.5, 4.2), aerial: box('furniture', 2.7, 5), wall };
  Object.defineProperties(c, Object.fromEntries(Object.entries({ _model: new THREE.Group().add(floor), _uppers: [{ node: wall, floor: 'ground', ext: false, ceiling: false }],
    _fullWalls: true, _smartWalls: true, _gables: true, _aloft: undefined, _ready: false, _lens: {} }).map(([k, value]) => [k, { value, writable: true }])));
  return Object.assign(c, { parts });
}

test('what stands on the ceiling hides and comes back with the roof; what hangs in the room stays', () => {
  const c = core(), seen = () => Object.entries(c.parts as Record<string, THREE.Object3D>).filter(([, o]) => o.visible).map(([k]) => k);
  c._hideAloft(false);
  expect(c._aloft).toBeUndefined();                            // the card never asks: nothing is measured
  c._hideAloft(true);
  expect(seen()).toEqual(['shelf', 'high', 'wall']);
  c._hideAloft(false);
  expect(seen()).toEqual(['shelf', 'high', 'chimney', 'aerial', 'wall']);
});

test('the host\'s walls and lens: only what is given changes', () => {
  const c = core();
  c._takeWalls({ gables: false });
  expect([c._fullWalls, c._smartWalls, c._gables]).toEqual([true, true, false]);
  c._takeWalls({ whole: false, lower: false });
  expect([c._fullWalls, c._smartWalls, c._gables]).toEqual([false, false, false]);
  c._takeLens({ orbit: 60 });
  c._takeLens({ walk: 500 });
  expect(c._lens).toEqual({ orbit: 60, walk: 100 });
  c._takeLens({ orbit: null });
  expect(c._lens).toEqual({ walk: 100 });
  // a mount without the new options: as the card has always been
  expect(bareConfig({ model: { glbUrl: 'x' } })).not.toHaveProperty('smart_walls');
});
