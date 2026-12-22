// Pools (#161): straight walls, a flat floor at depth, the water below the rim and coping round it. With
// site.terrain the ground round a pool is held flat at the rim (a derived pad) and the pool is cut out of the
// ground mesh; on the flat plate it is cut out like a pond. No pools: nothing changes.

import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stageCommands } from '../src/app/commands.ts';
import { build } from '../src/build.ts';
import { Materials } from '../src/geom/materials.ts';
import type { House } from '../src/core/spec.ts';
import { buildFeature, groundCuts } from '../src/geom/site-features.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';
import { inside, type P } from '../src/geom/site-shape.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const read = { readFile: async () => new Uint8Array() };
const POOL = '    - {id: pool, type: pool, name: Pool, points: [[2, 2], [8, 2], [8, 5], [2, 5]], depth: 1.5, steps: {side: w, width: 1.2}}\n';
const house = (terrain: boolean, pool = true, extra = ''): string => `house: Pool
site:
  grade: -0.3
  plot: [-8, -8, 16, 12]
${terrain ? '  terrain:\n    corners: [-1.2, -1.2, 1.2, 1.2]\n' : ''}  features:
${pool ? POOL : ''}${extra}    - {type: lawn, name: Lawn, points: [[-6, -6], [14, -6], [14, 10], [-6, 10]]}
floors:
  - id: main
    z: 0
    walls:
      - {from: [-5, -5], to: [-2, -5], outer: true, thickness: 0.3}
      - {from: [-2, -5], to: [-2, -2], outer: true, thickness: 0.3}
      - {from: [-2, -2], to: [-5, -2], outer: true, thickness: 0.3}
      - {from: [-5, -2], to: [-5, -5], outer: true, thickness: 0.3}
    rooms:
      - {key: living, name: Living, rects: [[-5, -5, -2, -2]]}
`;
const load = (t: boolean, pool = true, extra = ''): House => loadHouse(house(t, pool, extra)).house;
const verts = (n: SceneNode): number[][] => {
  const l = n.loc ?? [0, 0, 0], out: number[][] = [];
  for (const g of n.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i] + l[0], g.pos[i + 1] + l[1], g.pos[i + 2] + l[2]]);
  return out;
};
const find = (nodes: SceneNode[], name: string): SceneNode | undefined => {
  for (const n of nodes) { if (n.name === name) return n; const c = n.children && find(n.children, name); if (c) return c; }
};
const ground = async (h: House): Promise<SceneNode> => find((await build(h, { ...read, now: new Date(0), lenient: true } as any)).nodes, 'Ground')!;

describe('a pool', () => {
  const h = load(false), f = h.site.features!.find((x) => x.uid === 'pool')!;
  const node = buildFeature(h, f, new Materials(h.materials))[0], vs = verts(node);

  test('defaults and keys', () => {
    expect(f.depth).toBe(1.5);
    expect(f.rim).toBe('stone');
    expect(load(false, true).site.features![0].material).toBe('pool_tile');
    expect(() => loadHouse(house(false, false, '    - {type: lawn, points: [[0,0],[1,0],[1,1]], depth: 1}\n'))).toThrow(/only for water, pool/);
  });

  test('a flat floor at depth, the water 10 cm below the rim, coping above', () => {
    const base = h.site.grade;
    const zs = new Set(vs.map((v) => Math.round(v[2] * 1000) / 1000));
    expect(zs.has(Math.round((base - 1.5) * 1000) / 1000)).toBe(true);
    expect(zs.has(Math.round((base - 0.1) * 1000) / 1000)).toBe(true);
    expect(Math.min(...vs.map((v) => v[2]))).toBeCloseTo(base - 1.5, 5);
    expect(Math.max(...vs.map((v) => v[2]))).toBeCloseTo(base + 0.03, 5);
  });

  test('straight walls: the shell stays inside the outline, the coping reaches 35 cm out', () => {
    const xs = vs.map((v) => v[0]);
    expect(Math.min(...xs)).toBeCloseTo(2 - 0.35, 2);
    expect(Math.max(...xs)).toBeCloseTo(8 + 0.35, 2);
    const low = vs.filter((v) => v[2] < h.site.grade - 0.2);
    for (const v of low) expect(v[0] >= 2 - 0.011 && v[0] <= 8 + 0.011 && v[1] >= 2 - 0.011 && v[1] <= 5 + 0.011).toBe(true);
  });

  test('steps go down inside from their side', () => {
    const noSteps = load(false, true, '').site.features![0];
    const flat = { ...noSteps, steps: null };
    const n2 = buildFeature(h, flat as any, new Materials(h.materials))[0];
    expect(verts(node).length).toBeGreaterThan(verts(n2).length);
    const high = vs.filter((v) => v[0] < 2.5 && v[2] < h.site.grade - 0.2 && v[2] > h.site.grade - 1.4);
    expect(high.length).toBeGreaterThan(0);
  });

  test('rim: false drops the coping', () => {
    const g = load(false, false, '    - {id: pool, type: pool, points: [[2, 2], [8, 2], [8, 5], [2, 5]], rim: false}\n');
    const n = buildFeature(g, g.site.features![0], new Materials(g.materials))[0];
    expect(Math.max(...verts(n).map((v) => v[2]))).toBeCloseTo(g.site.grade, 5);
  });
});

describe('a pool in the ground', () => {
  test('flat plate: the ground is cut out like a pond', async () => {
    const h = load(false);
    expect(groundCuts(h).length).toBe(1);
    const g = await ground(h);
    for (const v of verts(g)) expect(inside([v[0], v[1]] as P, [[2.02, 2.02], [7.98, 2.02], [7.98, 4.98], [2.02, 4.98]]) && v[2] > -0.45).toBe(false);
  });

  const h = load(true), grid = solveTerrain(h.site)!;
  test('the ground round it is pinned flat at the rim on a slope', () => {
    expect(h.site.terrain!.lines.some((l) => l.derived === 'pool' && l.flat && l.h === 0)).toBe(true);
    expect(Math.max(...grid.h) - Math.min(...grid.h)).toBeGreaterThan(1.5);
    for (const [x, y] of [[2, 2], [5, 3.5], [8, 5], [2.3, 4.7], [1.8, 3], [8.2, 3]]) expect(groundAt(grid, x, y)).toBeCloseTo(-0.3, 2);
    expect(groundAt(grid, 12, 9)).not.toBeCloseTo(-0.3, 1);
  });

  test('the ground mesh is cut out round the pool and lifted onto the pad', async () => {
    const g = await ground(h), vs = verts(g);
    expect(vs.length).toBeGreaterThan(100);
    const poolRing = [[2.02, 2.02], [7.98, 2.02], [7.98, 4.98], [2.02, 4.98]] as P[];
    let near = 0;
    for (const v of vs) { if (inside([v[0], v[1]] as P, poolRing)) near++; if (v[0] > 1.7 && v[0] < 8.3 && v[1] > 1.7 && v[1] < 5.3 && v[2] > -1) expect(Math.abs(v[2] - -0.3)).toBeLessThan(0.02); }
    expect(near).toBe(0);
  });

  test('the pad is not a terrain control', () => {
    const doc = HouseDocument.parse(house(true));
    expect(doc.raw().site.terrain.lines).toBeUndefined();
    expect(h.site.terrain!.lines.every((l) => l.derived === 'pool')).toBe(true);
  });

  test('a pool with a level is not pinned', () => {
    const g = load(true, false, '    - {id: pool, type: pool, level: main, points: [[2, 2], [8, 2], [8, 5], [2, 5]]}\n');
    expect(g.site.terrain!.lines.length).toBe(0);
  });
});

describe('commands', () => {
  test('feature.add and feature.set take the type', () => {
    const r = stageCommands(house(true, false), [
      { op: 'feature.add', type: 'pool', name: 'Plunge', points: [[2, 2], [6, 2], [6, 4], [2, 4]], depth: 1.2, steps: 'e', as: 'p' },
      { op: 'feature.set', feature: 'Plunge', depth: 1.8, rim: false, z: 0.1 },
    ] as any);
    const e = r.document.raw().site.features.find((x: any) => x.name === 'Plunge');
    expect(e).toMatchObject({ type: 'pool', depth: 1.8, rim: false, z: 0.1, steps: 'e' });
    expect(() => stageCommands(house(true, false), [{ op: 'feature.add', type: 'pool', points: [[2, 2], [6, 2], [6, 4]], depth: 0.05 }] as any)).toThrow(/depth/);
  });
});

describe('houses without pools', () => {
  test('terrain and normalizer are untouched', () => {
    const h = load(true, false);
    expect(h.site.terrain!.lines).toEqual([]);
    expect(JSON.stringify(h.site.terrain)).not.toContain('derived');
  });
});
