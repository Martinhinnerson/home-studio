import { describe, expect, test } from 'bun:test';
import { clampWidth, keyWidth, MAX_WIDTH, MIN_CANVAS, MIN_WIDTH, readLayout } from '../src/app/panel-layout.ts';

describe('the side panel\'s layout (#348, #336)', () => {
  test('a wrong or old stored value is ignored', () => {
    for (const raw of [null, '', 'nonsense', 'null', '7', '"x"', '[]', '{"width":"400"}', '{"width":-1,"open":[true]}', '{"width":null,"open":{"a":1}}']) {
      expect(readLayout(raw)).toEqual({ width: null, open: {} });
    }
    expect(readLayout('{"width":400,"open":{"advanced":true,"x":"yes"},"later":1}')).toEqual({ width: 400, open: { advanced: true } });
  });
  test('the width is clamped, and the canvas keeps its share', () => {
    expect(clampWidth(400, 1216)).toEqual({ width: 400, max: MAX_WIDTH });
    expect(clampWidth(5000, 2000).width).toBe(MAX_WIDTH);
    expect(clampWidth(10, 2000).width).toBe(MIN_WIDTH);
    expect(clampWidth(640, 900)).toEqual({ width: 900 - MIN_CANVAS, max: 900 - MIN_CANVAS });
    expect(clampWidth(640, 400)).toEqual({ width: MIN_WIDTH, max: MIN_WIDTH });     // no room for both
  });
  test('the divider\'s keys', () => {
    expect(keyWidth('ArrowLeft', false, 320, 640)).toBe(336);
    expect(keyWidth('ArrowRight', true, 320, 640)).toBe(MIN_WIDTH);
    expect(keyWidth('Home', false, 320, 640)).toBe(MIN_WIDTH);
    expect(keyWidth('End', false, 320, 600)).toBe(600);
    expect(keyWidth('Enter', false, 320, 640)).toBe('reset');
    expect(keyWidth('a', false, 320, 640)).toBeNull();
  });
});
