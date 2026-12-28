// The surroundings round the plot are laid again only when they would be other (#824). A lawn in the middle of the
// plot that is cut round a deck, on every step of a drag, changes nothing at the plot's edge: the apron that lies
// there stays, with its materials (new ones would have their shaders compiled again on every step).
import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { Nature } from '../src/app/nature.ts';

/** A flat sheet of triangles facing up, from rectangles [x0, y0, x1, y1] at height z. */
function sheet(rects: number[][], z: number): THREE.BufferGeometry {
  const p: number[] = [];
  for (const [x0, y0, x1, y1] of rects) p.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return g;
}

test('a lawn changed in the middle of the plot leaves the surroundings standing; one changed at the edge lays them again', () => {
  const root = new THREE.Group(), model = new THREE.Group();
  root.add(model);
  const nature = new Nature(root);
  const ground = new THREE.Mesh(sheet([[0, 0, 40, 30]], 0), new THREE.MeshStandardMaterial({ name: 'Ground' }));
  ground.userData = { role: 'ground', plot: [0, 0, 40, 30] };
  const grass = new THREE.MeshStandardMaterial({ name: 'Grass', color: 0x4f8a3c });
  const lawn = new THREE.Mesh(sheet([[10, 8, 30, 22]], 0.02), grass), edge = new THREE.Mesh(sheet([[0, 0, 6, 30]], 0.02), grass);
  lawn.userData = { feature: 'lawn' };
  edge.userData = { feature: 'lawn' };
  model.add(ground, lawn, edge);
  nature.rebuild(model, root);
  expect(nature.work).toEqual({ laid: 1, stood: 0 });
  const meshes = [...nature.apron.children] as THREE.Mesh[];
  expect(meshes.length).toBeGreaterThan(0);
  const drawn = () => (nature.apron.children as THREE.Mesh[]).map((m) => [...(m.geometry.getAttribute('position').array as Float32Array), ...((m.geometry.getAttribute('color')?.array ?? []) as Float32Array)]);
  const first = drawn();
  let let_go = 0;
  for (const m of meshes) (m.material as THREE.Material).addEventListener('dispose', () => { let_go++; });

  // nothing changed: not even looked at
  nature.rebuild(model, root);
  expect(nature.work).toEqual({ laid: 1, stood: 0 });

  // the lawn in the middle, cut round a deck (another geometry, as a build sends it)
  lawn.geometry = sheet([[10, 8, 30, 12], [10, 12, 16, 22], [22, 12, 30, 22]], 0.02);
  nature.rebuild(model, root);
  expect(nature.work).toEqual({ laid: 1, stood: 1 });
  expect([...nature.apron.children]).toEqual(meshes);
  expect(let_go).toBe(0);
  // ... and it is what a start from nothing lays
  const fresh = new Nature(new THREE.Group());
  fresh.rebuild(model, root);
  expect((fresh.apron.children as THREE.Mesh[]).map((m) => [...(m.geometry.getAttribute('position').array as Float32Array), ...((m.geometry.getAttribute('color')?.array ?? []) as Float32Array)])).toEqual(first);

  // the lawn at the plot's edge drawn back from it: the colours out there are other, so it is laid again
  edge.geometry = sheet([[0, 0, 6, 14]], 0.02);
  nature.rebuild(model, root);
  expect(nature.work).toEqual({ laid: 2, stood: 1 });
  expect(drawn()).not.toEqual(first);
  expect(let_go).toBe(meshes.length);
  const again = new Nature(new THREE.Group());
  again.rebuild(model, root);
  expect((again.apron.children as THREE.Mesh[]).map((m) => [...(m.geometry.getAttribute('position').array as Float32Array), ...((m.geometry.getAttribute('color')?.array ?? []) as Float32Array)])).toEqual(drawn());
});
