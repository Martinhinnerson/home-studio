// The schema accepts the viewer's item keys (role, upper, shell, ceiling, stretch, greens, lamp) on furniture.
import { describe, expect, test } from 'bun:test';
import { validate } from '../src/core/index.ts';

const house = (item: Record<string, unknown>, list: 'furniture' | 'devices' = 'furniture') => ({
  house: 'T',
  floors: [{ id: 'ground', z: 0, walls: [], [list]: [item] }],
});

describe('schema: viewer item keys', () => {
  test('accepts a furniture item that uses all of them', () => {
    const item = {
      type: 'bush', at: [1, 2], r: 0.5, shape: 'clump', greens: ['leaves', 'leaves_light'],
      role: 'stairs', upper: 1, shell: true, ceiling: true, stretch: 0.9, lamp: 'light.hall',
    };
    expect(validate(house(item))).toEqual([]);
  });

  test('accepts lamp as paint, upper 2, and upper false (a kitchen option)', () => {
    expect(validate(house({ type: 'lamppost', at: [1, 1], lamp: 'porcelain', upper: 2 }))).toEqual([]);
    expect(validate(house({ type: 'lamppost', at: [1, 1], lamp: '#eeeeee' }))).toEqual([]);
    expect(validate(house({ type: 'kitchen', at: [1, 1], upper: false }))).toEqual([]);
  });

  test('accepts the same keys on devices', () => {
    const item = { type: 'tv', at: [1, 2], entity: 'media_player.tv', role: 'window', upper: 2, stretch: 1, lamp: 'light.tv' };
    expect(validate(house(item, 'devices'))).toEqual([]);
  });

  test('accepts legacy binary shell flags but rejects arbitrary numbers and strings', () => {
    for (const shell of [true, false, 1, 0]) {
      expect(validate(house({ type: 'bush', at: [1, 2], shell }))).toEqual([]);
    }
    for (const shell of [2, '1']) {
      expect(validate(house({ type: 'bush', at: [1, 2], shell })).length).toBeGreaterThan(0);
    }
  });

  test('rejects values of the wrong type', () => {
    expect(validate(house({ type: 'bush', at: [1, 2], upper: 3 })).length).toBeGreaterThan(0);
    expect(validate(house({ type: 'bush', at: [1, 2], greens: 'leaves' })).length).toBeGreaterThan(0);
    expect(validate(house({ type: 'bush', at: [1, 2], stretch: 'tall' })).length).toBeGreaterThan(0);
  });
});
