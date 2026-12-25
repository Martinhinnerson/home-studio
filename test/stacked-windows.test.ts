// Two windows above each other in one wall are both built (#635), and the edit commands accept one above the other.
import { expect, test } from 'bun:test';
import { buildModel, triangles } from './model-helpers.ts';

const stack = (raw: any) => {
  const w = raw.floors[0].walls.find((x: any) => Array.isArray(x.openings));
  w.openings = [{ type: 'window', offset: 3, width: 1.2, sill: 0.9, head: 1.9 }, { type: 'window', offset: 3.2, width: 0.8, sill: 2.05, head: 2.45 }];
};

test('a wall with a window and a transom window above it has a hole at both', async () => {
  const b = await buildModel('open-head.yaml', stack);
  // the partition at x = 4, a window at y 3..4.2 (z 0.9..1.9) and one at y 3.2..4.0 (z 2.05..2.45)
  const tris = b.nodes.filter((n) => /^Wall/.test(n.name)).flatMap((n) => triangles(n)).filter(({ p }) => p.every((q) => Math.abs(q[0] - 4) < 0.2));
  const covered = (y: number, z: number) => tris.some(({ p: [a, c, d] }) => {
    const det = (c[1] - a[1]) * (d[2] - a[2]) - (d[1] - a[1]) * (c[2] - a[2]);
    if (Math.abs(det) < 1e-12) return false;
    const u = ((y - a[1]) * (d[2] - a[2]) - (d[1] - a[1]) * (z - a[2])) / det, v = ((c[1] - a[1]) * (z - a[2]) - (y - a[1]) * (c[2] - a[2])) / det;
    return u > 1e-6 && v > 1e-6 && u + v < 1 - 1e-6;
  });
  expect(covered(3.6, 1.4)).toBe(false);   // the lower window
  expect(covered(3.6, 2.25)).toBe(false);  // the upper window
  expect(covered(3.6, 1.97)).toBe(true);   // wall between them
  expect(covered(3.6, 0.4)).toBe(true);    // under the lower one
  expect(covered(3.6, 2.5)).toBe(true);    // over the upper one
  expect(covered(3.13, 2.27)).toBe(true);   // beside the upper one
  expect(b.nodes.filter((n) => /^Window glass/.test(n.name)).length).toBeGreaterThan(0);
  const glass = b.nodes.filter((n) => /^Window glass/.test(n.name)).flatMap((n) => triangles(n)).flatMap(({ p }) => p.map((q) => q[2]));
  expect(glass.some((z) => Math.abs(z - 1.9) < 0.1 || z < 1.9)).toBe(true);
  expect(glass.some((z) => z > 2.0)).toBe(true);
});

test('opening.add places a high window above an existing one', async () => {
  const { HouseDocument } = await import('../src/core/index.ts');
  const { addOpening, parseWallRef } = await import('../src/core/edit-ops.ts');
  const { readFileSync } = await import('node:fs');
  const { MODEL } = await import('./model-helpers.ts');
  const doc = HouseDocument.parse(readFileSync(`${MODEL}/open-head.yaml`, 'utf8'));
  const raw = doc.raw();
  const wi = 0;
  addOpening(doc, parseWallRef(raw, `ground.walls[${wi}]`), 'window', { centre: 5 }, { width: 1.2, sill: 0.9, head: 1.9 });
  const r = addOpening(doc, parseWallRef(raw, `ground.walls[${wi}]`), 'window', { centre: 5 }, { width: 0.8, sill: 2.05, head: 2.45 });
  expect(doc.raw().floors[0].walls[wi].openings[r.j].sill).toBe(2.05);
  expect(() => addOpening(doc, parseWallRef(raw, `ground.walls[${wi}]`), 'window', { centre: 5 }, { width: 0.8, sill: 1.5, head: 2.2 })).toThrow();
});
