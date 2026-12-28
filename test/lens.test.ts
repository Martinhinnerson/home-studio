// The lens (#832): what is remembered, and the camera that keeps the size of what it looks at.
import { expect, test } from 'bun:test';
import { underLens, near, CameraHistory, type Viewpoint } from '../src/app/camera-history.ts';
import { lensChoice, LENSES, lensesFrom, lensWord, relens } from '../src/app/lens-logic.ts';
import type { ViewCamera } from '../src/viewer/contract.ts';
import { cameraFov, CAMERA, lensDistance, lensFov } from '../src/viewer/profiles.ts';

const height = (d: number, fov: number) => 2 * d * Math.tan((fov * Math.PI) / 360);      // what is seen at a distance
const away = (c: ViewCamera) => Math.hypot(...c.position.map((v, i) => v - c.target[i]!));

test('the stored lens: strange values are the normal one, the rest is kept within what the slider has', () => {
  for (const s of [null, '', 'x', 'null', '[]', '{"orbit":"40"}', '{"orbit":null}']) expect(lensesFrom(s)).toEqual({ orbit: 25, walk: 72 });
  expect(lensesFrom('{"orbit":60,"walk":95}')).toEqual({ orbit: 60, walk: 95 });
  expect(lensesFrom('{"orbit":1,"walk":170}')).toEqual({ orbit: LENSES.orbit.min, walk: LENSES.walk.max });
  expect(lensChoice(lensesFrom(null))).toEqual({ orbit: null, walk: null });
  expect(lensChoice({ orbit: 60, walk: 72 })).toEqual({ orbit: 60, walk: null });
  expect([lensWord('orbit', 25), lensWord('orbit', 20), lensWord('orbit', 26), lensWord('walk', 72), lensWord('walk', 60)]).toEqual(['Normal|lens', 'Close|lens', 'Wide|lens', 'Normal|lens', 'Close|lens']);
});

test('another lens looks the same way from where the target keeps its size; the plan has none', () => {
  const c: ViewCamera = { position: [10, -8, 12], target: [2, 1, 0], fov: 25 };
  for (const fov of [15, 40, 75]) {
    const to = relens(c, fov);
    expect(to.target).toEqual(c.target);
    expect(height(away(to), fov)).toBeCloseTo(height(away(c), 25), 9);
    expect((to.position[0] - 2) / (to.position[1] - 1)).toBeCloseTo(8 / -9, 9);
    const back = relens(to, 25).position;
    back.forEach((v, i) => expect(v).toBeCloseTo(c.position[i]!, 9));
  }
  const plan: ViewCamera = { position: [0, 0, 100], target: [0, 0, 0], ortho: 12 };
  expect(relens(plan, 60)).toBe(plan);
});

test('the viewer: no lens or the normal one is as before on every screen, another keeps the size there too', () => {
  for (const aspect of [0.46, 0.75, 1, 1.6, 2.4]) {
    for (const none of [undefined, null, CAMERA.fov]) expect([lensFov(aspect, none), lensDistance(aspect, none)]).toEqual([cameraFov(aspect), 1]);
    for (const lens of [15, 40, 75]) {
      const fov = lensFov(aspect, lens);
      expect(fov > cameraFov(aspect)).toBe(lens > 25);
      expect(fov).toBeLessThanOrEqual(100);
      expect(height(10 * lensDistance(aspect, lens), fov)).toBeCloseTo(height(10, cameraFov(aspect)), 9);
    }
  }
  expect(lensFov(1.6, 60)).toBeCloseTo(60, 9);                 // on a landscape screen the lens is the angle
});

test('camera back: a view seen with the person\'s lens comes back with the lens they have now, a saved view with its own', () => {
  const v = (x: number, fov: number, lens: number): Viewpoint => ({ mode: 'floor', level: 'ground', camera: { position: [x + 5, -5, 8], target: [x, 0, 0], fov }, lens });
  const wide = underLens(v(0, 25, 25), 60);
  expect(wide.camera.fov).toBe(60);
  expect(underLens(v(0, 40, 25), 60).camera.fov).toBe(40);
  expect(near(v(0, 25, 25), wide)).toBe(true);
  const h = new CameraHistory();
  h.settle(v(0, 25, 25));
  h.settle(wide);                                              // only the lens was changed: no step to go back
  expect(h.back).toBe(0);
});
