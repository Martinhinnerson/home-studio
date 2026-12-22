import { expect, test } from 'bun:test';
import { nearPlane } from '../src/app/viewport.ts';

test('the near plane follows the camera distance, so a far view keeps depth precision', () => {
  expect(nearPlane(2)).toBe(0.05);                   // close up (inside a room): unchanged
  expect(nearPlane(10)).toBe(0.05);
  expect(nearPlane(120)).toBeCloseTo(0.6);           // the whole garden: a lawn 1 cm over the ground no longer flickers
  // depth resolution at the target ~ d² / (near · 2^24): under 2 mm from 120 m
  const d = 120;
  expect((d * d) / (nearPlane(d) * 2 ** 24)).toBeLessThan(0.002);
});
