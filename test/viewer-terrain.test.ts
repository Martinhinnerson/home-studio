// Terrain in the card (#159): twin.json site.terrain (the solved ground at 1 m in centimetres plus the edge
// slopes, only with terrain) and the viewer's groundFn that reads it, with the land past the plot.

import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';
import { groundFn, surroundRise, SURROUND_MAX_SLOPE, type TwinTerrain } from '../src/viewer/terrain.ts';

const HOUSE = (terrain: string) => `house: Slope
site:
  grade: -0.3
  plot: [-12, -10, 18, 14]
${terrain}floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.3}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.3}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.3}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.3}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 8, 6]]}
`;
const SLOPE = `  terrain:
    corners: [-1.2, -1.6, 0.8, 1.2]
    points:
      - {name: Knoll, at: [14, 10], h: 1.6}
    lines:
      - {name: Bank top, points: [[-12, 8], [-2, 8.5], [8, 7.5], [18, 8]], h: 0.6}
`;
const noModels = { readFile: async () => { throw new Error('no models'); }, now: new Date(0) };

describe('twin.json site.terrain', async () => {
  const slope = loadHouse(HOUSE(SLOPE)).house;
  const rs = await build(slope, noModels);
  const t = (rs.twin.site as any).terrain as TwinTerrain;

  test('holds the plot at 1 m in integer centimetres', () => {
    expect(t).toBeDefined();
    expect([t.x0, t.y0, t.step, t.nx, t.ny]).toEqual([-12, -10, 1, 31, 25]);
    expect(t.h.length).toBe(31 * 25);
    expect(t.h.every((v) => Number.isInteger(v))).toBe(true);
    expect([t.slope.w.length, t.slope.e.length, t.slope.s.length, t.slope.n.length]).toEqual([25, 25, 31, 31]);
  });

  test('round-trips to within 1 cm of the solved ground at the nodes, and stays close between them', () => {
    const grid = solveTerrain(slope.site)!, G = groundFn(JSON.parse(JSON.stringify(t)), slope.site.grade);
    let worst = 0;
    for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) {
      const x = t.x0 + i, y = t.y0 + j;
      worst = Math.max(worst, Math.abs(G(x, y) - groundAt(grid, x, y)));
    }
    expect(worst).toBeLessThanOrEqual(0.0051);
    let mid = 0;                                       // halfway between nodes: bilinear on 1 m against the 0.5 m grid
    for (let y = -9.5; y < 14; y += 1) for (let x = -11.5; x < 18; x += 1) mid = Math.max(mid, Math.abs(G(x, y) - groundAt(grid, x, y)));
    expect(mid).toBeLessThan(0.05);
  });

  test('edge slopes point outward', () => {
    const grid = solveTerrain(slope.site)!;
    // the north edge is higher than a metre inside it where the ground rises northward (corners: NE/NW high)
    const k = 5;
    expect(t.slope.n[k]).toBeCloseTo(groundAt(grid, t.x0 + k, 14) - groundAt(grid, t.x0 + k, 13), 3);
    expect(t.slope.s[k]).toBeCloseTo(groundAt(grid, t.x0 + k, -10) - groundAt(grid, t.x0 + k, -9), 3);
  });

  test('without terrain: no key, and twin.json and the GLB are byte-identical to an empty terrain', async () => {
    const flat = await build(loadHouse(HOUSE('')).house, noModels);
    const empty = await build(loadHouse(HOUSE('  terrain: {}\n')).house, noModels);
    expect('terrain' in (flat.twin.site as object)).toBe(false);
    expect(Object.keys(flat.twin.site as object)).toEqual(['footprint', 'plot', 'grade', 'center', 'lift', 'outdoor_center']);
    empty.twin.build = flat.twin.build;                // the build id hashes the house text, which differs
    expect(JSON.stringify(empty.twin)).toBe(JSON.stringify(flat.twin));
    expect(Buffer.from(writeHouseGlb(empty)).equals(Buffer.from(writeHouseGlb(flat)))).toBe(true);
  });
});

describe('the viewer ground', () => {
  const T: TwinTerrain = {
    x0: 0, y0: 0, step: 1, nx: 3, ny: 2, h: [0, 100, 200, 50, 150, 250],
    slope: { w: [-1, -1], e: [0.1, 0.1], s: [-0.05, -0.05, -0.05], n: [0.5, 0.5, 0.5] },
  };
  const G = groundFn(T, -0.3);

  test('is grade without terrain', () => {
    expect(groundFn(undefined, -0.3)(5, 5)).toBe(-0.3);
    expect(groundFn({ nx: 1 }, 1.5)(0, 0)).toBe(1.5);
  });
  test('is bilinear on the grid', () => {
    expect(G(0, 0)).toBeCloseTo(0, 9);
    expect(G(2, 1)).toBeCloseTo(2.5, 9);
    expect(G(0.5, 0.5)).toBeCloseTo((0 + 1 + 0.5 + 1.5) / 4, 9);
  });
  test('past the plot it starts at the edge and carries its slope on', () => {
    expect(G(2, 0.5)).toBeCloseTo(2.25, 9);            // d = 0: the edge
    expect(G(2.001, 0.5) - G(2, 0.5)).toBeCloseTo(0.1 * 0.001, 6);
    expect(G(7, 0.5)).toBeCloseTo(2.25 + 0.1 * 5 * Math.exp(-5 / 40), 9);
  });
  test('levels out far away', () => {
    expect(surroundRise(0.2, 0)).toBe(0);
    expect(Math.abs(surroundRise(0.2, 1000))).toBeLessThan(1e-6);
    expect(G(1002, 0.5)).toBeCloseTo(2.25, 5);
  });
  test('caps the slope at 30 %', () => {
    expect(surroundRise(-1, 10)).toBeCloseTo(-SURROUND_MAX_SLOPE * 10 * Math.exp(-10 / 40), 9);
    expect(surroundRise(0.5, 10)).toBeCloseTo(0.3 * 10 * Math.exp(-10 / 40), 9);
    expect(G(-10, 0)).toBeCloseTo(0 - 0.3 * 10 * Math.exp(-0.25), 9);   // the west slope of -1 is capped
    expect(G(1, 4)).toBeCloseTo(1.5 + 0.3 * 3 * Math.exp(-3 / 40), 9);  // the north slope of 0.5 too
  });
  test('a corner gets both edges', () => {
    expect(G(4, 3)).toBeCloseTo(2.5 + surroundRise(0.1, 2) + surroundRise(0.5, 2), 9);
  });
});
