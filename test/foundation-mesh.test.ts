// #639: the foundation in 3D is what the figures count: volumes, piers, levels; closed solids; nothing without `foundation:`.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { analyseFoundation, buildingAlone } from '../src/geom/foundation.ts';
import { foundationMesh, openCrawls, PIER_SIZE } from '../src/geom/foundation-mesh.ts';
import { Materials } from '../src/geom/materials.ts';
import type { Mesh } from '../src/geom/mesh.ts';

const walls = (x: number, y: number) => [[0, 0, 8, 0], [8, 0, 8, 6], [8, 6, 0, 6], [0, 6, 0, 0]]
  .map(([a, b, c, d]) => `      - {from: [${x + a}, ${y + b}], to: [${x + c}, ${y + d}], outer: true}`).join('\n');
/** An 8 × 6 house with its floor at 0.3 on ground falling 1.5 m over 30 m to the east, and a garage beside it. */
const text = (foundation = '', buildings = '') => `house: T
site:
  grade: 0
  plot: [-10, -10, 40, 30]
  terrain:
    points:
      - {at: [-10, -10], h: 0.5}
      - {at: [40, -10], h: -2}
      - {at: [40, 30], h: -2}
      - {at: [-10, 30], h: 0.5}
${foundation ? `foundation: ${foundation}\n` : ''}floors:
  - id: ground
    z: 0.3
    walls:
${walls(0, 0)}
    rooms:
      - {key: r, name: Room, rects: [[0.3, 0.3, 7.7, 5.7]]}
  - id: garage
    building: Garage
    z: 0.3
    walls:
${walls(20, 0)}
${buildings}`;
const load = (t: string) => loadHouse(t, {}).house;

/** Signed volume of the triangles; every edge must be met as often one way as the other (closed, wound one way). */
function volume(mesh: Mesh): number {
  let v = 0;
  const edges = new Map<string, number>();
  for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => [g.pos[i + k], g.pos[i + k + 1], g.pos[i + k + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const [s, t] = [p, q].map((x) => x.map((n) => n.toFixed(5)).join(' '));
      const k = s < t ? `${s}|${t}` : `${t}|${s}`;
      edges.set(k, (edges.get(k) ?? 0) + (s < t ? 1 : -1));
    }
  }
  expect([...edges.values()].filter((n) => n !== 0)).toEqual([]);
  return v;
}
const drawn = (t: string) => { const h = load(t); return { h, r: analyseFoundation(h)!, mesh: foundationMesh(h, new Materials().get('concrete'))! }; };
/** What the figures count, less the floor's finish (4 cm) that the free-standing wall stops under. */
const expected = (r: ReturnType<typeof drawn>['r']) => r.quantities.concrete - (r.quantities.wall.volume ? 0.04 * r.quantities.wall.length * r.quantities.wall.thickness : 0);
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(Math.max(0.02, 0.01 * b));

describe('the drawn concrete is the figures\'', () => {
  test('slab', () => { const { r, mesh } = drawn(text('{type: slab}')); close(volume(mesh), expected(r)); });
  test('slab at its own level, below the floor: drawn there, the floor not moved', () => {
    const { r, mesh } = drawn(text('{type: slab, level: 0}'));
    close(volume(mesh), expected(r));
    expect(mesh.bounds()!.max[2]).toBeCloseTo(-0.34, 6);
  });
  test('stepped: a slab per level and the riser between', () => {
    const { r, mesh } = drawn(text('{type: stepped, steps: [{at: 4, level: -0.4}]}'));
    expect(r.quantities.riser).toEqual({ length: 6.3, maxHeight: 0.4, thickness: 0.3, volume: 0.756 });
    close(volume(mesh), expected(r));
  });
  test('stepped along y, up, with two steps', () => {
    const { r, mesh } = drawn(text('{type: stepped, axis: y, steps: [{at: 2, level: 0.3}, {at: 4, level: 0.6}]}'));
    close(volume(mesh), expected(r));
  });
  test('walk-out: retaining wall up to the ground on the uphill side', () => {
    const { r, mesh } = drawn(text('{type: walkout, level: -0.52}'));
    expect(r.quantities.retaining!.volume).toBeGreaterThan(0.1);
    close(volume(mesh), expected(r));
  });
  for (const type of ['piers', 'raised']) test(`${type}: the figures' piers, and only their wall`, () => {
    const { h, r, mesh } = drawn(text(`{type: ${type}, level: 0.6, spacing: 2}`));
    const perimeter = type === 'raised' ? expected(r) : 0;
    if (type === 'piers') expect(r.quantities.concrete).toBe(0);
    // the posts are the boxes of the pier's section
    const tops: number[] = [], pos = [...mesh.groups.values()].flatMap((g) => g.pos);
    let posts = 0, postVolume = 0;
    for (let i = 0; i < pos.length; i += 12 * 9) {            // 12 triangles a box
      const xs: number[] = [], ys: number[] = [], zs: number[] = [];
      for (let k = i; k < i + 12 * 9; k += 3) { xs.push(pos[k]); ys.push(pos[k + 1]); zs.push(pos[k + 2]); }
      const d = [xs, ys, zs].map((a) => Math.max(...a) - Math.min(...a));
      if (Math.abs(d[0] - PIER_SIZE) < 1e-6 && Math.abs(d[1] - PIER_SIZE) < 1e-6) { posts++; postVolume += d[0] * d[1] * d[2]; tops.push(Math.max(...zs)); }
    }
    expect(posts).toBe(r.piers!.count);
    close(volume(mesh), perimeter + postVolume);
    for (const top of tops) expect([0.26, 0.3]).toContain(Math.round(top * 100) / 100);   // under the floor, or the wall's foot
    expect([...openCrawls(h)]).toEqual(type === 'piers' ? [''] : []);
  });
  test('a detached building at an angle: its own, at its place and angle', async () => {
    const t = text('', 'buildings:\n  - {name: Garage, at: [20, 8], rot: 30, foundation: {type: piers, spacing: 2}}\n')
      .replace(walls(20, 0), walls(0, 0));
    const h = load(t), alone = buildingAlone(h, 'Garage');
    const r = analyseFoundation(alone.house, undefined, alone.ground)!;
    const mesh = foundationMesh(alone.house, new Materials().get('concrete'), alone.ground)!;
    expect(mesh.triangles()).toBe(12 * r.piers!.count);
    volume(mesh);
    expect([...openCrawls(h)]).toEqual(['Garage']);
  });
});

test('the house\'s foundation sits on the lowest floor, not on the floor at grade', async () => {
  const t = text('{type: slab}').replace('floors:\n  - id: ground\n    z: 0.3', `floors:\n  - id: cellar\n    z: -2.4\n    walls:\n${walls(0, 0)}\n  - id: ground\n    z: 0.3`);
  const { nodes } = await build(load(t), { readFile: async () => new Uint8Array() });
  expect(nodes[0]!.children!.find((o) => o.name === 'Foundation')?.loc).toEqual([0, 0, -2.4]);
});

test('a house without foundation: blocks has no Foundation node, no uncut ground and its plinth', async () => {
  const h = load(text());
  expect(foundationMesh(h, new Materials().get('concrete'))).toBeNull();
  expect(openCrawls(h).size).toBe(0);
  const { nodes } = await build(h, { readFile: async () => new Uint8Array() });
  expect(JSON.stringify(nodes.map((n) => n.children!.map((c) => c.name)))).not.toContain('Foundation');
});
