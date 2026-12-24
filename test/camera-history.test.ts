import { expect, test } from 'bun:test';
import { CameraHistory, LIMIT, near, type Viewpoint } from '../src/app/camera-history.ts';

const at = (x: number, level = 'ground', mode: 'floor' | 'plan' = 'floor'): Viewpoint => ({ mode, level, camera: { position: [x + 5, -5, 8], target: [x, 0, 0], fov: 45 } });

test('back and forward through the places the view came to rest', () => {
  const h = new CameraHistory();
  h.settle(at(0));
  expect([h.back, h.forward]).toEqual([0, 0]);
  h.settle(at(3));
  h.settle(at(6));
  expect(h.back).toBe(2);
  expect(h.step(-1)!.camera.target[0]).toBe(3);
  expect(h.step(-1)!.camera.target[0]).toBe(0);
  expect(h.step(-1)).toBeNull();
  expect(h.forward).toBe(2);
  expect(h.step(1)!.camera.target[0]).toBe(3);
  h.settle(at(9));                              // a new place ends the way forward
  expect([h.back, h.forward]).toEqual([2, 0]);
});

test('nearly the same view is not stored; another floor or view is', () => {
  const h = new CameraHistory();
  h.settle(at(0));
  h.settle(at(0.01));
  expect(h.back).toBe(0);
  h.settle(at(0.01, 'upper'));
  h.settle(at(0.01, 'upper', 'plan'));
  expect(h.back).toBe(2);
  expect(near(at(0), at(1))).toBe(false);
});

test('only the last ones are kept, and those no longer there are passed over', () => {
  const h = new CameraHistory();
  for (let i = 0; i < LIMIT + 10; i++) h.settle(at(i * 3));
  expect(h.back).toBe(LIMIT);
  h.clear();
  h.settle(at(0));
  h.settle(at(3, 'gone'));
  h.settle(at(6));
  expect(h.step(-1, (v) => v.level !== 'gone')!.camera.target[0]).toBe(0);
});
