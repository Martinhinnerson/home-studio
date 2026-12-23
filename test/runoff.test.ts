import { expect, test } from 'bun:test';
import { runoff, type DoorSpot } from '../src/geom/runoff.ts';
import type { Rect } from '../src/core/spec.ts';

const plot: Rect = [0, 0, 20, 20];
const idx = (r: ReturnType<typeof runoff>, x: number, y: number) => Math.round((y - r.y0) / r.step) * r.nx + Math.round((x - r.x0) / r.step);

test('planar slope: constant slope and aspect, accumulation grows downhill, no sinks', () => {
  const r = runoff((_x, y) => 0.1 * y, plot, { step: 0.5 });   // rises to +y, so water runs to -y (bearing 180°)
  for (const [x, y] of [[3, 3], [10, 10], [17, 12]]) {
    const k = idx(r, x, y);
    expect(r.slopePct[k]).toBeCloseTo(10, 4);
    expect(r.slopeDeg[k]).toBeCloseTo(Math.atan(0.1) * 180 / Math.PI, 4);
    expect(r.aspect[k]).toBeCloseTo(180, 3);
  }
  expect(r.maxSlopePct).toBeCloseTo(10, 4);
  expect(r.depressions).toHaveLength(0);
  expect(r.accumulation[idx(r, 10, 2)]).toBeGreaterThan(r.accumulation[idx(r, 10, 10)]);
  expect(r.accumulation[idx(r, 10, 10)]).toBeGreaterThan(r.accumulation[idx(r, 10, 18)]);
  expect(r.accumulation[idx(r, 10, 20)]).toBe(1);
  expect(r.assumptions.join(' ')).toMatch(/drains/);
  expect(r.assumptions.join(' ')).toMatch(/impermeable/);
  expect(r.assumptions.join(' ')).toMatch(/rainfall/i);
});

test('bowl: one sink at the centre with the right depth', () => {
  // paraboloid, rim at the plot edge midpoints is 0.4 m above the centre; the lowest rim cell is the spill level
  const f = (x: number, y: number) => 0.004 * ((x - 10) ** 2 + (y - 10) ** 2);
  const r = runoff(f, plot, { step: 0.5 });
  expect(r.depressions).toHaveLength(1);
  const d = r.depressions[0];
  expect(d.x).toBeCloseTo(10, 6); expect(d.y).toBeCloseTo(10, 6);
  expect(d.depth).toBeCloseTo(0.4, 3);           // spills at the plot edge midpoint (10 m out: 0.004*100)
  expect(d.bottom).toBeCloseTo(0, 6);
  expect(r.accumulation[idx(r, 10, 10)]).toBeGreaterThan(100);
});

test('doors: at the bottom of a slope flagged, at the top not', () => {
  const doors: DoorSpot[] = [
    { id: 'low', floor: 'g', at: [10, 5.05], normal: [0, -1], facing: 180 },    // south wall of a house above y=5: ground rises outward? no: outward is -y, ground falls that way
    { id: 'high', floor: 'g', at: [10, 15.05], normal: [0, 1], facing: 0 },
  ];
  // ground falls towards +y: z = -0.1 y. A door on a wall facing +y (outward +y) has ground falling away from it (safe);
  // a door whose outward side is -y has ground rising away from it (water comes to the wall).
  const r = runoff((_x, y) => -0.1 * y, plot, { step: 0.5, doors });
  const low = r.doors.find(d => d.id === 'low')!, high = r.doors.find(d => d.id === 'high')!;
  expect(low.gradientToWall).toBeCloseTo(0.1, 6);
  expect(low.upslopeArea).toBeGreaterThan(5);
  expect(low.atRisk).toBe(true);
  expect(high.gradientToWall).toBeCloseTo(-0.1, 6);
  expect(high.atRisk).toBe(false);
});

test('a door in a bowl is at risk even with a gentle gradient', () => {
  const f = (x: number, y: number) => 0.004 * ((x - 10) ** 2 + (y - 10) ** 2);
  const r = runoff(f, plot, { step: 0.5, doors: [{ id: 'd', floor: 'g', at: [10, 10], normal: [0, 1], facing: 0 }] });
  expect(r.doors[0].inDepression).toBe(true); expect(r.doors[0].atRisk).toBe(true);
});

test('bad step throws', () => { expect(() => runoff(() => 0, plot, { step: 0 })).toThrow(); });
