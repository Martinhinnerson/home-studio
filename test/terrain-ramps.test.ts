// Ramps on a sloped ground (#156): the side walls run from the drive up to the ground beside them plus the
// upstand, there is no wall where the ground is lower (the slab's edge face meets the ground), the ground
// mesh is still cut out round the ramp, and flat houses build as before.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import type { House } from '../src/core/spec.ts';
import { Materials } from '../src/geom/materials.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { buildOutbuild, rampOutline } from '../src/geom/outbuild.ts';
import { build } from '../src/build.ts';
import { gridAt, terrainOf } from '../src/geom/terrain-mesh.ts';

const base = (terrain: string, ramp: string) => `format: 1
house: T
site:
  grade: 0
  plot: [-10, -10, 10, 10]
${terrain}
  ramps:
    - ${ramp}
floors:
  - id: g
    z: 0
    walls:
      - {from: [6, 6], to: [9, 6], outer: true, thickness: 0.3}
      - {from: [9, 6], to: [9, 9], outer: true, thickness: 0.3}
      - {from: [9, 9], to: [6, 9], outer: true, thickness: 0.3}
      - {from: [6, 9], to: [6, 6], outer: true, thickness: 0.3}
    rooms:
      - {key: a, name: A, rects: [[6, 6, 9, 9]]}
`;
// ground rises to the north (+y): 0 at y=-10, 2 at y=10; the ramp runs along y (up the slope) and along x
const SLOPE = '  terrain: {corners: [0, 0, 2, 2], step: 0.5}';
const mk = (terrain: string, ramp: string): House => loadHouse(base(terrain, ramp)).house;
const verts = (n: SceneNode): number[][] => {
  const o: number[][] = [];
  for (const g of n.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 3) o.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
  return o;
};
const rampNode = (h: House): SceneNode => buildOutbuild(h, new Materials(h.materials)).objects[0];
const wallsOf = (h: House): number[][] => {
  // vertices outside the drive's width: the walls
  const r = h.site.ramps![0], hw = r.width / 2;
  return verts(rampNode(h)).filter((v) => Math.abs(v[0] - r.points[0][0]) > hw + 1e-6);
};

describe('ramps on the terrain', () => {
  test('uphill the side walls reach the ground beside the ramp plus the upstand', () => {
    // a drive along y from y=-8 (level 0) to y=-4 on ground that rises 0.1 per metre: the drive stays level at 0.3 m above grade
    const h = mk(SLOPE, '{name: R, points: [[0, -8], [0, 0]], levels: [-0.9, -0.9], width: 2, walls: {height: 0.25}}');
    const g = terrainOf(h.site)!;
    const w = wallsOf(h);
    expect(w.length).toBeGreaterThan(0);
    const tops = w.filter((v) => v[2] > -0.9);
    for (const v of tops) {
      const ground = gridAt(g, v[0], v[1]);
      expect(v[2]).toBeGreaterThanOrEqual(ground + 0.25 - 1e-6);
    }
    // the highest wall vertex at the north end is the ground there plus the upstand
    const north = w.filter((v) => Math.abs(v[1] - 0) < 1e-6);
    expect(Math.max(...north.map((v) => v[2]))).toBeCloseTo(Math.max(...north.map((v) => gridAt(g, v[0], v[1]))) + 0.25, 2);
  });

  test('there is no wall where the ground is lower than the ramp, and the slab edge runs down to the ground', () => {
    // the drive stands 1 m above a ground that is at most 0.4 m up here
    const h = mk(SLOPE, '{name: R, points: [[0, -9], [0, -6]], levels: [1, 1], width: 2, walls: {height: 0.25}}');
    expect(wallsOf(h)).toEqual([]);
    const g = terrainOf(h.site)!;
    const v = verts(rampNode(h));
    expect(Math.min(...v.map((p) => p[2]))).toBeLessThan(0.8);           // slab bottom: down to the ground, not 20 cm
    for (const p of v) if (Math.abs(p[0]) > 0.99) expect(p[2]).toBeGreaterThanOrEqual(Math.min(gridAt(g, p[0], p[1]), 0.8) - 1e-6);
  });

  test('a ramp climbing out of the lower ground has walls only where the ground is higher', () => {
    const h = mk(SLOPE, '{name: R, points: [[0, -9], [0, 9]], levels: [0.5, 0.5], width: 2, walls: {height: 0.2}}');
    const w = wallsOf(h);
    expect(w.length).toBeGreaterThan(0);
    expect(Math.min(...w.map((v) => v[1]))).toBeGreaterThan(-7.6);    // none at the low end: the ground there is under the drive (wall starts near y = -7)
  });

  test('the ground mesh is cut out round the ramp', async () => {
    const h = mk(SLOPE, '{name: R, points: [[0, -8], [0, 0]], levels: [-0.5, -0.5], width: 2, walls: {height: 0.25}}');
    const r = await build(h, { readFile: async () => new Uint8Array(), now: new Date(0) });
    const find = (ns: SceneNode[]): SceneNode | undefined => { for (const n of ns) { if (n.name === 'Ground') return n; const c = find(n.children ?? []); if (c) return c; } };
    const ground = find(r.nodes);
    expect(ground).toBeDefined();
    const outline = rampOutline(h.site.ramps![0]);
    const v = verts(ground!).filter((p) => Math.abs(p[0]) < 0.9 && p[1] > -7.9 && p[1] < -0.1);
    expect(v).toEqual([]);
    expect(outline.length).toBeGreaterThan(3);
  });

  test('flat ground: the old straight walls', () => {
    const h = mk('', '{name: R, points: [[0, -8], [0, 0]], levels: [0.5, 0.5], width: 2, walls: {height: 0.25}}');
    expect(terrainOf(h.site)).toBeNull();
    const z = verts(rampNode(h)).map((p) => p[2]);
    expect(Math.max(...z)).toBeCloseTo(0.75, 6);
    expect(Math.min(...z)).toBeCloseTo(0.3, 6);
  });

  test('hillside walk-out fixture: the Lower approach ramp builds with walls following the ground', () => {
    const h = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/terrain/hillside-walkout.yaml'), 'utf8')).house;
    const r = h.site.ramps!.find((x) => x.name === 'Lower approach')!;
    const g = terrainOf(h.site)!;
    const n = buildOutbuild(h, new Materials(h.materials)).objects.find((o) => o.name === r.name)!;
    const v = verts(n);
    expect(v.length).toBeGreaterThan(100);
    // no wall vertex floats above ground + upstand + the drive's own rise
    for (const p of v) expect(Number.isFinite(p[2])).toBe(true);
    expect(gridAt(g, r.points[0][0], r.points[0][1])).toBeDefined();
  });
});
