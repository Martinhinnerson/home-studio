// The tour's timing and camera paths (#404), and the views' travel and hold.
import { describe, expect, test } from 'bun:test';
import { clock, fromAbove, MAX_VIDEO_SECONDS, orbitDistance, planTour, tooLong, tourAt, turntableAt, videoName, videoType, type Shot } from '../src/app/film-plan.ts';
import { viewOf } from '../src/core/views.ts';

const at = (x: number, more: Partial<Shot> = {}): Shot => ({ camera: { position: [x, -10, 8], target: [x, 0, 0], fov: 25 }, floor: 'ground', ...more });

describe('tour timing', () => {
  test('holds each view and flies between them with easing', () => {
    const plan = planTour([at(0), at(4)]);
    expect(plan.duration).toBe(1 + 3 + 1);
    expect(tourAt(plan, 0.5).camera.target[0]).toBe(0);
    expect(tourAt(plan, 2.5).camera.target[0]).toBeCloseTo(2);          // halfway there
    expect(tourAt(plan, 1.3).camera.target[0]).toBeLessThan(0.4);       // eased: slow at the start
    expect(tourAt(plan, 99).camera.target[0]).toBe(4);
    expect(tourAt(plan, 99).shot).toBe(1);
  });
  test('its own times, no pause', () => {
    expect(planTour([at(0, { hold: 0 }), at(4, { travel: 1.5, hold: 0 })]).duration).toBe(1.5);
  });
  test('another floor, or travel 0, is cut to and seen for a moment', () => {
    for (const second of [at(4, { floor: 'upper', hold: 0 }), at(4, { travel: 0, hold: 0 })]) {
      const plan = planTour([at(0, { hold: 0 }), second]);
      expect(plan.duration).toBe(2);
      expect(tourAt(plan, 0.99).camera.target[0]).toBe(0);
      expect(tourAt(plan, 1).camera.target[0]).toBe(4);
    }
  });
  test('length limit', () => {
    expect(tooLong(MAX_VIDEO_SECONDS)).toBe('');
    expect(tooLong(150)).toContain('2:30');
    expect(clock(65)).toBe('1:05');
  });
});

describe('camera paths', () => {
  test('a plan view is seen from above at the same height', () => {
    const c = fromAbove({ position: [1, 2, 100], target: [1, 2, 0], ortho: 10 }, 90);
    expect(c.position[2]).toBeCloseTo(5);
    expect(c.position[1]).toBeLessThan(2);                              // a hair south: north stays up
    expect(c.ortho).toBeUndefined();
  });
  test('the turntable goes once round at a constant distance', () => {
    const o = { centre: [1, 2, 3] as [number, number, number], distance: 20, azimuth: 0, elevation: 30, fov: 25 };
    for (const p of [0, 0.25, 0.5, 0.9]) {
      const c = turntableAt(o, p);
      expect(Math.hypot(...c.position.map((v, i) => v - c.target[i]!))).toBeCloseTo(20);
    }
    expect(turntableAt(o, 1).position[0]).toBeCloseTo(turntableAt(o, 0).position[0]);
    expect(turntableAt(o, 0.5).position[1]).toBeLessThan(2);
  });
  test('a bigger house or a narrower picture is seen from further off', () => {
    const d = orbitDistance([0, 0, 0], [10, 8, 5], 25, 16 / 9);
    expect(orbitDistance([0, 0, 0], [20, 16, 5], 25, 16 / 9)).toBeGreaterThan(d);
    expect(orbitDistance([0, 0, 0], [10, 8, 5], 25, 0.6)).toBeGreaterThan(d);
  });
});

test('MP4 where the browser can, else WebM, else none', () => {
  expect(videoType(() => true)).toStartWith('video/mp4');
  expect(videoType((t) => t.startsWith('video/webm'))).toStartWith('video/webm');
  expect(videoType(() => false)).toBeNull();
  expect(videoName('Småhuset 2', 'tour', 'video/mp4;codecs=avc1')).toBe('smahuset-2-tour.mp4');
});

test('a view keeps travel and hold, and refuses bad ones', () => {
  const view = { id: 'a', camera: { position: [0, 0, 1], target: [1, 1, 0] } };
  expect(viewOf({ ...view, travel: 0, hold: 2.5 }, 'view')).toMatchObject({ travel: 0, hold: 2.5 });
  expect(() => viewOf({ ...view, hold: -1 }, 'view')).toThrow('view.hold');
  expect(() => viewOf({ ...view, travel: 'slow' }, 'view')).toThrow('view.travel');
});
