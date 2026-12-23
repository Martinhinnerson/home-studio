import { expect, test } from 'bun:test';
import { cutFill } from '../src/geom/cut-fill.ts';
import type { P2 } from '../src/core/spec.ts';

const rect: P2[] = [[0, 0], [10, 0], [10, 6], [0, 6]];

test('prism: a uniform raise is all fill, exactly', () => {
  const r = cutFill(() => 0, () => 0.5, rect, 0.7);
  expect(r.fill).toBeCloseTo(30, 9); expect(r.cut).toBe(0); expect(r.net).toBeCloseTo(30, 9); expect(r.area).toBeCloseTo(60, 9);
  expect(r.errorEstimate).toBeLessThan(1e-9); expect(r.unit).toBe('m'); expect(r.resolution).toBe(0.7);
});
test('prism: a uniform lowering is all cut', () => {
  const r = cutFill(() => 1, () => 0.8, rect, 0.5);
  expect(r.cut).toBeCloseTo(12, 9); expect(r.fill).toBe(0); expect(r.net).toBeCloseTo(-12, 9);
});
test('planar slope: tilt about the middle cuts and fills equally (analytic)', () => {
  const r = cutFill(() => 0, (x) => 0.1 * (x - 5), rect, 0.5);
  expect(r.cut).toBeCloseTo(7.5, 6); expect(r.fill).toBeCloseTo(7.5, 6); expect(r.net).toBeCloseTo(0, 6);
});
test('planar slope: all-positive wedge matches the integral', () => {
  const r = cutFill(() => 0, (x) => 0.1 * x, rect, 0.37);
  expect(r.fill).toBeCloseTo(30, 6); expect(r.cut).toBe(0);
});
test('zero change gives 0 / 0', () => {
  const f = (x: number, y: number) => Math.sin(x) + y;
  const r = cutFill(f, f, rect, 0.25);
  expect(r.cut).toBe(0); expect(r.fill).toBe(0); expect(r.net).toBe(0);
});
test('concave boundary (L shape) uses its true area', () => {
  const L: P2[] = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];
  const r = cutFill(() => 0, () => 1, L, 0.3);
  expect(r.area).toBeCloseTo(12, 9); expect(r.fill).toBeCloseTo(12, 9);
  expect(cutFill(() => 0, () => 1, [...L].reverse(), 0.3).fill).toBeCloseTo(12, 9);
});
test('boundary off the grid lines still exact for a prism', () => {
  const tri: P2[] = [[0.13, 0.07], [3.31, 0.2], [1.1, 2.9]];
  const a = Math.abs((tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) - (tri[2][0] - tri[0][0]) * (tri[1][1] - tri[0][1])) / 2;
  expect(cutFill(() => 0, () => 2, tri, 0.4).fill).toBeCloseTo(2 * a, 9);
});
test('bad input throws', () => {
  expect(() => cutFill(() => 0, () => 0, [[0, 0], [1, 1]])).toThrow();
  expect(() => cutFill(() => 0, () => 0, rect, 0)).toThrow();
});
