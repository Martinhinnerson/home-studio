// Dragging a side of a thing or a jamb of an opening (#218): the other side stays where it is.
import { describe, expect, test } from 'bun:test';
import { facing, jambWidth, newExtent, resized, type Box3, type Side } from '../src/app/size-drag.ts';

const box = (rot: number): Box3 => ({ at: [2, 3], w: 2, d: 1, h: 0.8, rot });
const OTHER: Record<string, Side> = { left: 'right', right: 'left', front: 'back', back: 'front' };
const side = (b: Box3, s: Side) => { const f = facing(b.rot, s), l = (s === 'left' || s === 'right' ? b.w : b.d) / 2; return [b.at[0] + f[0] * l, b.at[1] + f[1] * l]; };

describe('furniture', () => {
  test('the opposite side stays, whatever the turn', () => {
    for (const rot of [0, 90, 180, -90, 30]) for (const s of ['left', 'right', 'front', 'back'] as Side[]) {
      const b = box(rot), r = resized(b, b.at, s, 1.6), after = { ...b, w: r.size[0]!, d: r.size[1]!, at: r.at };
      const was = side(b, OTHER[s]!), now = side(after, OTHER[s]!);
      expect(now[0]).toBeCloseTo(was[0]!, 2);
      expect(now[1]).toBeCloseTo(was[1]!, 2);
      expect(r.size[2]).toBe(0.8);
    }
  });
  test('the top changes only the height; an unknown height stays unwritten; a round table keeps its middle', () => {
    expect(resized(box(30), [2, 3], 'top', 1.1)).toEqual({ size: [2, 1, 1.1], at: [2, 3] });
    expect(resized({ ...box(0), h: null }, [2, 3], 'right', 3).size).toEqual([3, 1]);
    expect(resized({ ...box(0), d: 2 }, [2, 3], 'left', 1.2, true)).toEqual({ size: [1.2, 1.2, 0.8], at: [2, 3] });
  });
  test('on the grid, against a wall near by, never to nothing', () => {
    expect(newExtent(box(0), 'right', 0.13, { step: 0.05 })).toBe(2.15);
    expect(newExtent(box(0), 'right', 0.13, { step: 0.05, gap: 0.17, reach: 0.06 })).toBe(2.17);
    expect(newExtent(box(0), 'right', 0.13, { step: 0.05, gap: 0.4, reach: 0.06 })).toBe(2.15);
    expect(newExtent(box(0), 'front', -4)).toBe(0.05);
  });
});

test('a jamb goes to the grid along the wall and stays on it', () => {
  expect(jambWidth(1.02, 1, 'end', 2.33, 0.05, 6)).toBe(1.33);
  expect(jambWidth(1, 1, 'start', 0.62, 0.05, 6)).toBe(1.4);
  expect(jambWidth(1, 1, 'start', -3, 0.05, 6)).toBe(2);
  expect(jambWidth(1, 1, 'end', 9, 0.05, 6)).toBe(5);
  expect(jambWidth(1, 1, 'end', 0.2, 0.05, 6)).toBe(0.3);
});
