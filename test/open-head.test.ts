// A rectangular open passage honours its head (#541): wall above it; with none it runs to the ceiling.
import { expect, test } from 'bun:test';
import { buildModel, triangles } from './model-helpers.ts';

test('a rectangular open passage with a head has wall above it', async () => {
  const b = await buildModel('open-head.yaml');
  const tris = b.nodes.filter((n) => /^Wall/.test(n.name)).flatMap((n) => triangles(n)).filter(({ p }) => p.every((q) => Math.abs(q[0] - 4) < 0.2));
  // wall material covering (y, z) on the partition, looking at its faces
  const covered = (y: number, z: number) => tris.some(({ p: [a, c, d] }) => {
    const det = (c[1] - a[1]) * (d[2] - a[2]) - (d[1] - a[1]) * (c[2] - a[2]);
    if (Math.abs(det) < 1e-12) return false;
    const u = ((y - a[1]) * (d[2] - a[2]) - (d[1] - a[1]) * (z - a[2])) / det, v = ((c[1] - a[1]) * (z - a[2]) - (y - a[1]) * (c[2] - a[2])) / det;
    return u > 1e-6 && v > 1e-6 && u + v < 1 - 1e-6;
  });
  expect(covered(1.0, 2.4)).toBe(false);   // no head: open to the ceiling
  expect(covered(3.5, 2.4)).toBe(true);    // head 2.1: wall above it
  expect(covered(3.5, 1.0)).toBe(false);    // and open below
});
