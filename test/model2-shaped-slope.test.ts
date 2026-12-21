// Shaped openings under a sloping ceiling: cut flat under it like a plain window's head, left out
// when too little is left, and an error when a hollow outline would have to be cut.
import { describe, expect, test } from 'bun:test';
import { buildModel, triangles, loadModel } from './model-helpers.ts';
import { build } from '../src/build.ts';
import { normalize } from '../src/core/index.ts';

const glassTop = (nodes: { name: string }[], b: any, x0: number, x1: number) => {
  const zs = b.nodes.filter((n: any) => /^Window glass/.test(n.name)).flatMap((n: any) => triangles(n))
    .flatMap((t: any) => t.p).filter((p: number[]) => p[0] > x0 && p[0] < x1).map((p: number[]) => p[2]);
  return zs.length ? Math.max(...zs) : null;
};

describe('shaped windows under the slope', async () => {
  const b = await buildModel('shaped-slope.yaml');
  const floorZ = 2.7;

  test('the round window is cut flat under the slope', () => {
    const top = glassTop(b.nodes, b, 0.9, 1.9)!;
    expect(top).toBeGreaterThan(floorZ + 0.9);
    expect(top).toBeLessThan(floorZ + 1.1);   // well under its own 1.4 m head: the slope at the wall's centre line less 5 cm
  });
  test('the hex window that fits is untouched', () => {
    expect(glassTop(b.nodes, b, 2.9, 3.9)).toBeCloseTo(floorZ + 0.7 - 0.06, 1);
  });
  test('the one too high is left out', () => {
    expect(glassTop(b.nodes, b, 4.9, 5.9)).toBeNull();
  });
});

describe('a hollow outline that sticks out', () => {
  test('is rejected with a clear error', async () => {
    const raw = loadModel('shaped-slope.yaml');
    raw.floors[1].walls[0].openings = [{ type: 'window', shape: 'polygon', offset: 1, points: [[0, 0.2], [1, 0.2], [1, 1.5], [0.5, 0.6], [0, 1.5]] }];
    await expect(build(normalize(raw), { readFile: async () => { throw new Error('x'); }, now: new Date(0) }))
      .rejects.toThrow(/sticks out above the sloping ceiling.*hollow/);
  });
  test('a convex polygon is cut', async () => {
    const raw = loadModel('shaped-slope.yaml');
    raw.floors[1].walls[0].openings = [{ type: 'window', shape: 'polygon', offset: 1, points: [[0, 0.2], [1, 0.2], [1, 1.5], [0, 1.5]] }];
    const r = await build(normalize(raw), { readFile: async () => { throw new Error('x'); }, now: new Date(0) });
    expect(r.nodes.length).toBeGreaterThan(0);
  });
});
