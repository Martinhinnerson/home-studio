// An upper floor whose level equals the walls' top below (what floor.add stacks, #491): no wall top
// of the floor below may lie flush with the upper floor's walking surface (it z-fought, pale strips).
import { describe, expect, test } from 'bun:test';
import { buildModel, triangles } from './model-helpers.ts';

const inside = (t: { p: number[][] }, x0: number, x1: number, y0: number, y1: number) => {
  const cx = t.p.reduce((a, v) => a + v[0], 0) / 3, cy = t.p.reduce((a, v) => a + v[1], 0) / 3;
  return cx > x0 && cx < x1 && cy > y0 && cy < y1;
};

describe('flush upper floor', () => {
  test('inner walls below stop under the floor above, not coplanar with its surface', async () => {
    const m = await buildModel('two-storey-flush.yaml');
    expect(m.house.floors[1].z).toBe(2.5);
    const walls = m.nodes.filter((n) => /^Wall/.test(n.name) && (n.loc?.[2] ?? 0) < 2.5);
    expect(walls.length).toBeGreaterThan(0);
    const surfaces = m.nodes.filter((n) => n.name.startsWith('Floor '));
    // the walking surface is a floor top face at z = 2.5
    const top = (t: { p: number[][] }) => t.p.every((v) => Math.abs(v[2] - 2.5) < 1e-3);
    expect(surfaces.flatMap(triangles).some(top)).toBe(true);
    // up-facing wall tops at 2.5 inside the room, away from the outer walls (x, y within 0.3 of the edge)
    const flush = walls.flatMap(triangles).filter((t) => top(t) && inside(t, 0.3, 4.7, 0.3, 3.7));
    expect(flush.length).toBe(0);
    // and the inner wall still reaches the slab's underside
    const maxZ = Math.max(...walls.flatMap(triangles).filter((t) => inside(t, 1.8, 2.2, 0.3, 3.7)).flatMap((t) => t.p.map((v) => v[2])));
    expect(maxZ).toBeGreaterThan(2.4);
    expect(maxZ).toBeLessThan(2.5 - 1e-3);
  });
});
