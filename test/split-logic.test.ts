import { expect, test } from 'bun:test';
import { clampShare, DEFAULT_SHARE, keyShare, layerOf, MAX_SHARE, MIN_SHARE, paneUsed, pointerShare } from '../src/app/split-logic.ts';

test('the divider share stays in bounds and anything else is the default', () => {
  expect(clampShare(null)).toBe(DEFAULT_SHARE);
  expect(clampShare('')).toBe(DEFAULT_SHARE);
  expect(clampShare('nonsense')).toBe(DEFAULT_SHARE);
  expect(clampShare('0.62')).toBe(0.62);
  expect(clampShare(0)).toBe(MIN_SHARE);
  expect(clampShare(7)).toBe(MAX_SHARE);
});

test('the divider keys', () => {
  expect(keyShare('ArrowLeft', false, 0.5)).toBe(0.48);
  expect(keyShare('ArrowRight', true, 0.5)).toBe(0.6);
  expect(keyShare('ArrowRight', true, 0.74)).toBe(MAX_SHARE);
  expect(keyShare('Home', false, 0.5)).toBe(MIN_SHARE);
  expect(keyShare('End', false, 0.5)).toBe(MAX_SHARE);
  expect(keyShare('Enter', false, 0.3)).toBe(DEFAULT_SHARE);
  expect(keyShare('a', false, 0.5)).toBeNull();
});

test('the share under the pointer', () => {
  expect(pointerShare(600, 100, 1000)).toBe(0.5);
  expect(pointerShare(0, 100, 1000)).toBe(MIN_SHARE);
  expect(pointerShare(50, 0, 0)).toBe(DEFAULT_SHARE);
});

test('which parts of the model a plan layer hides', () => {
  const devices = new Set(['dev1']);
  expect(layerOf({ role: 'furniture', uid: 'sofa' }, devices)).toBe('items');
  expect(layerOf({ role: 'furniture', uid: 'dev1' }, devices)).toBe('devices');
  expect(layerOf({ role: 'furniture', uid: 'dev1/screen' }, devices)).toBe('devices');
  expect(layerOf({ role: 'lamp' }, devices)).toBe('devices');
  expect(layerOf({ role: 'wall_upper' }, devices)).toBe('walls');
  expect(layerOf({ role: 'window' }, devices)).toBe('openings');
  expect(layerOf({ role: 'stairs' }, devices)).toBe('stairs');
  expect(layerOf({ role: 'ground' }, devices)).toBeNull();
  expect(layerOf({}, devices)).toBeNull();
});

test('the pane used last (#851): the 3D pane, or the plan and its zoom buttons; nothing else chooses', () => {
  const inside = (...of: string[]) => ({ closest: (s: string) => (of.includes(s) ? {} : null) });
  const canvas = inside('#viewport'), zoom = inside('#viewport', '.float', '#nav'), bar = inside('#viewport', '.float');
  const pane = inside('#split-3d'), paneButton = inside('#split-3d', '.float'), divider = inside();
  for (const was of ['plan', '3d'] as const) {
    expect([canvas, zoom, pane, paneButton].map((at) => paneUsed(at, was))).toEqual(['plan', 'plan', '3d', '3d']);
    expect([bar, divider, null].map((at) => paneUsed(at, was))).toEqual([was, was, was]);
  }
});
