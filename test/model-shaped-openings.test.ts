// Shaped openings (test/fixtures/model/shaped-openings.yaml): round, hexagonal, arched and polygon
// windows with frame and glass following the shape, an arched hole, a round window on a wall at an
// angle; the wall filled round each shape, split at the cut; and the errors.

import { describe, expect, test } from 'bun:test';
import { buildModel, loadModel, triangles } from './model-helpers.ts';
import { normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import type { V2, V3 } from '../src/geom/mesh.ts';

/** The triangles of these nodes lying in the plane y = at (the south wall's faces), as (x, z). */
function inPlaneY(nodes: SceneNode[], at: number) {
  return nodes.flatMap((n) => triangles(n)).filter(({ p }) => p.every((q) => Math.abs(q[1] - at) < 1e-4));
}
function covers(tris: { p: [V3, V3, V3] }[], x: number, z: number): boolean {
  return tris.some(({ p: [a, b, c] }) => {
    const d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(d) < 1e-12) return false;
    const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / d, v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / d;
    return u > 1e-6 && v > 1e-6 && u + v < 1 - 1e-6;
  });
}
function insidePoly(poly: V2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

describe('shaped openings: the example', async () => {
  const b = await buildModel('shaped-openings.yaml');
  const ops = b.house.floors[0].walls[0].ops;
  const walls = b.nodes.filter((n) => /^Wall/.test(n.name));

  test('the file is valid', () => expect(validate(loadModel('shaped-openings.yaml'))).toEqual([]));

  test('normalized: each shape with its box and outline', () => {
    expect(ops.map((o) => [o.shape, o.a, o.b, o.sill, o.head])).toEqual([
      ['round', 0.8, 1.7, 1.1, 2.0], ['hex', 2.4, 3.4, 0.5, 1.1], ['arch', 4.0, 5.2, 0.6, 2.3], ['polygon', 6.0, 7.2, 0.9, 2.2]]);
    for (const o of ops) {
      const xs = o.outline!.map((p) => p[0]), zs = o.outline!.map((p) => p[1]);
      expect([Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]).toEqual([o.a, o.b, o.sill!, o.head!]);
    }
    expect(ops[1].outline!.length).toBe(6);
    expect(ops[3].outline).toEqual([[6, 0.9], [7.2, 0.9], [7.2, 1.6], [6.6, 2.2], [6, 1.6]]);
    // an arch with a low rise: its curve starts 0.4 m under its head
    const hole = b.house.floors[0].walls[5].ops[0];
    expect(hole.outline!.filter((p) => p[0] === hole.a).map((p) => p[1]).sort()).toEqual([0, 1.9]);
  });

  test('the wall is filled round each shape, and open inside it', () => {
    const face = inPlaneY(walls, -0.15 - 0.04);                       // the façade's face
    expect(covers(face, 1.25, 1.55)).toBe(false);                     // the round window's middle
    expect(covers(face, 0.85, 1.15)).toBe(true);                      // its box's corner, outside the circle
    expect(covers(face, 2.45, 0.55)).toBe(true);                      // the hexagon's cut-off corner
    expect(covers(face, 2.9, 0.8)).toBe(false);
    expect(covers(face, 4.05, 2.25)).toBe(true);                      // above the arch's shoulder
    expect(covers(face, 4.6, 2.25)).toBe(false);
    expect(covers(face, 6.05, 2.1)).toBe(true);                       // beside the polygon's gable
    expect(covers(face, 6.6, 2.1)).toBe(false);
  });

  test('glass inside the outline, the frame along it; split at the cut', () => {
    const glass = b.nodes.filter((n) => n.name.startsWith('Window glass')).flatMap((n) => triangles(n).map((t) => ({ ...t, node: n.name })))
      .filter((t) => t.p.every((q) => Math.abs(q[1]) < 0.02));
    for (const o of ops) {
      const mine = glass.filter((t) => t.p.every((q) => q[0] >= o.a - 1e-6 && q[0] <= o.b + 1e-6));
      expect(mine.length).toBeGreaterThan(0);
      for (const t of mine) {
        const cx = (t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3, cz = (t.p[0][2] + t.p[1][2] + t.p[2][2]) / 3;
        expect(insidePoly(o.outline!, cx, cz)).toBe(true);
      }
      // only its two faces: every glass triangle faces along y
      for (const t of mine) expect(new Set(t.p.map((q) => q[1].toFixed(4))).size).toBe(1);
    }
    // the round window crosses the cut: glass below it and in the upper object above it
    const round = glass.filter((t) => t.p.every((q) => q[0] >= 0.8 && q[0] <= 1.7));
    // (the wall at an angle's own upper glass was named first, so this one is numbered)
    expect(new Set(round.map((t) => t.node.replace(/\.\d+$/, '')))).toEqual(new Set(['Window glass', 'Window glass upper']));
    expect(Math.max(...round.filter((t) => t.node === 'Window glass').flatMap((t) => t.p.map((q) => q[2])))).toBeCloseTo(1.25, 6);
    const frames = b.nodes.filter((n) => n.name.startsWith('Window frames'));
    expect(new Set(frames.map((n) => n.extras?.role))).toEqual(new Set(['window']));
  });

  test('the wall at an angle has its round window, turned with it', () => {
    const angled = b.nodes.filter((n) => n.rot === 135 && n.name.startsWith('Window glass'));
    expect(angled.length).toBe(1);
    expect(triangles(angled[0]).length).toBeGreaterThan(20);
  });

  test('the arched hole has no frame, and the skirting stops at it', () => {
    const w = b.house.floors[0].walls[5];
    expect(w.ops[0].kind).toBe('open');
    const trim = walls.flatMap((n) => triangles(n)).filter((t) => t.material === 'trim' && t.p.every((q) => Math.abs(q[0] - 4) < 0.1 && q[2] < 0.08));
    expect(trim.some((t) => t.p.every((q) => q[1] > 2.05 && q[1] < 3.15))).toBe(false);
  });
});

describe('shaped openings: errors', () => {
  const fails = (o: Record<string, unknown>, msg: RegExp) => {
    const r = loadModel('shaped-openings.yaml');
    r.floors[0].walls[0].openings = [o];
    expect(() => normalize(r)).toThrow(msg);
  };
  test('a door has no shape', () => fails({ type: 'door', shape: 'arch', offset: 1 }, /a door has no shape/));
  test('unknown shape', () => fails({ type: 'window', shape: 'star', offset: 1 }, /shape must be round, hex, arch or polygon/));
  test('a polygon needs points', () => fails({ type: 'window', shape: 'polygon', offset: 1 }, /needs points/));
  test('a polygon takes its size from its points', () => fails({ type: 'window', shape: 'polygon', offset: 1, width: 1, points: [[0, 1], [1, 1], [0.5, 2]] }, /leave width out/));
  test('a crossing outline', () => fails({ type: 'window', shape: 'polygon', offset: 1, points: [[0, 1], [1, 2], [1, 1], [0, 2]] }, /crosses itself/));
  test('rise only for an arch', () => fails({ type: 'window', shape: 'round', offset: 1, rise: 0.3 }, /rise is the height of an arch/));
  test('head above sill', () => fails({ type: 'window', shape: 'round', offset: 1, sill: 1.5, head: 1.0 }, /head .* must be above its sill/));
  test('a polygon that does not fit the wall', () => fails({ type: 'window', shape: 'polygon', offset: 7.5, points: [[0, 1], [1, 1], [0.5, 2]] }, /does not fit in the wall/));
});
