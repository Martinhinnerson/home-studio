import { expect, test } from 'bun:test';
import { freehandLine, freehandOutline, selfCrossing, simplifyLine, type XY } from '../src/geom/freehand.ts';

const circle = (n: number, r = 3, wobble = 0): XY[] => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2;
  return [r * Math.cos(a) + wobble * Math.sin(i * 7.3), r * Math.sin(a) + wobble * Math.cos(i * 5.1)];
});

test('RDP keeps the ends and drops collinear points', () => {
  expect(simplifyLine([[0, 0], [1, 0.001], [2, 0], [3, 0]], 0.01)).toEqual([[0, 0], [3, 0]]);
  expect(simplifyLine([[0, 0], [1, 1], [2, 0]], 0.1)).toEqual([[0, 0], [1, 1], [2, 0]]);
});

test('a sketched circle becomes a polygon with a sensible number of corners', () => {
  const ring = freehandOutline(circle(200, 3, 0.02), 0.1);
  expect(ring.length).toBeGreaterThanOrEqual(6);
  expect(ring.length).toBeLessThanOrEqual(24);
  expect(selfCrossing(ring)).toBe(false);
});

test('a coarser tolerance (zoomed out) gives fewer corners', () => {
  const fine = freehandOutline(circle(200), 0.02), coarse = freehandOutline(circle(200), 0.3);
  expect(coarse.length).toBeLessThan(fine.length);
});

test('a sketched rectangle comes back as about four corners, and the closing overlap is dropped', () => {
  const pts: XY[] = [];
  const edge = (a: XY, b: XY) => { for (let k = 0; k < 20; k++) pts.push([a[0] + (b[0] - a[0]) * k / 20, a[1] + (b[1] - a[1]) * k / 20]); };
  edge([0, 0], [4, 0]); edge([4, 0], [4, 3]); edge([4, 3], [0, 3]); edge([0, 3], [0, 0.05]);
  pts.push([0.05, 0], [0.3, 0]);     // the hand runs past the start
  const ring = freehandOutline(pts, 0.1);
  expect(ring.length).toBe(4);
});

test('a scribble with no area is refused', () => {
  expect(freehandOutline([[0, 0], [1, 0], [2, 0], [1, 0.001]], 0.1)).toEqual([]);
  expect(freehandOutline([[0, 0]], 0.1)).toEqual([]);
});

test('a figure eight crosses itself', () => {
  expect(selfCrossing([[0, 0], [2, 2], [2, 0], [0, 2]])).toBe(true);
  expect(selfCrossing([[0, 0], [2, 0], [2, 2], [0, 2]])).toBe(false);
});

test('an S-shaped stroke becomes 4-12 points (#194)', () => {
  const s: XY[] = Array.from({ length: 160 }, (_, i) => { const t = i / 159; return [t * 10 + 0.01 * Math.sin(i * 3.1), 2 * Math.sin(t * Math.PI * 2) + 0.01 * Math.cos(i * 2.3)]; });
  const line = freehandLine(s, 0.2);
  expect(line.length).toBeGreaterThanOrEqual(4);
  expect(line.length).toBeLessThanOrEqual(12);
  expect(freehandLine([[0, 0], [0.01, 0]], 0.1)).toEqual([]);
});
