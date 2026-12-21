// Painted face segments (#47) in 3D: a band between two stems colours only that part of the face;
// a `width`-alone band runs from the wall's start, over its extended end.
import { describe, expect, test } from 'bun:test';
import { buildModel, triangles } from './model-helpers.ts';

describe('paint segments in 3D', async () => {
  const b = await buildModel('paint-segments.yaml');
  const tris = b.nodes.filter((n) => /^Wall/.test(n.name)).flatMap((n) => triangles(n));
  const facing = (axis: 0 | 1, dir: 1 | -1, pred: (y: number) => boolean) => tris.filter(({ p }) => {
    if (!p.every((q) => pred(q[axis]))) return false;
    const [a, c, d] = p;
    const n = [(c[1] - a[1]) * (d[2] - a[2]) - (c[2] - a[2]) * (d[1] - a[1]), (c[2] - a[2]) * (d[0] - a[0]) - (c[0] - a[0]) * (d[2] - a[2])];
    return n[axis] * dir > 0;
  });

  test('the inside: blue only in the hall (x 4.5 .. 7), white in the kitchen and the bedroom', () => {
    const inside = facing(1, -1, (y) => Math.abs(y - 8.85) < 1e-3).filter((t) => t.p.some((q) => q[2] > 0.01));
    const blue = inside.filter((t) => t.material === '#3366cc'), white = inside.filter((t) => t.material === '#ffffff');
    expect(blue.length).toBeGreaterThan(0);
    for (const t of blue) for (const q of t.p) { expect(q[0]).toBeGreaterThanOrEqual(4.5 - 1e-6); expect(q[0]).toBeLessThanOrEqual(7 + 1e-6); }
    expect(white.some((t) => t.p.every((q) => q[0] >= 7 - 1e-6))).toBe(true);     // the kitchen part keeps its colour
    expect(white.some((t) => t.p.every((q) => q[0] <= 4.5 + 1e-6))).toBe(true);
  });

  test('the outside: from the wall\'s start over its extended end', () => {
    const out = facing(1, 1, (y) => y > 9.1 && y < 9.3);
    const blue = out.filter((t) => t.material === '#3366cc');
    expect(blue.length).toBeGreaterThan(0);
    const xs = blue.flatMap((t) => t.p.map((q) => q[0]));
    expect(Math.min(...xs)).toBeCloseTo(10, 3);
    expect(Math.max(...xs)).toBeGreaterThan(12.1);
  });
});
