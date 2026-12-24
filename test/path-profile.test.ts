// Path and driveway profiles (#249, F4): format, chainage, heights, slopes, violations, terrain control, query.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { pathProfile } from '../src/geom/path-profile.ts';
import { groundAt, solveTerrain, clearTerrainCache } from '../src/geom/terrain.ts';
import { spatialQuery } from '../src/cli/spatial-query.ts';

const house = (features: string, terrain = '') => `house: T
site:
  plot: [-5, -5, 40, 25]
${terrain}  features:
${features}
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [4, 0], outer: true}, {from: [4, 0], to: [4, 4], outer: true}, {from: [4, 4], to: [0, 4], outer: true}, {from: [0, 4], to: [0, 0], outer: true}]
    rooms: [{key: r, name: R, rects: [[0, 0, 4, 4]]}]
`;
const load = (y: string) => loadHouse(y, { lenient: true }).house;
const feat = (h: ReturnType<typeof load>, i = 0) => h.site.features![i];
const fails = (y: string) => { try { load(y); } catch (e) { return (e as Error).message; } return 'no error'; };

const straight = `    - {type: path, id: p, points: [[10, 0], [20, 0]], width: 1, profile: {stations: [{at: 0, z: 0}, {at: 10, z: 1}]}}`;
const lbend = `    - {type: driveway, id: d, points: [[10, 0], [20, 0], [20, 10]], radius: 0, width: 3, profile: {stations: [{at: 0, z: 0}, {point: 2, z: 1}], max_slope: 4}}`;

describe('profile format', () => {
  test('reads stations, landings and max_slope; a path without a profile has none', () => {
    const p = feat(load(house(`    - {type: path, id: p, points: [[10, 0], [20, 0]], profile: {stations: [{at: 0, z: 0}, {point: 1, z: 1}], max_slope: 8, landings: [{at: 4, length: 1.5}]}}\n    - {type: path, id: q, points: [[10, 3], [20, 3]]}`))).profile!;
    expect(p.stations).toEqual([{ at: 0, z: 0 }, { point: 1, z: 1 }]);
    expect(p.maxSlope).toBe(8);
    expect(p.landings).toEqual([{ at: 4, length: 1.5 }]);
    expect(feat(load(house(`    - {type: path, id: q, points: [[10, 3], [20, 3]]}`))).profile ?? null).toBeNull();
  });
  test('rejects bad profiles', () => {
    const bad = (pr: string, type = 'path') => fails(house(`    - {type: ${type}, points: [[10, 0], [20, 0]], profile: ${pr}}`));
    expect(bad('{stations: [{z: 1}]}')).toMatch(/'at'.*'point'/);
    expect(bad('{stations: [{at: 1, point: 0, z: 1}]}')).toMatch(/not both/);
    expect(bad('{stations: [{point: 5, z: 1}]}')).toMatch(/index 0\.\.1/);
    expect(bad('{stations: [{at: -1, z: 1}]}')).toMatch(/at least 0/);
    expect(bad('{stations: [{at: 1, z: 1}], max_slope: 0}')).toMatch(/max_slope/);
    expect(bad('{stations: [{at: 1, z: 1}], speed: 1}')).toMatch(/not a key/);
    expect(bad('{}')).toMatch(/at least one station/);
    expect(bad('{stations: [{at: 0, z: 0}]}', 'fence')).toMatch(/only for path, driveway/);
  });
});

describe('pathProfile', () => {
  test('a straight path with two stations is linear', () => {
    const r = pathProfile(feat(load(house(straight))), undefined, 2);
    expect(r.length).toBeCloseTo(10, 6);
    expect(r.rows.map((x) => x.s)).toEqual([0, 2, 4, 6, 8, 10]);
    for (const row of r.rows) expect(row.z).toBeCloseTo(row.s / 10, 9);
    expect(r.rows[3].slope).toBeCloseTo(10, 6);
    expect(r.violations).toEqual([]);
  });
  test('an L-bend keeps chainage continuous round the corner; a point station sits at the end', () => {
    const r = pathProfile(feat(load(house(lbend))), undefined, 5);
    expect(r.length).toBeCloseTo(20, 6);
    const corner = r.rows.find((x) => x.s === 10)!;
    expect([corner.x, corner.y]).toEqual([20, 0]);
    expect(corner.z).toBeCloseTo(0.5, 6);
    expect(r.rows.at(-1)!.z).toBeCloseTo(1, 6);
    expect(r.rows.every((x, k, a) => k === 0 || x.s > a[k - 1].s)).toBe(true);
  });
  test('a rounded bend is shorter than the corner but continuous and ends at the last station', () => {
    const r = pathProfile(feat(load(house(lbend.replace('radius: 0', 'radius: 3')))), undefined, 1);
    expect(r.length).toBeLessThan(20);
    expect(r.rows.at(-1)!.z).toBeCloseTo(1, 6);
    for (let k = 1; k < r.rows.length; k++) expect(Math.hypot(r.rows[k].x - r.rows[k - 1].x, r.rows[k].y - r.rows[k - 1].y)).toBeLessThanOrEqual(r.rows[k].s - r.rows[k - 1].s + 1e-9);
  });
  test('max_slope: 5 % is met exactly, a lower limit reports the whole stretch', () => {
    const ok = pathProfile(feat(load(house(lbend.replace('max_slope: 4', 'max_slope: 5')))), undefined, 5);
    expect(ok.violations).toEqual([]);
    const bad = pathProfile(feat(load(house(lbend))), undefined, 5);   // 5 % > 4 %
    expect(bad.violations.length).toBe(1);
    expect(bad.violations[0]).toMatchObject({ from: 0, to: 20, limit: 4 });
    expect(bad.violations[0].slope).toBeCloseTo(5, 6);
  });
  test('a landing is flat; the rest is steeper; past the last station the path follows the ground', () => {
    const y = house(`    - {type: path, id: p, points: [[10, 0], [30, 0]], profile: {stations: [{at: 0, z: 0}, {at: 10, z: 1}], max_slope: 8, landings: [{at: 4, length: 2}]}}`);
    const r = pathProfile(feat(load(y)), (x) => 0.5 + (x - 10) * 0.01, 1);
    expect(r.rows.find((x) => x.s === 4)!.z).toBeCloseTo(0.4, 9);
    expect(r.rows.find((x) => x.s === 5)!.slope).toBeCloseTo(0, 9);
    expect(r.rows.find((x) => x.s === 6)!.z).toBeCloseTo(0.4, 9);
    expect(r.rows.find((x) => x.s === 7)!.slope).toBeCloseTo(15, 6);
    expect(r.violations.map((v) => [v.from, v.to])).toEqual([[0, 4], [6, 10], [10, 13]]);   // 10 % either side of the landing; the last: the end 0.5 m above the ground eased down over the 3 m run-out
    expect(r.rows.find((x) => x.s === 15)).toMatchObject({ source: 'terrain' });
    expect(r.rows.find((x) => x.s === 15)!.z).toBeCloseTo(0.65, 9);
  });
});

describe('with terrain', () => {
  const terrain = `  terrain: {corners: [0, 0, 0, 0]}\n`;
  test('the ground follows a path graded up to a terrace level, level across its width', () => {
    clearTerrainCache();
    const h = load(house(`    - {type: path, id: p, points: [[10, 0], [22, 0]], width: 2, profile: {stations: [{at: 0, z: 0}, {at: 4, z: 0}, {at: 12, z: 1}]}}`, terrain));
    const g = solveTerrain(h.site)!;
    expect(g).not.toBeNull();
    expect(groundAt(g, 22, 0)).toBeCloseTo(1, 1);
    expect(groundAt(g, 14, 0)).toBeCloseTo(0, 1);
    expect(groundAt(g, 18, 0)).toBeCloseTo(0.5, 1);
    expect(Math.abs(groundAt(g, 18, 1) - groundAt(g, 18, -1))).toBeLessThan(0.05);
    expect(groundAt(g, 18, 8)).toBeLessThan(0.45);   // the side slope falls away from the path
  });
  test('with a retaining wall across it, the ground steps at the wall and the path stays on each side\'s level', () => {
    clearTerrainCache();
    // wall runs north (+y): its left is west, its right east; west at 0, east at 1
    const wall = `    - {type: wall, id: w, points: [[20, -6], [20, 6]], retain: {upper: 0, lower: 1}}`;
    const h = load(house(`    - {type: path, id: p, points: [[10, 0], [30, 0]], width: 2, profile: {stations: [{at: 0, z: 0}, {at: 9, z: 0}, {at: 11, z: 1}, {at: 20, z: 1}]}}\n${wall}`, terrain));
    const g = solveTerrain(h.site)!;
    expect(g.breaks?.length).toBeGreaterThan(0);
    expect(groundAt(g, 15, 0)).toBeCloseTo(0, 1);
    expect(groundAt(g, 25, 0)).toBeCloseTo(1, 1);
    const rep = pathProfile(h.site.features![0], (x, y) => groundAt(g, x, y) - h.site.grade, 5);
    expect(rep.rows.at(-1)!.z).toBeCloseTo(1, 6);
  });
});

describe('query profile', () => {
  test('rows, violations and text', () => {
    const h = load(house(lbend));
    const r = spatialQuery(h, { sub: 'profile', target: 'd', opts: { step: '5' } });
    expect(r.result.rows.length).toBe(5);
    expect(r.result.violations.length).toBe(1);
    expect(r.text).toContain('steeper than 4%');
    expect(() => spatialQuery(h, { sub: 'profile', target: 'nope', opts: {} })).toThrow(/no path or driveway/);
  });
});

describe('a rounded graded drive across a contour line (#517)', () => {
  // the drive falls 1.2 m to 0.6 m and bends round; a contour line at 1.2 m crosses its rounded bend. Before, the contour's
  // samples a few centimetres from the drive's edge springs pulled their cells' nodes over a metre past both.
  const terrain = (tension: number) => `  terrain:\n    step: 0.25\n    tension: ${tension}\n    lines: [{points: [[-5, 18.2], [40, 18.2]], h: 1.2}, {points: [[-5, 5], [40, 5]], h: 0}]\n`;
  const drive = (r: number) => `    - {type: driveway, id: d, points: [[10, 18.0], [17, 17], [17.5, 12]], radius: ${r}, width: 3.2, profile: {stations: [{at: 0, z: 1.2}, {point: 2, z: 0.6}]}}`;
  test('the ground stays within its controls round the bend, whatever the radius, and the drive holds its profile', () => {
    for (const r of [0, 1.6, 4]) for (const t of [0.35, 1]) {
      clearTerrainCache();
      const h = load(house(drive(r), terrain(t))), g = solveTerrain(h.site)!;
      let hi = -Infinity;
      for (let x = 8; x <= 22; x += 0.1) for (let y = 9; y <= 21; y += 0.1) hi = Math.max(hi, groundAt(g, x, y));
      expect(hi).toBeLessThan(t === 1 ? 1.22 : 1.25);   // the highest control is 1.2; was 1.9 with radius 4
      for (const row of pathProfile(feat(h), (x, y) => groundAt(g, x, y)).rows) if (row.source !== 'terrain') expect(Math.abs(groundAt(g, row.x, row.y) - row.z)).toBeLessThan(0.03);
    }
  });
});
