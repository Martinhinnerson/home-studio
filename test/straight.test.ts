// #849: Shift draws straight lines and makes the edges beside a dragged point straight (src/app/straight.ts).
import { describe, expect, test } from 'bun:test';
import { neighboursOf, straightCorner, straightFrom } from '../src/app/straight.ts';
import type { P } from '../src/app/snap.ts';

const near = (p: P, q: P) => { expect(p[0]).toBeCloseTo(q[0], 3); expect(p[1]).toBeCloseTo(q[1], 3); };

describe('the next point', () => {
  test('along x or y, keeping its own coordinate', () => {
    expect(straightFrom([1, 1], [4.13, 1.4], null, 0.1)).toEqual([4.13, 1]);
    expect(straightFrom([1, 1], [0.8, -3], null, 0.1)).toEqual([1, -3]);
  });
  test('at 45 degrees, on the grid both ways', () => {
    expect(straightFrom([1, 1], [3, 3.3], null, 0.1)).toEqual([3.2, 3.2]);      // half of (2 + 2.3) is 2.15
    expect(straightFrom([1, 1], [3, -0.8], null, 0.1)).toEqual([2.9, -0.9]);
    expect(straightFrom([1, 1], [-1, 3], null, 0.1)).toEqual([-1, 3]);
  });
  test('in line with and square to the edge before it', () => {
    const before: P = [0, 0], a: P = [4, 1];          // about 14 degrees
    near(straightFrom(a, [8, 2.05], before), [8.012, 2.003]);
    const q = straightFrom(a, [3.3, 4], before);
    expect((q[0] - a[0]) * 4 + (q[1] - a[1]) * 1).toBeCloseTo(0, 2);
    // the length goes in steps of the grid
    const s = straightFrom(a, [3.3, 4], before, 0.5);
    expect(Math.hypot(s[0] - 4, s[1] - 1)).toBeCloseTo(3, 2);
  });
  test('an edge that is all but level counts as level', () => {
    expect(straightFrom([4, 0.001], [8, 0.2], [0, 0])).toEqual([8, 0.001]);
  });
  test('no direction yet: it stays', () => expect(straightFrom([1, 1], [1, 1])).toEqual([1, 1]));
});

describe('a dragged corner', () => {
  const box: P[] = [[0, 0], [4, 0], [4.4, 3.2], [0, 3]];
  test('goes to the square corner both edges can have', () => {
    expect(straightCorner([4.2, 3.1], neighboursOf(box, 2, true), 0.4)).toEqual({ p: [4, 3], held: [[4, 0], [0, 3]] });
  });
  test('further away one edge stays straight, the nearer one', () => {
    expect(straightCorner([6, 3.2], neighboursOf(box, 2, true), 0.4)).toEqual({ p: [6, 3], held: [[0, 3]] });
  });
  test('a square corner turned with its shape', () => {
    // a square turned 30 degrees with one corner pulled off
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), at = (x: number, y: number): P => [x * c - y * s, x * s + y * c];
    const pts = [at(0, 0), at(4, 0), at(4.2, 4.1), at(0, 4)];
    near(straightCorner(pts[2]!, neighboursOf(pts, 2, true), 0.5).p, at(4, 4));
  });
  test('a kink goes onto the line between its neighbours', () => {
    const line: P[] = [[0, 0], [2, 1.1], [6, 1.5]];
    const r = straightCorner(line[1]!, neighboursOf(line, 1, false), 2);
    expect(r.held).toHaveLength(2);
    // with no square corner in reach and the line between them nearest
    const t = straightCorner([3, 0.8], neighboursOf(line, 1, false), 0.4);
    expect(t.p[1]).toBeCloseTo(t.p[0] * 0.25, 2);
  });
  test('the end of a line has one edge', () => {
    const line: P[] = [[0, 0], [4, 0], [7, 0.4]];
    expect(straightCorner([7, 0.4], neighboursOf(line, 2, false), 0.4)).toEqual({ p: [7, 0], held: [[4, 0]] });
    expect(neighboursOf(line, 0, false)).toEqual({ a: null, b: [4, 0], beyondA: null, beyondB: [7, 0.4] });
  });
  test('while drawing, only square corners with the first point pull', () => {
    const n = { a: [4, 3] as P, b: [0, 0] as P, beyondA: [4, 0] as P, beyondB: [4, 0] as P };
    expect(straightCorner([0.2, 3.1], n, 0.5, 0.1, true).p).toEqual([0, 3]);
    expect(straightCorner([1.4, 3.1], n, 0.5, 0.1, true)).toEqual({ p: [1.4, 3], held: [[4, 3]] });
  });
});
