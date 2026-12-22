// The sloped ground (#152): with site.terrain the ground is a grid mesh from the solved terrain, cut round
// every building's lowest floor, ponds and ramps, and the base floors' plinths run down to the lowest ground
// along each wall. Without terrain the flat plate is unchanged.

import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { Materials } from '../src/geom/materials.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { groundAt, type TerrainGrid } from '../src/geom/terrain.ts';
import { gridAt, lowestAlong, terrainGround, terrainOf } from '../src/geom/terrain-mesh.ts';
import { inside, type P } from '../src/geom/site-shape.ts';

const HOUSE = (terrain: boolean, extra = '') => `house: Slope
site:
  grade: -0.3
  plot: [-12, -10, 18, 14]
${terrain ? `  terrain:
    corners: [-1.2, -1.6, 0.8, 1.2]
    lines:
      - {name: Bank top, points: [[-12, 8], [-2, 8.5], [8, 7.5], [18, 8]], h: 0.6}
` : ''}  features:
    - {id: pond, type: water, name: Pond, points: [[10, -6], [14, -6], [14, -3], [10, -3]], depth: 0.5}
  ramps:
    - {name: Ramp, points: [[-10, 9], [-10, 2]], levels: [0.8, -0.2], width: 2.4, walls: {height: 0.2}}
${extra}floors:
  - id: main
    z: 0
    facade: render
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.3}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.3}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.3}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.3}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 8, 6]]}
  - id: shed
    building: Shed
    z: 0.2
    height: 2.4
    facade: render
    walls:
      - {from: [-8, 0], to: [-4, 0], outer: true, thickness: 0.2}
      - {from: [-4, 0], to: [-4, 4], outer: true, thickness: 0.2}
      - {from: [-4, 4], to: [-8, 4], outer: true, thickness: 0.2}
      - {from: [-8, 4], to: [-8, 0], outer: true, thickness: 0.2}
`;
const noModels = { readFile: async () => { throw new Error('no models'); }, now: new Date(0) };
const find = (nodes: SceneNode[], name: string): SceneNode | undefined => {
  for (const n of nodes) { if (n.name === name) return n; const c = find(n.children ?? [], name); if (c) return c; }
};
/** Every triangle of a mesh: [a, b, c] in its node's coordinates plus loc. */
function tris(n: SceneNode): number[][][] {
  const out: number[][][] = [], dz = n.loc?.[2] ?? 0;
  for (const g of n.mesh!.groups.values()) for (let k = 0; k < g.pos.length; k += 9) {
    out.push([0, 3, 6].map((o) => [g.pos[k + o], g.pos[k + o + 1], g.pos[k + o + 2] + dz]));
  }
  return out;
}
const centroid = (t: number[][]): P => [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3];
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

describe('terrain ground mesh', () => {
  const grid = (): TerrainGrid => {                    // a plane tilted 10 % to the north, 1 m grid over [0, 4] x [0, 3]
    const nx = 5, ny = 4, h = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = 0.1 * j + 0.05 * i * i;
    return { x0: 0, y0: 0, step: 1, nx, ny, h };
  };
  const mat = new Materials().get('ground');

  test('the vertices on the grid nodes are at groundAt, normals smooth and facing up', () => {
    const g = grid(), mesh = new Mesh();
    terrainGround(mesh, g, [0, 0, 4, 3], [], 0, mat);
    const grp = [...mesh.groups.values()][0];
    let onNodes = 0;
    for (let k = 0; k < grp.pos.length; k += 3) {
      const [x, y, z] = [grp.pos[k], grp.pos[k + 1], grp.pos[k + 2]];
      if (grp.nrm[k + 2] > 0.5 && Number.isInteger(x) && Number.isInteger(y)) {
        expect(z).toBeCloseTo(groundAt(g, x, y), 5);
        onNodes++;
      }
    }
    expect(onNodes).toBe(4 * 3 * 6);                    // 12 cells, two triangles each
    // smooth: a node's normal is the same in every triangle round it, and leans with the slope (down to the south)
    const at = new Map<string, string>();
    for (let k = 0; k < grp.pos.length; k += 3) {
      if (grp.nrm[k + 2] < 0.5) continue;
      const key = `${grp.pos[k]},${grp.pos[k + 1]}`, n = [grp.nrm[k], grp.nrm[k + 1], grp.nrm[k + 2]].map((v) => v.toFixed(6)).join();
      expect(at.get(key) ?? n).toBe(n);
      at.set(key, n);
      expect(grp.nrm[k + 1]).toBeLessThan(0);
    }
  });

  test('a hole is cut out, and the cut cells still meet the ground', () => {
    const g = grid(), mesh = new Mesh();
    const hole = rect(1.3, 0.6, 2.7, 2.2);
    terrainGround(mesh, g, [0, 0, 4, 3], [hole], 0, mat);
    const grp = [...mesh.groups.values()][0];
    let area = 0;
    for (let k = 0; k < grp.pos.length; k += 9) {
      if (grp.nrm[k + 2] < 0.5) continue;               // the top only
      const t = [0, 3, 6].map((o) => [grp.pos[k + o], grp.pos[k + o + 1], grp.pos[k + o + 2]]);
      expect(inside(centroid(t), hole)).toBe(false);
      for (const v of t) expect(v[2]).toBeCloseTo(gridAt(g, v[0], v[1]), 5);
      area += Math.abs((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])) / 2;
    }
    expect(area).toBeCloseTo(12 - 1.4 * 1.6, 6);
  });

  test('lowestAlong finds the lowest ground on a segment', () => {
    const g = grid();
    expect(lowestAlong(g, [4, 0], [0, 0])).toBeCloseTo(0, 6);
    expect(lowestAlong(g, [4, 3], [4, 0])).toBeCloseTo(0.8, 6);
    expect(lowestAlong(g, [1, 2], [4, 2])).toBeCloseTo(0.2 + 0.05, 6);
    // between nodes: across a saddle cell the ground dips to 0.5 in the middle, and off-node segment ends count
    const saddle: TerrainGrid = { x0: 0, y0: 0, step: 1, nx: 2, ny: 2, h: new Float32Array([1, 0, 0, 1]) };
    expect(lowestAlong(saddle, [0, 0], [1, 1])).toBeCloseTo(0.5, 9);
    expect(lowestAlong(g, [0.3, 1.7], [0.3, 0.6])).toBeCloseTo(0.06 + 0.05 * 0.3, 6);   // its low end, between nodes
  });
});

describe('the build on sloped ground', async () => {
  const flat = loadHouse(HOUSE(false)).house;
  const slope = loadHouse(HOUSE(true)).house;
  const rf = await build(flat, noModels), rs = await build(slope, noModels);

  test('the ground follows the terrain and is cut round the house, the shed, the pond and the ramp', () => {
    const g = terrainOf(slope.site)!;
    expect(g).not.toBeNull();
    const ground = find(rs.nodes, 'Ground')!;
    expect(ground.extras).toMatchObject({ role: 'ground' });
    const holes = [rect(0, 0, 8, 6), rect(-8, 0, -4, 4), rect(10, -6, 14, -3), rect(-11.2, 2, -8.8, 9)];
    let top = 0;
    for (const t of tris(ground)) {
      const c = centroid(t);
      if (t.every((v) => Math.abs(v[2] - gridAt(g, v[0], v[1])) < 1e-4)) {
        top++;
        for (const q of holes) expect(inside(c, q)).toBe(false);
      }
    }
    expect(top).toBeGreaterThan(2000);
    const b = ground.mesh!.bounds()!;
    expect(b.max[2] + ground.loc![2]).toBeGreaterThan(0.6);       // up the slope to the north, above the floor
    expect(b.min[2] + ground.loc![2]).toBeLessThan(-0.3 - 1.6);   // down to the south-east and the skirt below that
  });

  test("the base floor's façade runs down to the lowest ground along each wall", () => {
    const g = terrainOf(slope.site)!;
    const walls = find(rs.nodes, 'Walls outside')!;       // the house's base floor: its façade, and the plinth below it
    const wb = walls.mesh!.bounds()!;
    const low = lowestAlong(g, [-0.2, -0.2], [8.2, -0.2]);   // the south wall's face, the lowest of all
    expect(wb.min[2]).toBeLessThanOrEqual(low + 1e-6);
    expect(wb.min[2]).toBeGreaterThan(low - 0.05);
    // on flat ground the plinth stops just under grade
    const fw = find(rf.nodes, 'Walls outside')!.mesh!.bounds()!;
    expect(fw.min[2]).toBeCloseTo(-0.32, 6);
    // the north wall: its plinth reaches the ground there, not the south's
    const skins = (rs.building.floors as Record<string, { walls: { kind: string; side: string; z0: number }[] }>).main.walls.filter((w) => w.kind === 'skin');
    const z0 = (side: string) => skins.find((w) => w.side === side)!.z0;
    expect(z0('s')).toBeCloseTo(low - 0.02, 2);
    expect(z0('n')).toBeGreaterThan(z0('s'));           // up the slope: the ground there is higher
    expect(z0('w')).toBeCloseTo(lowestAlong(g, [-0.19, -0.19], [-0.19, 6.19]) - 0.02, 2);
  });

  test('without terrain the ground is the flat plate as before', () => {
    const ground = find(rf.nodes, 'Ground')!;
    const b = ground.mesh!.bounds()!;
    expect(b.max[2] + ground.loc![2]).toBeCloseTo(-0.3, 6);
    expect(b.min[2] + ground.loc![2]).toBeCloseTo(-0.5 - 0.5 * 0, 6);
  });
});
