import { expect, test } from 'bun:test';
import { anyApprox, blockBox, commonBox, compactText, corners, itemBox, sizeText, stairBox, turned, type Box } from '../src/app/size-box.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';
import type { Item } from '../src/core/spec.ts';

const item = (o: Record<string, unknown>) => ({ uid: 'a', src: 'ground.furniture[0]', type: 'box', at: [2, 3], ...o }) as Item;
const measured = { w: 0.7, d: 0.6, h: 0.9, z0: 0.1, at: [2, 3] as [number, number] };
const round = (p: number[][]) => p.map((q) => q.map((v) => Math.round(v * 1000) / 1000 + 0));

test('a size in the file is exact and wins over the model', () => {
  const b = itemBox(item({ size: [2.2, 0.9, 0.8], rot: 30, z: 0.2 }), 2.8, null)!;
  expect([b.w, b.d, b.h, b.rot]).toEqual([2.2, 0.9, 0.8, 30]);
  expect(b.z0).toBeCloseTo(3);
  expect(anyApprox(b)).toBe(false);
  expect(itemBox(item({ size: [2.2, 0.9, 0.8] }), 0, measured)!.w).toBe(2.2);
});

test('what the file does not say comes from the model, else the catalogue, and is marked', () => {
  const nominal = itemBox(item({ type: 'sofa' }), 0, null)!;
  expect(nominal.approx).toEqual({ w: true, d: true, h: true });
  expect(nominal.w).toBeGreaterThan(1);
  const drawn = itemBox(item({ type: 'sofa' }), 0, measured)!;
  expect([drawn.w, drawn.d, drawn.h, drawn.z0]).toEqual([0.7, 0.6, 0.9, 0.1]);
  const half = itemBox(item({ size: [1, 0.5] }), 0, measured)!;
  expect(half.approx).toEqual({ w: false, d: false, h: true });
  expect(itemBox(item({ type: 'cylinder', r: 0.3, h: 1.1 }), 0, null)).toMatchObject({ w: 0.6, d: 0.6, h: 1.1, approx: { w: false, h: false } });
  // a thing with no body tells nothing
  expect(itemBox(item({ type: 'thermostat' }), 0, null)).toBe(null);
  expect(itemBox(item({ type: 'lamp', kind: 'floor' }), 0, null)).toMatchObject({ w: 0.35, h: 1.6, approx: { w: true, h: true } });
});

test('a turned thing keeps its own width and depth', () => {
  const b = itemBox(item({ size: [2, 1, 1], rot: 90 }), 0, null)!;
  expect(round(corners(b))).toEqual([[2.5, 2], [2.5, 4], [1.5, 4], [1.5, 2]]);
  expect(turned(b)).toBe(false);
  expect(turned({ ...b, rot: 45 })).toBe(true);
});

test('the box round several follows the house, an estimate when one is turned', () => {
  const a = itemBox(item({ at: [0, 0], size: [1, 1, 1] }), 0, null)!, b = itemBox(item({ at: [3, 0], size: [2, 1, 2] }), 0, null)!;
  const both = commonBox([a, b]);
  expect([both.w, both.d, both.h]).toEqual([4.5, 1, 2]);
  expect(anyApprox(both)).toBe(false);
  expect(anyApprox(commonBox([a, { ...b, rot: 30 }]))).toBe(true);
  expect(commonBox([a, { ...b, h: null }]).h).toBe(null);
});

test('a stair is measured across and along the way up', () => {
  const s = stairBox({ rect: [1, 1, 2, 4], up: 'n', src: 'ground.stairs[0]' }, 0, 2.5);
  expect([s.w, s.d, s.approx.h]).toEqual([1, 3, true]);
  expect(s.h).toBeCloseTo(2.7);
  const east = stairBox({ rect: [1, 1, 4, 2], up: 'e', rise: 2.6, src: 'x' }, 0, 2.5);
  expect([east.w, east.d, east.h, east.approx.h]).toEqual([1, 3, 2.6, false]);
});

test('a block is measured along its own edges', () => {
  const rect = blockBox({ points: [[0, 0], [2, 0], [2, 1], [0, 1]], height: null, material: 'wall', src: 'x' }, 0, 2.5);
  expect([rect.w, rect.h, rect.rot]).toEqual([2, 2.5, 180]);
  expect(rect.d).toBeCloseTo(1);
  const c = Math.SQRT1_2;
  const skew = blockBox({ points: [[0, 0], [2 * c, 2 * c], [c, 3 * c], [-c, c]], height: 1, material: 'wall', src: 'x' }, 0, 2.5);
  // the side facing most nearly down the plan (south-west here) is the front, one metre of it
  expect(skew.w).toBeCloseTo(1);
  expect(skew.d).toBeCloseTo(2);
  expect(round(corners(skew)).sort()).toEqual(round([[0, 0], [2 * c, 2 * c], [c, 3 * c], [-c, c]]).sort());
});

test('the words follow the units', () => {
  const b: Box = { at: [0, 0], w: 2.2, d: 0.9, rot: 0, z0: 0, h: 0.8, approx: { w: false, d: false, h: false } };
  expect(compactText(b)).toBe('2.20 × 0.90 × 0.80 m');
  expect(compactText({ ...b, approx: { ...b.approx, h: true } })).toBe('≈ 2.20 × 0.90 × 0.80 m');
  expect(sizeText(2.2, true)).toBe('≈ 2.20 m');
  setDisplayUnits('cm');
  try { expect(compactText(b)).toBe('220 cm × 90 cm × 80 cm'); } finally { setDisplayUnits('m'); }
});
