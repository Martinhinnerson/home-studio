// A picture "as in the 3D view now" (#835): what the view does not show is not in the scene. The viewport's side is its
// own cutaway, run here without a screen.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Cutaway, lowerWalls } from '../src/app/cutaway.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { photoCamera, shownNow } from '../src/app/photo-shown.ts';
import { build } from '../src/build.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { loadHouse } from '../src/core/index.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { gather } from '../src/photo/scene.ts';
import { asShown } from '../src/photo/shown.ts';
import { readWish, type PhotoShown } from '../src/photo/wish.ts';

const dir = 'examples/small-villa', { house } = loadHouse(readFileSync(`${dir}/house.yaml`, 'utf8'), { dir, lenient: true });
const nodes = (await build(house, { readFile: modelReader(dir), lenient: true, modelOnly: true })).nodes;
const floors = house.floors.map((f) => ({ id: f.id, name: f.name, z: f.z, cut: f.cut, height: f.height, building: f.building ?? null, walls: f.walls.map((w) => ({ rect: w.rect, horiz: w.horiz, outer: w.outer, out: w.out })) }));
const main = floors.findIndex((f) => !f.building), ground = floors[main]!;

/** The editor as far as shownNow reads it, the walls folded for a camera to the south. */
function editor(set: { whole?: boolean; site?: boolean; alone?: boolean } = {}) {
  const cutaway = new Cutaway(), model = new THREE.Group(), whole = set.whole ?? true;
  cutaway.update({ model, floors, dt: 10, cam: new THREE.Vector3(5, 12, 12), target: new THREE.Vector3(5, 0, -4), active: whole && !set.site, shown: (id) => id === ground.id });
  const vp = { mode: 'floor', floors, floor: main, site: !!set.site, roof: false, wholeWalls: whole, showContext: !set.alone, hiddenBuildings: new Set<string>(), cutaway, model, placedAs: undefined };
  return { vp, states: new ObjectStates(), shownAlternative: null } as any;
}
const seen = (shown: PhotoShown) => asShown(house, shown).view(nodes);
/** Every node with the floor it hangs under, and whether it is part of a façade or roof. */
function all(list: readonly SceneNode[], floor = '', facade = false): { n: SceneNode; floor: string; facade: boolean }[] {
  return list.flatMap((n) => {
    const f = n.extras?.floor !== undefined ? String(n.extras.floor) : floor, e = facade || n.extras?.exterior !== undefined;
    return [{ n, floor: f, facade: e }, ...all(n.children ?? [], f, e)];
  });
}
const corners = (n: SceneNode) => [...(n.mesh?.groups.values() ?? [])].flatMap((g) => { const out: number[][] = []; for (let i = 0; i + 8 < g.pos.length; i += 9) out.push([0, 1, 2].map((c) => (g.pos[i + c]! + g.pos[i + 3 + c]! + g.pos[i + 6 + c]!) / 3 + (n.loc?.[c] ?? 0))); return out; });
const upperWalls = (list: readonly SceneNode[], floor = ground.id) => all(list).filter((x) => !x.facade && x.floor === floor && x.n.extras?.upper && x.n.extras.role === 'wall_upper').flatMap((x) => corners(x.n));

describe('walls folded towards the camera', () => {
  const shown = shownNow(editor())!, out = seen(shown);
  test('the request is one the server takes', () => {
    expect(shown.lowered.length).toBeGreaterThan(0);
    expect(readWish({ width: 640, height: 360, samples: 8, shown })?.shown).toEqual(shown);
  });
  test('no roof, façade, ceiling or floor above; the garage stands closed beside it', () => {
    const list = all(out);
    // the garage's roof hangs under the house's main floor, and stays on the closed garage
    expect(list.filter((x) => x.facade && x.floor === ground.id && x.n.mesh && !x.n.name.includes('Garage')).map((x) => x.n.name)).toEqual([]);
    expect(list.some((x) => x.facade && x.floor === ground.id && x.n.name.includes('Garage roof'))).toBe(true);
    expect(list.filter((x) => x.floor === ground.id && x.n.extras?.ceiling)).toEqual([]);
    for (const above of floors.filter((f) => !f.building && f.z > ground.z)) expect(list.filter((x) => x.floor === above.id && (x.n.extras?.role === 'walls' || x.n.extras?.role === 'wall_upper' || x.facade))).toEqual([]);
    expect(upperWalls(out, 'garage').length).toBeGreaterThan(0);
    expect(gather(out).max[2]).toBeLessThan(gather(nodes).max[2]);
  });
  test('near walls end at the cut, far walls stand whole', () => {
    const before = upperWalls(nodes), after = upperWalls(out), cut = ground.z + ground.cut;
    const inBox = (p: number[]) => shown.lowered.some(([x0, y0, x1, y1, z0]) => p[0]! > x0 && p[0]! < x1 && p[1]! > y0 && p[1]! < y1 && p[2]! > z0 + 0.01);
    expect(before.filter(inBox).length).toBeGreaterThan(0);
    expect(after.filter(inBox)).toEqual([]);
    const lowered = lowerWalls(ground.walls, { cam: { x: 5, y: -12 }, target: { x: 5, y: 4 } });
    const whole = ground.walls.filter((w, i) => !lowered[i] && w.outer && w.horiz), near = ground.walls.filter((w, i) => lowered[i] && w.outer && w.horiz);
    expect(whole.length).toBeGreaterThan(0); expect(near.length).toBeGreaterThan(0);
    const height = (w: { rect: number[] }) => Math.max(0, ...after.filter(([x, y]) => x! > w.rect[0]! + 0.3 && x! < w.rect[2]! - 0.3 && y! > w.rect[1]! - 0.01 && y! < w.rect[3]! + 0.01).map((p) => p[2]!));
    expect(Math.max(...whole.map(height))).toBeGreaterThan(cut + 0.5);
    for (const w of near) expect(height(w)).toBeLessThanOrEqual(cut);
  });
});

test('walls cut at half height: nothing above the cut on the floor looked at, doors as built', () => {
  const out = seen(shownNow(editor({ whole: false }))!), list = all(out).filter((x) => x.floor === ground.id);
  expect(list.filter((x) => !x.facade && x.n.extras?.upper).map((x) => x.n.name)).toEqual([]);
  expect(list.filter((x) => x.n.extras?.stretch)).toEqual([]);
  expect(all(nodes).some((x) => x.floor === ground.id && x.n.extras?.stretch)).toBe(true);
});

test('a door in a lowered wall stays low, another stands full', () => {
  const shown = shownNow(editor())!, doors = all(nodes).filter((x) => x.floor === ground.id && x.n.extras?.role === 'door' && x.n.extras.stretch && x.n.loc);
  const one = doors[0]!.n.loc!, out = all(seen({ ...shown, doors: [[one[0], one[1], one[2]]] })).filter((x) => x.floor === ground.id && x.n.extras?.role === 'door');
  const stands = (x: (typeof out)[number]) => !!x.n.extras?.stretch;
  expect(out.filter((x) => x.n.loc?.join() === one.join()).some(stands)).toBe(false);
  expect(out.filter((x) => x.n.loc?.join() !== one.join()).some(stands)).toBe(true);
});

test('the floor alone has no ground; hidden things and buildings are gone', () => {
  expect(gather(seen(shownNow(editor({ alone: true }))!)).plot).toBeNull();
  expect(gather(seen(shownNow(editor())!)).plot).not.toBeNull();
  const ed = editor();
  const piece = house.floors[main]!.furniture[0]!, garage = house.floors.find((f) => f.building)!.building!;
  const there = asShown(house, { ...shownNow(ed)!, hidden: [piece.uid ?? piece.src], hiddenBuildings: [garage] });
  expect(there.house.floors[main]!.furniture.length).toBe(house.floors[main]!.furniture.length - 1);
});

test("the rooms' plates lie over no floor", () => {
  const keys = gather(nodes).pieces.map((p) => p.material.key);
  expect(keys).not.toContain('room_glow');
  expect(keys).toContain('herringbone');
});

test('the whole plot is the whole house, unless something in it is hidden', () => {
  expect(shownNow(editor({ site: true }))).toBeUndefined();
  expect(asShown(house, undefined).view(nodes)).toBe(nodes);
  const ed = editor({ site: true }), garage = house.floors.find((f) => f.building)!;
  ed.vp.hiddenBuildings.add(garage.building!);
  const there = asShown(house, shownNow(ed)!);
  expect(there.house.floors.some((f) => f.id === garage.id)).toBe(false);
  expect(there.view(nodes)).toBe(nodes);
});

test("a detached building looked at in its own metres: the camera is sent on the site", () => {
  const vp: any = { mode: 'floor', roof: false, placedAs: { at: [10, 0], rot: 90 }, controls: { target: new THREE.Vector3(1, 0, -2) }, camera: { position: new THREE.Vector3(3, 4, -2) }, persp: { fov: 40 } };
  expect(photoCamera(vp)).toEqual({ position: [8, 3, 4], target: [8, 1, 0], fov: 40 });
});

test('the server takes nothing on trust', () => {
  const shown = shownNow(editor())!, wish = (more: object) => readWish({ width: 640, height: 360, samples: 8, shown: { ...shown, ...more } });
  for (const bad of [{ floor: 1 }, { whole: 'yes' }, { lowered: [[1, 2, 3]] }, { lowered: Array(65).fill([0, 0, 1, 1, 0, 1]) }, { doors: [[0, 0, Infinity]] }, { hidden: [5] }, { frame: { at: [0], rot: 0 } }]) expect(wish(bad)).toBeNull();
  expect(readWish({ width: 640, height: 360, samples: 8, shown: 'all' })).toBeNull();
});
