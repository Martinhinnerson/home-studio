// F07: snapping a furniture footprint (bestSnap per footprint point), the clearance to the nearest
// wall on each side, a typed clearance, and the turn steps.
import { describe, expect, test } from 'bun:test';
import { buildSnapContext, type P, type WallLine } from '../src/app/snap.ts';
import { clearanceMove, parseClearance, snapFootprint, snapTurn, wallClearances } from '../src/app/tool-item-snap.ts';

const wl = (src: string, from: P, to: P, thickness = 0.2): WallLine => ({ src, index: 0, from, to, thickness, outer: false });
// a 6 x 4 room (centre lines), 0.2 m walls: inner faces at x 0.1 / 5.9, y 0.1 / 3.9
const walls = [wl('s', [0, 0], [6, 0]), wl('e', [6, 0], [6, 4]), wl('n', [6, 4], [0, 4]), wl('w', [0, 4], [0, 0])];
const box = (id: string, at: P, size: [number, number] = [1, 0.6], rot = 0) => ({ id, at, size, rot });

describe('snapFootprint', () => {
  test('an edge goes flush against a wall face, the other axis to the grid', () => {
    const ctx = buildSnapContext({ walls, grid: 0.1 });
    const r = snapFootprint(box('me', [5.35, 2.03]), ctx, { tolerance: 0.1, exclude: ['me'] });
    expect(r.at[0]).toBeCloseTo(5.4, 9);           // right edge at 5.9
    expect(r.at[1]).toBeCloseTo(2.0, 9);           // grid
    expect(r.x?.cand.kind).toBe('on-wall-face');
    expect(r.y).toBeUndefined();
  });

  test('into a corner: both faces', () => {
    const ctx = buildSnapContext({ walls });
    const r = snapFootprint(box('me', [0.63, 0.44]), ctx, { tolerance: 0.1 });
    expect(r.at).toEqual([0.6, 0.4]);
    expect(r.x?.cand.target).toBe('w');
    expect(r.y?.cand.target).toBe('s');
  });

  test('never into the wall: the face on the far side of the wall is ignored', () => {
    const ctx = buildSnapContext({ walls: [wl('mid', [3, 0], [3, 4], 0.2)] });
    // the item's left edge is 0.05 inside the wall body, nearer the far face; it goes to the right face
    const r = snapFootprint(box('me', [3.45, 2]), ctx, { tolerance: 0.2 });
    expect(r.at[0]).toBeCloseTo(3.6, 9);
  });

  test('to another item: corner to corner, centre to centre; walls win', () => {
    const other = box('bed', [3, 2], [2, 1]);
    const ctx = buildSnapContext({ walls, items: [other] });
    // a nightstand beside the bed: its corner near the bed's corner
    const r = snapFootprint(box('me', [4.27, 2.27], [0.5, 0.4]), ctx, { tolerance: 0.1, exclude: ['me'] });
    expect(r.at[0]).toBeCloseTo(4.25, 9);
    expect(r.at[1]).toBeCloseTo(2.3, 9);
    // centre on centre
    const c = snapFootprint(box('me', [3.04, 2.03], [0.3, 0.3]), ctx, { tolerance: 0.1, exclude: ['me'] });
    expect(c.at).toEqual([3, 2]);
    // itself is excluded
    const own = snapFootprint(box('bed', [3.04, 2.03], [2, 1]), ctx, { tolerance: 0.01, exclude: ['bed'] });
    expect(own.at).toEqual([3.04, 2.03]);
  });

  test('turned 90°: the footprint is the turned box', () => {
    const ctx = buildSnapContext({ walls });
    const r = snapFootprint(box('me', [0.37, 2], [1, 0.6], 90), ctx, { tolerance: 0.1 });
    expect(r.at[0]).toBeCloseTo(0.4, 9);           // half depth 0.3 from the face at 0.1
  });

  test('an angled wall: the corner goes onto the face, both axes', () => {
    const ctx = buildSnapContext({ walls: [wl('d', [0, 0], [4, 4], 0.2)] });
    const r = snapFootprint(box('me', [2.45, 2.0], [0.4, 0.4]), ctx, { tolerance: 0.2 });
    // the top-left corner lies on the right face: (x - y)/√2 = 0.1
    const corner: P = [r.at[0] - 0.2, r.at[1] + 0.2];
    expect((corner[0] - corner[1]) / Math.SQRT2).toBeCloseTo(0.1, 6);
  });
});

describe('wallClearances', () => {
  test('the nearest facing wall face on each side', () => {
    const c = wallClearances(box('me', [2, 1.5]), walls);
    const by = Object.fromEntries(c.map((x) => [x.side, +x.d.toFixed(6)]));
    expect(by).toEqual({ e: 3.4, w: 1.4, n: 2.1, s: 1.1 });
    const e = c.find((x) => x.side === 'e')!;
    expect(e.from).toEqual([2.5, 1.5]);
    expect(e.to).toEqual([5.9, 1.5]);
  });

  test('walls that only touch a corner do not count; inner walls in between do', () => {
    const inner = [...walls, wl('i', [4, 0], [4, 1.2]), wl('j', [1, 3], [1, 4])];
    const c = wallClearances(box('me', [2, 1.5]), inner);
    expect(c.find((x) => x.side === 'e')!.d).toBeCloseTo(3.4, 9);      // the stub ends below the item
    const low = wallClearances(box('me', [2, 0.9]), inner);
    expect(low.find((x) => x.side === 'e')!.d).toBeCloseTo(1.4, 9);   // now it faces the stub
  });
});

describe('typed clearance', () => {
  test('parse: a length and an optional side', () => {
    expect(parseClearance('0.5')).toEqual({ d: 0.5 });
    expect(parseClearance('50 cm w')).toEqual({ d: 0.5, side: 'w' });
    expect(parseClearance('1.2 N')).toEqual({ d: 1.2, side: 'n' });
    expect(parseClearance('x')).toHaveProperty('error');
    expect(parseClearance('-1')).toHaveProperty('error');
  });

  test('move so the side is that far from its wall; no side: the nearest', () => {
    const it = box('me', [2, 1.5]);
    expect(clearanceMove(it, walls, { d: 0.5, side: 'w' })).toEqual({ at: [1.1, 1.5], side: 'w' });
    expect(clearanceMove(it, walls, { d: 0 })).toEqual({ at: [2, 0.4], side: 's' });
    expect(clearanceMove(it, [wl('s', [0, 0], [6, 0])], { d: 1, side: 'e' })).toHaveProperty('error');
  });
});

test('snapTurn: 15° steps unless free', () => {
  expect(snapTurn(22, false)).toBe(15);
  expect(snapTurn(23, false)).toBe(30);
  expect(snapTurn(-8, false)).toBe(-15);
  expect(snapTurn(22.4, true)).toBe(22.4);
});
