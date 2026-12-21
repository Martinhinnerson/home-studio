// Task #46: a new wall snaps to an existing wall's ends, centre line, faces and perpendicular from it
// before the grid; the grid wins only when nothing else is within reach.
import { describe, expect, test } from 'bun:test';
import { bestSnap, buildSnapContext, endToCentre, snapCandidates, type P, type WallLine } from '../src/app/snap.ts';
import { alongWallFromRay, slideCentre } from '../src/app/tool-logic.ts';

const wl = (src: string, from: P, to: P, thickness = 0.12): WallLine => ({ src, index: 0, from, to, thickness, outer: false });

describe('#46 snapping to an existing wall', () => {
  // the owner's case: an inner wall x = 7 from y 5.5 to 9 (0.12 thick), grid 0.05
  const ctx = buildSnapContext({ walls: [wl('ground.walls[9]', [7, 5.5], [7, 9])], grid: 0.05 });

  test('a point near the centre line snaps to the centre line, not a face or the grid', () => {
    const c = bestSnap([7.012, 6.6], ctx, { tolerance: 0.12 });
    expect(c).toMatchObject({ kind: 'on-wall-line', target: 'ground.walls[9]', point: [7, 6.6] });
  });
  test('zoomed in (small tolerance): anywhere inside the wall body still snaps to the wall', () => {
    for (const x of [6.97, 6.99, 7.02, 7.03, 7.05]) {
      const c = bestSnap([x, 7.2], ctx, { tolerance: 0.02 });
      expect(c?.kind === 'on-wall-line' || c?.kind === 'on-wall-face').toBe(true);
      expect([6.94, 7, 7.06]).toContain(c!.point[0]);
    }
  });
  test('near a face the face wins', () => {
    expect(bestSnap([7.055, 7.2], ctx, { tolerance: 0.05 })).toMatchObject({ kind: 'on-wall-face', point: [7.06, 7.2] });
    expect(bestSnap([6.935, 7.2], ctx, { tolerance: 0.05 })).toMatchObject({ kind: 'on-wall-face', point: [6.94, 7.2] });
  });
  test('the grid wins only when nothing is within reach', () => {
    expect(bestSnap([7.3, 7.21], ctx, { tolerance: 0.05 })).toMatchObject({ kind: 'grid', point: [7.3, 7.2] });
    expect(bestSnap([7.09, 7.21], ctx, { tolerance: 0.05 })).toMatchObject({ kind: 'on-wall-face', point: [7.06, 7.21] });
  });
  test('ends beat the centre line', () => {
    expect(bestSnap([7.01, 8.97], ctx, { tolerance: 0.05 })).toMatchObject({ kind: 'endpoint', point: [7, 9] });
  });
  test('perpendicular from the wall the segment starts on', () => {
    // started on the centre line at (7, 7); the pointer is off to the east, nearly square
    const c = bestSnap([9, 7.04], ctx, { tolerance: 0.06, anchor: [7, 7] });
    expect(c).toMatchObject({ kind: 'perpendicular', point: [9, 7] });
    // a slanted wall: the normal through the anchor
    const s = buildSnapContext({ walls: [wl('s', [0, 0], [4, 4])] });
    const q = bestSnap([0.03, 4.0], s, { tolerance: 0.1, anchor: [2, 2] });
    expect(q?.kind).toBe('perpendicular');
    expect(q!.point[0] + q!.point[1]).toBeCloseTo(4, 6);   // on the normal x + y = 4 through (2, 2)
    expect(q!.point[0]).toBeCloseTo(0.015, 6);
  });
  test('perpendicular meeting another wall lands on that wall', () => {
    const two = buildSnapContext({ walls: [wl('a', [0, 0], [0, 4]), wl('b', [3, 0], [3, 4])] });
    const c = bestSnap([2.98, 2.04], two, { tolerance: 0.06, anchor: [0, 2] });
    expect(c).toMatchObject({ kind: 'intersection', point: [3, 2] });
  });
});

describe('#49 sliding an opening', () => {
  const w = { from: [0, 0] as P, to: [6, 0] as P };
  test('a pointer ray (two points on it at two heights) meets the wall line', () => {
    // looking north and down: the ray passes over y = 0 at x = 2
    expect(alongWallFromRay([2, -1], [2, 1], w)).toBeCloseTo(2, 9);
    // straight down (plan): the point itself
    expect(alongWallFromRay([3.2, 0.4], [3.2, 0.4], w)).toBeCloseTo(3.2, 9);
    // the ray runs along the wall: the first point projected
    expect(alongWallFromRay([1, 0.2], [4, 0.2], w)).toBeCloseTo(1, 9);
  });
  test('the centre keeps the opening on its wall and its near edge on the grid', () => {
    expect(slideCentre(6, 0.9, 2.02, 0.05, false)).toBeCloseTo(2.0, 9);
    expect(slideCentre(6, 0.9, 0.1, 0.05, false)).toBeCloseTo(0.45, 9);
    expect(slideCentre(6, 0.9, 5.9, 0.05, false)).toBeCloseTo(5.55, 9);
    expect(slideCentre(6, 0.9, 2.023, 0.05, true)).toBeCloseTo(2.023, 9);
  });
});

describe('#46 a wall drawn from a face joins the wall', () => {
  const walls = [wl('w', [7, 5.5], [7, 9])];
  test('square from a face: to the centre line', () => {
    expect(endToCentre([7.06, 7], [9, 7], walls)).toEqual([7, 7]);
    expect(endToCentre([6.94, 7.2], [5, 7.3], walls)).toEqual([7, 7.2]);
  });
  test('along the wall: the face stays (flush beside it)', () => {
    expect(endToCentre([7.06, 6], [7.06, 8], walls)).toEqual([7.06, 6]);
  });
  test('not on a face: unchanged', () => {
    expect(endToCentre([7.2, 7], [9, 7], walls)).toEqual([7.2, 7]);
  });
});
