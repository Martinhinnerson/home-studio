// The land and the open water past the plot, as far as is chosen, and the bank where they meet (#894).
import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { Nature } from '../src/app/nature.ts';

function sheet([x0, y0, x1, y1]: number[], z: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z] as number[], 3));
  return g;
}
/** A plot of 40 by 30 m, 0.4 m over a lake that fills its northern third out to the edges. */
function plot() {
  const root = new THREE.Group(), model = new THREE.Group();
  root.add(model);
  const ground = new THREE.Mesh(sheet([0, 0, 40, 20], 0), new THREE.MeshStandardMaterial({ name: 'Ground' }));
  ground.userData = { role: 'ground', plot: [0, 0, 40, 30] };
  const lake = new THREE.Mesh(sheet([0, 20, 40, 30], -0.4), new THREE.MeshStandardMaterial({ name: 'Water' }));
  lake.userData = { feature: 'water' };
  model.add(ground, lake);
  const nature = new Nature(root);
  nature.rebuild(model, root);
  const points = (name: string) => {
    const p = (nature.apron.children as THREE.Mesh[]).find((m) => (m.material as THREE.Material).name === name)!.geometry.getAttribute('position');
    return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)] as [number, number, number]);
  };
  return { nature, points };
}
const spread = (pts: number[][]) => [Math.min(...pts.map((p) => p[0]!)), Math.max(...pts.map((p) => p[0]!))];

test('without a choice 140 m of water and land; a choice lays them again at that distance, and back', () => {
  const { nature, points } = plot();
  const first = points('Surroundings ground');
  expect(spread(points('Surroundings water'))).toEqual([-140, 180]);
  for (const d of [50, 500]) {
    nature.setDistance(d);
    expect(spread(points('Surroundings water'))).toEqual([-d, 40 + d]);
    expect(spread(points('Surroundings ground'))).toEqual([-d, 40 + d]);
  }
  nature.setDistance(null);
  expect(points('Surroundings ground')).toEqual(first);
  const { laid } = nature.work;
  nature.setDistance(null);
  expect(nature.work.laid).toBe(laid);
});

test('where the land outside meets the water a bank goes down into it, all the way out', () => {
  const { points } = plot(), pts = points('Surroundings ground');
  // triangles that stand upright: the bank
  const bank: [number, number, number][][] = [];
  for (let i = 0; i < pts.length; i += 3) { const t = pts.slice(i, i + 3); if (Math.max(...t.map((p) => p[2])) - Math.min(...t.map((p) => p[2])) > 0.2 && new Set(t.map((p) => p[1])).size === 1) bank.push(t); }
  expect(bank.length).toBeGreaterThan(0);
  expect(spread(bank.flat())).toEqual([-140, 180]);
  for (const t of bank) {
    expect(Math.max(...t.map((p) => p[2]))).toBeCloseTo(-0.01, 5);
    expect(Math.min(...t.map((p) => p[2]))).toBeLessThan(-0.405);           // under the water's surface
    // seen from the water, which lies north of it
    const [a, b, c] = t as [[number, number, number], [number, number, number], [number, number, number]];
    expect(Math.sign((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]))).toBe(1);
  }
});
