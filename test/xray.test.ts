// X-ray (#337, src/app/xray.ts): which key, what goes see-through, and that every mesh gets its own material back.
import { expect, test } from 'bun:test';
import * as THREE from 'three';
import type { Mark } from '../src/app/highlight.ts';
import { isBig, isXrayKey, prismPlanes, seeThrough, Sources, XRay } from '../src/app/xray.ts';

test('the key is the one left of 1, without Ctrl, Cmd or Alt', () => {
  const k = (code: string, mod = {}) => isXrayKey({ code, ctrlKey: false, metaKey: false, altKey: false, ...mod });
  expect(k('Backquote')).toBe(true);
  expect(k('IntlBackslash')).toBe(true);
  expect(k('KeyX')).toBe(false);                                  // X flips a door
  for (const mod of ['ctrlKey', 'metaKey', 'altKey']) expect(k('Backquote', { [mod]: true })).toBe(false);
});

test('held by the key, a pointer or a toggle until all let go', () => {
  const s = new Sources();
  expect(s.on).toBe(false);
  s.key = 'Backquote'; s.pointer = 1; s.key = null;
  expect(s.on).toBe(true);
  s.latched = true; s.clear();
  expect(s.on).toBe(false);
});

test('big furniture: tall with a footprint, or bulky', () => {
  expect(isBig(1, 2.1, 0.6)).toBe(true);                          // wardrobe
  expect(isBig(2.2, 0.8, 0.95)).toBe(true);                       // sofa
  expect(isBig(0.3, 1.6, 0.3)).toBe(false);                       // floor lamp stand
  expect(isBig(0.45, 0.9, 0.45)).toBe(false);                     // chair
});

test('walls, roofs, ceilings and slabs above go see-through; the rest stays', () => {
  for (const role of ['walls', 'wall_upper', 'facade', 'window', 'door', 'roof', 'ceiling_low']) expect(seeThrough({ role })).toBe(true);
  for (const role of ['lamp', 'electrical', 'ground', 'ground_item', 'stairs', 'foundation', '']) expect(seeThrough({ role })).toBe(false);
  expect(seeThrough({ role: 'floor' })).toBe(false);
  expect(seeThrough({ role: 'floor', above: true })).toBe(true);
  expect(seeThrough({ role: 'furniture', big: true })).toBe(true);
  expect(seeThrough({ role: 'furniture' })).toBe(false);
  expect(seeThrough({ role: 'stairs', exterior: true })).toBe(true);
  expect(seeThrough({ role: 'lamp', exterior: true })).toBe(false);
});

test('a flat footprint keeps nothing solid; a prism keeps what is in it, a little beyond', () => {
  const at = new THREE.Matrix4();
  expect(prismPlanes(new THREE.PlaneGeometry(1, 1), at)).toBeNull();
  const planes = prismPlanes(new THREE.BoxGeometry(2, 2, 2), at)!;
  expect(planes.length).toBe(6);
  const inside = (x: number) => planes.every((p) => p.distanceToPoint(new THREE.Vector3(x, 0, 0)) >= 0);
  expect(inside(0)).toBe(true);
  expect(inside(1.05)).toBe(true);
  expect(inside(1.2)).toBe(false);
});

function scene() {
  const root = new THREE.Group(), model = new THREE.Group(), floor = new THREE.Group();
  floor.userData = { floor: 'ground' };
  const paint = new THREE.MeshStandardMaterial({ name: 'paint' });
  const mesh = (role: string) => { const m = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 2), paint); m.userData = { role }; floor.add(m); return m; };
  const walls = mesh('walls'), stairs = mesh('stairs');
  model.add(floor);
  root.add(model);
  const state = { view: 'floor|ground', marks: [] as Mark[], threeD: true };
  const xray = new XRay({ model, root, threeD: () => state.threeD, outside: () => false, key: () => state.view,
    floors: () => [{ id: 'ground', z: 0 }], selected: () => state.marks, cut: () => {}, redraw: () => {} });
  return { xray, state, paint, walls, stairs, floor, root };
}
const origin = new THREE.Vector3();

test('the materials come back, the shared one is never changed, and a click goes through what is see-through', () => {
  const { xray, paint, walls, stairs, root } = scene();
  xray.set(true);
  expect(walls.material).not.toBe(paint);
  expect((walls.material as THREE.Material).depthWrite).toBe(false);
  expect(stairs.material).toBe(paint);
  expect(paint.transparent).toBe(false);
  expect(xray.passes(walls, origin)).toBe(true);
  expect(xray.passes(stairs, origin)).toBe(false);
  xray.set(false);
  expect(walls.material).toBe(paint);
  expect(xray.passes(walls, origin)).toBe(false);
  expect(root.children.find((c) => c.name === 'xray')!.children.length).toBe(0);
});

test('a selected thing stays solid; a selected wall keeps a clipped copy and takes a click there', () => {
  const { xray, state, paint, walls, root } = scene();
  xray.set(true);
  state.marks = [{ meshes: [walls] }];
  xray.sync();
  expect(walls.material).toBe(paint);
  const solid = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  solid.userData.solid = true;
  state.marks = [{ meshes: [solid] }];
  xray.sync();
  expect(walls.material).not.toBe(paint);
  const copies = root.children.find((c) => c.name === 'xray')!.children as THREE.Mesh[];
  expect(copies.length).toBe(1);
  expect((copies[0]!.material as THREE.Material).clippingPlanes!.length).toBe(6);
  expect(paint.clippingPlanes).toBeNull();
  expect(xray.passes(walls, origin)).toBe(false);
  expect(xray.passes(walls, new THREE.Vector3(1.8, 0, 0))).toBe(true);
  const copy = copies[0]!.material as THREE.Material;
  let freed = 0;
  copy.addEventListener('dispose', () => freed++);
  xray.set(false);
  expect(copies.length).toBe(0);
  xray.set(true);
  expect(copies[0]!.material).toBe(copy);        // kept for the next press
  xray.set(false);
  paint.dispose();
  expect(freed).toBe(1);                         // gone with its source
});

test('a model change keeps it on with the new meshes; a view or floor change lets go', () => {
  const { xray, state, paint, walls, floor } = scene();
  xray.set(true);
  xray.restore();
  expect(walls.material).toBe(paint);
  const next = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), paint);
  next.userData = { role: 'walls' };
  floor.add(next);
  xray.sync(true);
  expect(xray.on).toBe(true);
  expect(next.material).not.toBe(paint);
  state.view = 'floor|upper';
  xray.sync(true);
  expect(xray.on).toBe(false);
  expect([walls.material, next.material]).toEqual([paint, paint]);
  state.threeD = false;
  xray.set(true);
  expect(xray.on).toBe(false);
});
