import { expect, test } from 'bun:test';
import { CAMERA, PROFILES, cameraFov, firstFramesVerdict, fitCaps, frameBox, orbitPosition, pixelRatioFor, profileName, stepDown } from '../src/viewer/profiles.ts';

test('old quality names are aliases of profiles; auto and junk are not profiles', () => {
  expect(profileName('low')).toBe('draft');
  expect(profileName('high')).toBe('studio');
  expect(profileName('Medium')).toBe('studio');
  expect(profileName('presentation')).toBe('presentation');
  expect(profileName('auto')).toBeNull();
  expect(profileName(3)).toBeNull();
});

test('profiles get better from draft to presentation and step down one at a time', () => {
  const [d, s, p] = [PROFILES.draft, PROFILES.studio, PROFILES.presentation];
  expect(d.shadows).toBe('off');
  expect(d.ssao || d.environment || d.antialias).toBe(false);
  expect(d.fixedPixelRatio && d.deterministic).toBe(true);
  expect(s.shadowMapSize).toBeLessThan(p.shadowMapSize);
  expect(s.pixelBudget).toBeLessThan(p.pixelBudget);
  expect(stepDown('presentation')).toBe('studio');
  expect(stepDown('studio')).toBe('draft');
  expect(stepDown('draft')).toBe('draft');
});

test('a GPU without what a profile needs steps down and says why', () => {
  expect(fitCaps('presentation', { maxTextureSize: 16384, floatTargets: true })).toEqual({ profile: 'presentation', requested: 'presentation', reason: null });
  const small = fitCaps('presentation', { maxTextureSize: 2048, floatTargets: true });
  expect(small.profile).toBe('studio');
  expect(small.reason).toContain('shadow map 4096');
  const noFloat = fitCaps('presentation', { maxTextureSize: 2048, floatTargets: false });
  expect(noFloat.profile).toBe('draft');
  expect(noFloat.reason).toContain('SSAO');
});

test('slow first frames step down; draft never does', () => {
  expect(firstFramesVerdict('studio', 16)).toBeNull();
  expect(firstFramesVerdict('studio', 40)).toBeNull();
  expect(firstFramesVerdict('studio', 60)).toContain('budget');
  expect(firstFramesVerdict('draft', 500)).toBeNull();
});

test('draft draws at a fixed pixel ratio; others follow the screen within their pixel budget', () => {
  expect(pixelRatioFor(PROFILES.draft, 3, 800, 600)).toBe(1);
  expect(pixelRatioFor(PROFILES.studio, 2, 800, 600)).toBe(2);
  expect(pixelRatioFor(PROFILES.studio, 2, 2560, 1440)).toBeCloseTo(Math.sqrt(4e6 / (2560 * 1440)));
  expect(pixelRatioFor(PROFILES.presentation, 2, 2560, 1440)).toBeCloseTo(Math.sqrt(8e6 / (2560 * 1440)));
});

test('one camera spec frames the same everywhere: the box just fits', () => {
  expect(cameraFov(16 / 9)).toBe(CAMERA.fov);
  expect(cameraFov(0.4)).toBeGreaterThan(CAMERA.fov);
  const min = [-6, -4, 0], max = [6, 4, 7], aspect = 4 / 3;
  const c = frameBox(min, max, aspect, { margin: 0 });
  expect(c.target).toEqual([0, 0, 3.5]);
  // project every corner with the same camera: all inside, at least one on the edge
  const eye = orbitPosition(c), fwd = c.target.map((v, i) => v - eye[i]!), f = Math.hypot(...fwd);
  const back = fwd.map((v) => -v / f), right = [-back[1]!, back[0]!, 0].map((v, _, a) => v / Math.hypot(...a));
  const up = [back[1]! * right[2]! - back[2]! * right[1]!, back[2]! * right[0]! - back[0]! * right[2]!, back[0]! * right[1]! - back[1]! * right[0]!];
  const tan = Math.tan((cameraFov(aspect) * Math.PI) / 360);
  let edge = 0;
  for (const x of [min[0]!, max[0]!]) for (const y of [min[1]!, max[1]!]) for (const z of [min[2]!, max[2]!]) {
    const d = [x - eye[0]!, y - eye[1]!, z - eye[2]!], depth = -(d[0]! * back[0]! + d[1]! * back[1]! + d[2]! * back[2]!);
    const sx = (d[0]! * right[0]! + d[1]! * right[1]!) / (depth * tan * aspect), sy = (d[0]! * up[0]! + d[1]! * up[1]! + d[2]! * up[2]!) / (depth * tan);
    expect(Math.abs(sx)).toBeLessThanOrEqual(1 + 1e-9);
    expect(Math.abs(sy)).toBeLessThanOrEqual(1 + 1e-9);
    edge = Math.max(edge, Math.abs(sx), Math.abs(sy));
  }
  expect(edge).toBeCloseTo(1, 6);
});
