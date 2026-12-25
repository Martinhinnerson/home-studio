// #581: the turning ring's size on the screen.
import { expect, test } from 'bun:test';
import { MAX_PX, MIN_PX, onFootprint, ringRadius } from '../src/app/rotate-ring.ts';

test('an ordinary thing keeps its ring round its corners', () => {
  expect(ringRadius([1, 0.6], 0.01)).toEqual({ R: Math.hypot(1, 0.6) / 2 + 0.25, capped: false });
});

test('a big or close thing is capped, a small or far one has room', () => {
  expect(ringRadius([2.4, 2], 0.004)).toEqual({ R: MAX_PX * 0.004, capped: true });
  expect(ringRadius([0.4, 0.4], 0.03)).toEqual({ R: MIN_PX * 0.03, capped: false });
});

test('the knob at 45° is clear of the size handles at the sides, whatever the size', () => {
  for (const [w, d, mpp] of [[0.3, 0.3, 0.02], [2.4, 2, 0.002], [3, 0.4, 0.01]] as const) {
    const { R } = ringRadius([w, d], mpp), k = [R * Math.SQRT1_2, R * Math.SQRT1_2];
    for (const [x, y] of [[w / 2, 0], [0, d / 2]]) expect(Math.hypot(k[0]! - x!, k[1]! - y!) / mpp).toBeGreaterThan(22);
  }
});

test('the footprint turns with the item', () => {
  expect(onFootprint([0.9, 0], [0, 0], [2, 0.5], 0)).toBe(true);
  expect(onFootprint([0.9, 0], [0, 0], [2, 0.5], 90)).toBe(false);
  expect(onFootprint([0, 0.9], [0, 0], [2, 0.5], 90)).toBe(true);
});
