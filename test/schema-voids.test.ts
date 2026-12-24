// The schema accepts floors[].voids (#510), so `check --strict` takes a file that uses them.
import { describe, expect, test } from 'bun:test';
import { validate } from '../src/core/index.ts';

const house = (voids: unknown) => ({ house: 'T', floors: [{ id: 'ground', z: 0, walls: [], voids }] });

describe('schema: voids', () => {
  test('accepts a rect void, a points hatch and guard', () => {
    expect(validate(house([
      { id: 'gallery', name: 'Gallery', rect: [1, 1, 4, 3.5] },
      { kind: 'hatch', points: [[6, 4], [7, 4], [7, 4.7], [6, 4.7]], guard: false },
    ]))).toEqual([]);
  });
  test('rejects a bad kind, an unknown key and a void without a shape', () => {
    expect(validate(house([{ rect: [0, 0, 1, 1], kind: 'pit' }])).length).toBeGreaterThan(0);
    expect(validate(house([{ rect: [0, 0, 1, 1], colour: 'red' }])).length).toBeGreaterThan(0);
    expect(validate(house([{ id: 'x' }])).length).toBeGreaterThan(0);
  });
});
