// A room's own ceiling on foot (#892): the plain ceiling's height and daylight, in its own colour and pattern.
import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { hangCeilings, lightCeilings, ownCeilings } from '../src/viewer/own-ceilings.ts';

function lid(material: THREE.Material, extras: object, z = 2.49): THREE.Group {
  const g = new THREE.Group(), m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(Math.PI / 2), material);
  Object.assign(g.userData, { role: 'ceiling', finish: 1 }, extras);
  m.position.y = z; m.castShadow = true;
  g.add(m); g.rotation.y = 0.4;
  return g;
}
const top = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).max.y;

test('flat ones hang just under the plain ceiling, whatever the floor stands at; sloping ones stay', () => {
  const root = new THREE.Group(), frame = new THREE.Group(), flat = lid(new THREE.MeshStandardMaterial(), {}), slope = lid(new THREE.MeshStandardMaterial(), { upper: 1 }), plain = new THREE.Group();
  plain.userData.role = 'ceiling';
  root.position.y = 2.7; frame.rotation.y = 1; root.add(frame); frame.add(flat, slope, plain); root.updateMatrixWorld(true);
  const list = ownCeilings({ up: { node: root }, other: { node: new THREE.Group() } });
  expect(list.map((c) => c.node)).toEqual([flat, slope]);
  hangCeilings(list, 'other', 9); expect(top(flat)).toBeCloseTo(5.19, 6);
  hangCeilings(list, 'up', 5.35);
  expect(top(flat)).toBeCloseTo(5.34, 6); expect(top(slope)).toBeCloseTo(5.19, 6);
  expect(flat.children[0]!.castShadow).toBe(false);
});

test('daylight in the own colour and pattern, none after dark, in either kind of material', () => {
  const map = new THREE.Texture();
  for (const M of [THREE.MeshStandardMaterial, THREE.MeshLambertMaterial]) {
    const wood = new M({ color: '#ffffff', map }), paint = new M({ color: '#7f3010' }), root = new THREE.Group();
    root.add(lid(wood, {}), lid(paint, { upper: 1 }));
    const list = ownCeilings({ a: { node: root } }), v = wood.version;
    lightCeilings(list, 0.35);
    expect(wood.emissiveMap).toBe(map); expect(wood.version).toBeGreaterThan(v);
    expect(paint.emissiveMap).toBeNull(); expect(paint.emissive.getHexString()).toBe('7f3010');
    expect([wood.emissiveIntensity, paint.emissiveIntensity]).toEqual([0.35, 0.35]);      // sloping as flat
    lightCeilings(list, 0);
    expect([wood.emissiveIntensity, paint.emissiveIntensity]).toEqual([0, 0]);
  }
});
