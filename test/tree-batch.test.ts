// The garden's plants in one mesh per material (src/app/tree-batch.ts, #745) while they are edited (#824): a plant
// that moved, or was sent again by an edit, is written into its place; the batch's materials stay the same objects
// from one build of the batch to the next (a new material has its shaders compiled again, which a drag paid for in
// every step). What is drawn is what a batch made from nothing draws, number for number.
import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { TreeBatch } from '../src/app/tree-batch.ts';

const leaf = new THREE.MeshStandardMaterial({ name: 'leaf' }), bark = new THREE.MeshStandardMaterial({ name: 'bark' }), needles = new THREE.MeshStandardMaterial({ name: 'needles' });
leaf.userData = { cover: 'leaf', key: 'leaf_green' };
needles.userData = { cover: 'leaf', key: 'conifer' };
bark.userData = { key: 'trunk' };

/** A plant as the viewport makes one from the build: a geometry with a group per material, under a garden thing. */
function plant(x: number, y: number, crown: THREE.Material = leaf, size = 1): THREE.Object3D {
  const g = new THREE.BufferGeometry(), n = 12 + 6 * size, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) { pos[i] = Math.sin(i * 1.7 + size) * size; nrm[i] = i % 3 === 2 ? 1 : 0; }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.addGroup(0, 6, 0);
  g.addGroup(6, n - 6, 1);
  const mesh = new THREE.Mesh(g, [bark, crown]), top = new THREE.Group();
  top.userData = { role: 'ground_item' };
  top.position.set(x, y, 0.3);
  top.add(mesh);
  return top;
}

function scene(plants: THREE.Object3D[]) {
  const root = new THREE.Group(), model = new THREE.Group();
  root.rotation.x = -Math.PI / 2;
  root.add(model);
  model.add(...plants);
  root.updateMatrixWorld(true);      // as in the viewport, which has drawn a frame
  return { root, model };
}

/** What a batch draws: per material name, its numbers. */
function drawn(b: TreeBatch): Record<string, number[][]> {
  const out: Record<string, number[][]> = {};
  for (const c of b.group.children as THREE.Mesh[]) {
    out[(c.material as THREE.Material).name] = ['position', 'normal', 'color'].map((k) => Array.from((c.geometry.getAttribute(k) as THREE.BufferAttribute).array));
  }
  return out;
}
/** The same plants in a batch made from nothing. */
function afresh(root: THREE.Object3D, model: THREE.Object3D): Record<string, number[][]> {
  const b = new TreeBatch(root);
  b.collect(model);
  b.sync(root, model, true);
  const out = drawn(b);
  b.dispose();
  return out;
}

test('a moved plant is written into its place: the same meshes, geometries and materials, and what a new batch draws', () => {
  const plants = Array.from({ length: 12 }, (_, i) => plant(i * 3, (i % 4) * 5, i % 3 ? leaf : needles, 1 + (i % 2)));
  const { root, model } = scene(plants);
  const batch = new TreeBatch(root);
  batch.collect(model);
  batch.sync(root, model, true);
  expect(batch.stats()).toEqual({ plants: 12, meshes: 3 });
  expect(batch.work).toMatchObject({ built: 1, patched: 0, materials: 3 });
  const meshes = [...batch.group.children] as THREE.Mesh[], mats = meshes.map((m) => m.material), geos = meshes.map((m) => m.geometry);
  const versions = () => meshes.map((m) => (m.geometry.getAttribute('position') as THREE.BufferAttribute).version);
  const before = drawn(batch), v0 = versions();

  // nothing changed: nothing done
  batch.collect(model);
  batch.sync(root, model, true);
  expect(batch.work).toMatchObject({ built: 1, patched: 0, materials: 3 });
  expect(versions()).toEqual(v0);

  // a drag step: the plant's own object moves
  plants[4]!.position.x += 1.5;
  batch.sync(root, model, true);
  expect(batch.work).toMatchObject({ built: 1, patched: 1, materials: 3 });
  expect(drawn(batch)).not.toEqual(before);
  expect(drawn(batch)).toEqual(afresh(root, model));

  // an edit: the build sends that plant again, another object with as many corners, somewhere else
  const again = plant(40, 2, leaf, 2);
  model.children[5] = again; again.parent = model;
  batch.collect(model);
  batch.sync(root, model, true);
  expect(batch.work).toMatchObject({ built: 1, patched: 2, materials: 3 });
  expect(drawn(batch)).toEqual(afresh(root, model));
  const now = [...batch.group.children] as THREE.Mesh[];
  expect(now.map((m) => m.material)).toEqual(mats);
  expect(now.every((m, i) => m === meshes[i] && m.material === mats[i] && m.geometry === geos[i])).toBe(true);
  expect(versions().some((v, i) => v > v0[i]!)).toBe(true);      // and it goes to the graphics card
  // the ball round each mesh holds every corner of it (what decides whether it is drawn), also after plants moved away
  plants[7]!.position.set(400, -300, 2);
  batch.sync(root, model, true);
  const p = new THREE.Vector3();
  for (const m of now) {
    const at = m.geometry.getAttribute('position') as THREE.BufferAttribute, ball = m.geometry.boundingSphere!;
    for (let i = 0; i < at.count; i++) expect(ball.distanceToPoint(p.fromBufferAttribute(at, i))).toBeLessThan(1e-3);
  }
});

test('a plant deleted, added, hidden or made another size: the batch is made again, with the materials it had', () => {
  let plants: THREE.Object3D[] = Array.from({ length: 8 }, (_, i) => plant(i * 3, i, i % 2 ? leaf : needles));
  const { root, model } = scene(plants);
  const batch = new TreeBatch(root);
  batch.collect(model);
  batch.sync(root, model, true);
  const mat = () => Object.fromEntries((batch.group.children as THREE.Mesh[]).map((m) => [(m.material as THREE.Material).name, m.material]));
  const mats = mat();
  let disposed = 0;
  for (const m of Object.values(mats)) (m as THREE.Material).addEventListener('dispose', () => { disposed++; });
  const check = (built: number) => {
    batch.collect(model);
    batch.sync(root, model, true);
    expect(batch.work.built).toBe(built);
    expect(drawn(batch)).toEqual(afresh(root, model));
    expect(mat()).toEqual(mats);
    for (const [k, m] of Object.entries(mat())) expect(m).toBe(mats[k]!);
  };
  const done = { ...batch.work };
  model.remove(plants[2]!);                         // deleted
  check(2);
  expect([batch.work.written - done.written, batch.work.copied - done.copied]).toEqual([0, 7]);      // the others are copied as they were drawn
  model.add(plant(50, 50, leaf));                   // added
  check(3);
  expect([batch.work.written - done.written, batch.work.copied - done.copied]).toEqual([1, 14]);
  // an edit that deletes one sends those after it again: other objects of the same numbers, in the same places
  const copies = model.children.map((c, i) => (i < 3 ? c : plant(c.position.x, c.position.y, ((c.children[0] as THREE.Mesh).material as THREE.Material[])[1]!)));
  model.remove(...model.children);
  model.add(...copies.slice(0, 2), ...copies.slice(3));
  root.updateMatrixWorld(true);
  const sent = { ...batch.work };
  check(4);
  expect([batch.work.written - sent.written, batch.work.copied - sent.copied]).toEqual([0, 7]);
  // one of them sent with other corners, as many of them, in the same place: that one is worked out (and written into its place)
  const other = plant(model.children[4]!.position.x, model.children[4]!.position.y, ((model.children[4]!.children[0] as THREE.Mesh).material as THREE.Material[])[1]!);
  ((other.children[0] as THREE.Mesh).geometry.getAttribute('position') as THREE.BufferAttribute).array[7]! += 0.25;
  model.children[4] = other; other.parent = model;
  root.updateMatrixWorld(true);
  check(4);
  expect([batch.work.written - sent.written, batch.work.copied - sent.copied]).toEqual([1, 7]);
  plants = model.children as THREE.Object3D[];
  plants[5]!.visible = false;                       // hidden
  check(5);
  expect(batch.stats().plants).toBe(6);
  plants[5]!.visible = true;
  check(6);
  const bigger = plant(9, 9, leaf, 3);              // another size: more corners than its place holds
  model.children[0] = bigger; bigger.parent = model;
  check(7);
  expect(batch.work.materials).toBe(3);
  expect(disposed).toBe(0);

  // the last conifer goes: its material goes with it, the others stay
  for (const p of [...model.children]) if (((p.children[0] as THREE.Mesh).material as THREE.Material[])[1] === needles) model.remove(p);
  batch.collect(model);
  batch.sync(root, model, true);
  expect(disposed).toBe(1);
  expect(Object.keys(mat()).sort()).toEqual(['bark', 'leaf']);
  expect(mat().leaf).toBe(mats.leaf!);
  expect(drawn(batch)).toEqual(afresh(root, model));

  // the whole model moved (the batch is drawn in its root's place): every plant is worked out again
  root.position.set(3, 0, -2);
  root.updateMatrixWorld(true);
  batch.sync(root, model, true);
  expect(drawn(batch)).toEqual(afresh(root, model));

  // the plants' own material was changed (three.js counts its versions): the batch takes a new copy
  leaf.needsUpdate = true;
  plants[1]!.position.y += 1;
  batch.sync(root, model, true);
  expect(mat().leaf).not.toBe(mats.leaf!);
  expect(drawn(batch)).toEqual(afresh(root, model));
  batch.dispose();
});
