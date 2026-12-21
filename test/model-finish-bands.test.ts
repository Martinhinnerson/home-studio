// Wall finish bands (test/fixtures/model/finish-bands.yaml): a face's finish as a list, its own
// material and bands over it, cut into the wall's own faces (never parts of their own), across the
// 1.25 m cut, on the façade, on a wall at an angle; and the errors.

import { describe, expect, test } from 'bun:test';
import { buildModel, loadModel, triangles } from './model-helpers.ts';
import { normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import type { V3 } from '../src/geom/mesh.ts';

const area = (p: [V3, V3, V3]) => {
  const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
};

/** The triangles of these nodes in the plane axis = at, facing dir. */
function face(nodes: SceneNode[], axis: 0 | 1, at: number, dir: 1 | -1) {
  return nodes.flatMap((n) => triangles(n).map((t) => ({ ...t, node: n.name }))).filter(({ p }) => {
    if (!p.every((q) => Math.abs(q[axis] - at) < 1e-3)) return false;
    const a = p[0], b = p[1], c = p[2];
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])];
    return n[axis] * dir > 0;
  });
}

describe('finish bands: the example', async () => {
  const b = await buildModel('finish-bands.yaml');
  const walls = b.nodes.filter((n) => /^Wall/.test(n.name));

  test('the file is valid', () => expect(validate(loadModel('finish-bands.yaml'))).toEqual([]));

  test('normalized: the face material in finish, the bands with their place on the wall', () => {
    const w = b.house.floors[0].walls;
    expect(w[0].finish).toEqual({ n: '#8fae9c' });
    expect(w[0].bands).toEqual({ n: [{ material: 'wall_tiles', z0: 0.91, z1: 1.5, a: 1, b: 3 }], s: [{ material: 'boards', z0: 1.6, z1: 2.7 }] });
    // offset and width along the wall from its `from` end
    expect(w[5].bands).toEqual({ w: [{ material: 'wall_tiles', z0: 0, z1: 1.2 }, { material: '#7a4a3a', a: 2, b: 2.6 }] });
    // a wall at an angle: along its own axis from `from`
    expect(w[2].bands as unknown).toEqual({ left: [{ material: 'wall_tiles', z0: 0, z1: 2.1, a: 0.4, b: 1.4 }] });
    expect(w[5].finish).toEqual({ e: 'floor_tiles', w: '#c9a27e' });
    expect(w[1].bands).toBeUndefined();
  });

  test('tiles from 0.91 to 1.5 m between 1 and 3 m along the wall, over paint, cut at 1.25 m', () => {
    const tris = face(walls, 1, 0.15, 1);                              // the bathroom side of the south wall
    const tiles = tris.filter((t) => t.material === 'wall_tiles'), paint = tris.filter((t) => t.material === '#8fae9c');
    expect(tiles.length).toBeGreaterThan(0);
    expect(paint.length).toBeGreaterThan(0);
    expect(tris.every((t) => t.material === 'wall_tiles' || t.material === '#8fae9c')).toBe(true);
    for (const t of tiles) for (const q of t.p) {
      expect(q[0]).toBeGreaterThanOrEqual(1 - 1e-6);
      expect(q[0]).toBeLessThanOrEqual(3 + 1e-6);
      expect(q[2]).toBeGreaterThanOrEqual(0.91 - 1e-6);
      expect(q[2]).toBeLessThanOrEqual(1.5 + 1e-6);
    }
    // its area: 2 m by 0.59 m (and the hair where the part above the cut reaches into the one below)
    const sum = tiles.reduce((s, t) => s + area(t.p), 0);
    expect(sum).toBeGreaterThan(2 * 0.59 - 1e-6);
    expect(sum).toBeLessThan(2 * 0.59 + 0.01);
    // below the cut in the wall's lower object, above it in the wall's own upper part
    const below = tiles.filter((t) => !t.node.startsWith('Wall upper')), above = tiles.filter((t) => t.node.startsWith('Wall upper'));
    expect(Math.max(...below.flatMap((t) => t.p.map((q) => q[2])))).toBeCloseTo(1.25, 6);
    expect(Math.min(...above.flatMap((t) => t.p.map((q) => q[2])))).toBeLessThan(1.25);
    expect(Math.max(...above.flatMap((t) => t.p.map((q) => q[2])))).toBeCloseTo(1.5, 6);
    expect(new Set(above.map((t) => t.node))).toEqual(new Set(['Wall upper outside']));
  });

  test('a band on the façade, above the cut only', () => {
    const tris = face(walls, 1, -0.15 - 0.04, -1);
    const boards = tris.filter((t) => t.material === 'boards');
    expect(boards.length).toBeGreaterThan(0);
    expect(Math.min(...boards.flatMap((t) => t.p.map((q) => q[2])))).toBeCloseTo(1.6, 6);
    expect(Math.max(...boards.flatMap((t) => t.p.map((q) => q[2])))).toBeCloseTo(2.5, 6);   // up to the wall's top
    expect(tris.filter((t) => t.material === 'render').length).toBeGreaterThan(0);
  });

  test('a later band lies over an earlier one', () => {
    const tris = face(walls, 0, 3 - 0.06, -1);                         // the partition's west face
    const strip = tris.filter((t) => t.material === '#7a4a3a'), tiles = tris.filter((t) => t.material === 'wall_tiles');
    const ys = strip.flatMap((t) => t.p.map((q) => q[1]));
    expect(Math.min(...ys)).toBeCloseTo(2, 6);
    expect(Math.max(...ys)).toBeCloseTo(2.6, 6);
    expect(Math.min(...strip.flatMap((t) => t.p.map((q) => q[2])))).toBeCloseTo(0, 6);   // over the tiles, down to the floor
    for (const t of tiles) {
      const cy = (t.p[0][1] + t.p[1][1] + t.p[2][1]) / 3;
      expect(cy < 2 || cy > 2.6).toBe(true);
      expect(Math.max(...t.p.map((q) => q[2]))).toBeLessThanOrEqual(1.2 + 1e-6);
    }
  });

  test('a wall at an angle takes its left face', () => {
    const angled = b.nodes.filter((n) => n.rot === 135 && n.mesh);
    const mats = new Set(angled.flatMap((n) => triangles(n).map((t) => t.material)));
    expect(mats.has('wall_tiles')).toBe(true);
    expect(mats.has('#b39a7c')).toBe(true);
  });

  test('finish stays the wall\'s own: no object of its own', () => {
    expect(b.nodes.filter((n) => /tile|band|finish/i.test(n.name))).toEqual([]);
  });
});

describe('finish bands: errors', () => {
  const fails = (band: unknown, msg: RegExp) => {
    const r = loadModel('finish-bands.yaml');
    r.floors[0].walls[0].finish.n = ['#ffffff', band];
    expect(() => normalize(r)).toThrow(msg);
  };
  test('a band needs a material', () => fails({ z: [0, 1] }, /walls\[0\]|wall 1.*finish n\[1\]: a band needs a material/));
  test('unknown keys', () => fails({ material: 'wall_tiles', height: 1 }, /'height' is not a band's key/));
  test('z from below to', () => fails({ material: 'wall_tiles', z: [1.5, 0.9] }, /z is \[from, to\]/));
  test('the schema checks bands', () => {
    const r = loadModel('finish-bands.yaml');
    r.floors[0].walls[0].finish.n = [{ material: 'wall_tiles', colour: 1 }];
    expect(validate(r).map((p) => p.path)).toContain('floors[0].walls[0].finish.n');
  });
});

describe('finish bands: a wall drawn backwards', () => {
  test('offset runs from its `from` end', () => {
    const r = loadModel('finish-bands.yaml');
    r.floors[0].walls[5] = { from: [3, 4.5], to: [3, 0], finish: { w: [{ material: 'wall_tiles', offset: 0.5, width: 1 }] } };
    expect(normalize(r).floors[0].walls[5].bands).toEqual({ w: [{ material: 'wall_tiles', a: 3, b: 4 }] });
  });
});
