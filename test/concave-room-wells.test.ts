// A room drawn by points that is not convex (an L) is cut by the stairwells and voids over it (#679),
// in its plain floor and in its build-up layers; the convex split behind it keeps an L in few pieces.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { buildupRegions } from '../src/geom/buildup.ts';
import { convexPieces, minusRects } from '../src/geom/roof-faces.ts';
import { signedArea, type V2 } from '../src/geom/mesh.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { hitsAt } from './model-helpers.ts';

const box = `
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}`;
const L: V2[] = [[0, 0], [8, 0], [8, 3], [4, 3], [4, 6], [0, 6]];
const HOUSE = (buildup = '') => `house: L test
floors:
  - id: ground
    z: 0
    height: 2.5${box}
    rooms:
      - {key: hall, rects: [[0, 0, 8, 6]]}
    stairs:
      - {rect: [1, 1, 2, 5], up: n, steps: 15}
  - id: upper
    z: 2.7
    height: 2.4${box}${buildup}
    voids:
      - {id: big, rect: [5, 0.5, 7, 2.5]}
    rooms:
      - {key: landing, points: ${JSON.stringify(L)}}
      - {key: bed, rects: [[4, 3, 8, 6]]}
`;
const BUILDUP = `
    buildup:
      - {name: Oak, material: oak, thickness: 0.02}
      - {name: Slab, material: concrete, thickness: 0.2}`;

async function nodes(text: string): Promise<SceneNode[]> {
  const { house } = loadHouse(text, { dir: '/' });
  const r = await build(house, { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => { out.push(n); for (const c of n.children ?? []) walk(c); };
  r.nodes.forEach(walk);
  return out;
}
const area = (ps: V2[][]) => ps.reduce((s, p) => s + Math.abs(signedArea(p)), 0);

describe('an L-shaped room over a stair and a void (#679)', () => {
  test('convexPieces splits an L into two convex pieces of the same area', () => {
    const ps = convexPieces(L);
    expect(ps.length).toBe(2);
    expect(area(ps)).toBeCloseTo(36, 6);
    expect(convexPieces([[0, 0], [2, 0], [2, 2], [0, 2]])).toHaveLength(1);
  });
  test('minusRects leaves the holes out of an L and keeps it whole when nothing reaches it', () => {
    expect(area(minusRects(L, [[1, 1, 2, 5], [5, 0.5, 7, 2.5]]))).toBeCloseTo(36 - 4 - 4, 6);
    expect(minusRects(L, [[9, 1, 10, 2]])).toEqual([L]);
    expect(area(minusRects(L, [[5, 4, 7, 5]]))).toBeCloseTo(36, 6);   // in the L's box but off the L
  });
  test('the room floor has a hole under the stairwell and under the void, and floor elsewhere', async () => {
    const all = await nodes(HOUSE());
    const floor = all.find((n) => n.extras?.src === 'upper.rooms[0]' && n.name.startsWith('Floor'))
      ?? all.find((n) => n.name.startsWith('Floor') && n.name.toLowerCase().includes('landing'))!;
    expect(floor).toBeDefined();
    expect(hitsAt(floor, 1.5, 3)).toHaveLength(0);   // the stairwell
    expect(hitsAt(floor, 6, 1.5)).toHaveLength(0);   // the void
    expect(hitsAt(floor, 3, 5.5).length).toBeGreaterThan(0);
    expect(hitsAt(floor, 7.5, 2.8).length).toBeGreaterThan(0);
  });
  test('the build-up layers leave the same holes', async () => {
    const { house } = loadHouse(HOUSE(BUILDUP), { dir: '/' });
    const regs = buildupRegions(house.floors[1]);
    const total = regs.reduce((s, r) => s + area(r.polys as V2[][]), 0);
    // the L (36 m²) and the bedroom (12 m²) less the stairwell's opening and the void (4 m²)
    const well = house.floors[1].wells!.filter((w) => !w.kind).flatMap((w) => w.rects).reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
    expect(well).toBeGreaterThan(1);
    expect(total).toBeCloseTo(48 - well - 4, 4);
  });
});
