// #382: water goes round buildings and closed fences, basins are merged, doors in angled walls point square to the wall.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import { houseRunoff, runoffBarriers } from '../src/geom/runoff-barriers.ts';
import { runoff, type Barriers, type Runoff } from '../src/geom/runoff.ts';
import type { P2, Rect } from '../src/core/spec.ts';

const plot: Rect = [0, 0, 20, 20];
const fall = (_x: number, y: number) => 0.1 * y;   // water runs to -y
const at = (r: Runoff, x: number, y: number) => Math.round((y - r.y0) / r.step) * r.nx + Math.round((x - r.x0) / r.step);
const area = (r: Runoff, x: number, y: number) => r.accumulation[at(r, x, y)] * r.step * r.step;

test('a building takes no water and turns it round its sides', () => {
  const barriers: Barriers = { solid: [[[8, 8], [12, 8], [12, 12], [8, 12]]], lines: [] };
  const open = runoff(fall, plot), r = runoff(fall, plot, { barriers });
  expect(r.solid[at(r, 10, 10)]).toBe(1);
  expect(r.accumulation[at(r, 10, 10)]).toBe(0);
  expect(area(r, 10, 7.5)).toBeLessThan(1);                                    // in the lee of the house
  expect(area(open, 10, 7.5)).toBeGreaterThan(5);
  // what the wall stops runs off along it: beside the house more than without it
  const beside = (x: Runoff) => [6.5, 7, 7.5, 12.5, 13, 13.5].reduce((a, px) => a + area(x, px, 7.5), 0);
  expect(beside(r)).toBeGreaterThan(beside(open) * 0.9);
});

test('a closed fence cuts the flow, and a U against the slope holds it back', () => {
  const lines: [P2, P2][] = [[[5, 10.25], [15, 10.25]]];
  const r = runoff(fall, plot, { barriers: { solid: [], lines } });
  expect(area(r, 10, 9.5)).toBeLessThan(6);                                    // nothing from above the fence
  expect(area(r, 10, 2)).toBeLessThan(area(runoff(fall, plot), 10, 2));
  const u: [P2, P2][] = [[[5, 14], [5, 9.75]], [[5, 9.75], [15, 9.75]], [[15, 9.75], [15, 14]]];
  const held = runoff(fall, plot, { barriers: { solid: [], lines: u } });
  expect(held.depressions).toHaveLength(1);
  const d = held.depressions[0];
  expect(d.enclosed).toBe(false);
  expect(d.depth!).toBeCloseTo(0.45, 2);             // from the lowest row, y=10, up to the first row past the arms, y=14.5
  expect(d.area).toBeGreaterThan(25); expect(d.area).toBeLessThan(55);
  expect(d.volume!).toBeGreaterThan(8); expect(d.volume!).toBeLessThan(13);       // a wedge: 10 m × 4.5 m × 0.45 m / 2 ≈ 10
});

test('a walled-in patch has no way out', () => {
  const box: P2[] = [[4.75, 4.75], [8.25, 4.75], [8.25, 8.25], [4.75, 8.25]];
  const r = runoff(() => 0, plot, { barriers: { solid: [], lines: box.map((p, i) => [p, box[(i + 1) % 4]] as [P2, P2]) } });
  expect(r.depressions).toHaveLength(1);
  expect(r.depressions[0]).toMatchObject({ enclosed: true, depth: null, volume: null });
  expect(r.depressions[0].area).toBeCloseTo(12.25, 0);
});

test('neighbouring sinks are one basin', () => {
  const f = (x: number, y: number) => Math.min(Math.hypot(x - 8, y - 10), Math.hypot(x - 11, y - 10), 4) * 0.1;
  const r = runoff(f, plot);
  expect(r.depressions).toHaveLength(1);
  expect(r.depressions[0].depth!).toBeCloseTo(0.4, 2);
});

const fixture = () => loadHouse(readFileSync('test/fixtures/terrain/runoff.yaml', 'utf8')).house;

test('the fixture: doors, basin and fences', () => {
  const house = fixture(), r = houseRunoff(house);
  const door = (name: string) => r.doors.find(d => d.name === name)!;
  expect(r.doors).toHaveLength(3);
  expect(door('Garden door')).toMatchObject({ facing: 180, atRisk: false });
  expect(door('Back door')).toMatchObject({ facing: 0, atRisk: true });
  // the 45° wall: `out: n` picks the side, the normal stays square to the wall
  const corner = door('Corner door');
  expect(corner.facing).toBe(45);
  expect(corner.atRisk).toBe(true);
  // the slope along the wall's normal: about 0.1 x cos 45° (the rim and pad south-east bend it a little), not the full 0.1
  expect(corner.gradientToWall).toBeGreaterThan(0.055);
  expect(corner.gradientToWall).toBeLessThan(0.085);
  expect(Math.hypot(corner.at[0] - 11, corner.at[1] - 9)).toBeCloseTo(0.2, 1);                  // just outside the 30 cm wall
  expect(r.depressions).toHaveLength(1);
  const b = r.depressions[0];
  expect(b.x).toBeGreaterThanOrEqual(15); expect(b.x).toBeLessThanOrEqual(18);
  expect(b.y).toBeGreaterThanOrEqual(1.5); expect(b.y).toBeLessThanOrEqual(4);
  expect(b.depth!).toBeCloseTo(0.3, 1);                                       // the pad is 0.3 m under its rim
  expect(b.area).toBeGreaterThan(9); expect(b.area).toBeLessThan(25);         // between the pad and the rim
  expect(b.volume!).toBeGreaterThan(0.5); expect(b.volume!).toBeLessThan(b.area * b.depth!);
  expect(runoffBarriers(house).lines).toEqual([[[1, 8], [4, 8]]]);             // the board fence only
  expect(area(r, 2.5, 7.5)).toBeLessThan(2);                                   // dry just below the board fence
  expect(area(r, 2.5, 3.5)).toBeGreaterThan(1);                                // through the mesh fence
});
