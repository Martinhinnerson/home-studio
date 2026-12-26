// The neighbours' massing and fade (#691): src/viewer/neighbours.ts and the height rules in src/core/geo.ts.
import { describe, expect, test } from 'bun:test';
import { fadeDistance, gableRect, neighbourAlpha, neighbourHeight, neighbourMassing, plotRing, ringDistance, NEIGHBOUR_FADE, type P2 } from '../src/viewer/neighbours.ts';
import { contextHeight } from '../src/core/geo.ts';

const box = (x: number, y: number, w: number, d: number): P2[] => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];

describe('fade by distance', () => {
  test('whole near the plot, nothing at the fade distance, falling in between', () => {
    expect(NEIGHBOUR_FADE).toBe(150);
    expect(neighbourAlpha(0)).toBe(1);
    expect(neighbourAlpha(30)).toBe(1);                 // a fifth of 150 m
    expect(neighbourAlpha(150)).toBe(0);
    expect(neighbourAlpha(400)).toBe(0);
    expect(neighbourAlpha(90)).toBeCloseTo(0.5, 5);     // halfway between 30 and 150
    let last = 1;
    for (let d = 30; d <= 150; d += 10) { const a = neighbourAlpha(d); expect(a).toBeLessThanOrEqual(last); last = a; }
  });
  test('a configured distance', () => {
    expect(neighbourAlpha(50, 50)).toBe(0);
    expect(neighbourAlpha(10, 50)).toBe(1);
    expect(neighbourAlpha(30, 50)).toBeGreaterThan(0);
    expect(neighbourAlpha(30, 0)).toBe(neighbourAlpha(30));   // not a distance: the default
    expect(fadeDistance(undefined)).toBe(150);
    expect(fadeDistance('80')).toBe(80);
    expect(fadeDistance(5)).toBe(20);
    expect(fadeDistance(5000)).toBe(1000);
  });
  test('distance from the plot outline', () => {
    const plot = box(0, 0, 20, 20);
    expect(ringDistance(box(30, 0, 10, 10), plot)).toBeCloseTo(10, 6);
    expect(ringDistance(box(15, 15, 10, 10), plot)).toBe(0);            // overlapping
    expect(ringDistance(box(30, 30, 5, 5), plot)).toBeCloseTo(Math.hypot(10, 10), 6);
    expect(plotRing({ plot: [0, 0, 20, 10] })).toEqual([[0, 0], [20, 0], [20, 10], [0, 10]]);
    expect(plotRing({ parcel: [[0, 0], [5, 0], [0, 5]], plot: [0, 0, 1, 1] })).toEqual([[0, 0], [5, 0], [0, 5]]);
    expect(plotRing({ footprint: [1, 2, 3, 4] })).toEqual([[1, 2], [3, 2], [3, 4], [1, 4]]);
  });
});

describe('height rules', () => {
  test('height, else levels x 2.8 m + 1 m, else 6 m', () => {
    expect(contextHeight({ height: '7.5' })).toBe(7.5);
    expect(contextHeight({ height: '9', 'building:levels': '5' })).toBe(9);
    expect(contextHeight({ 'building:levels': '2' })).toBeCloseTo(6.6, 6);
    expect(contextHeight({ levels: 3 })).toBeCloseTo(9.4, 6);
    expect(contextHeight({})).toBe(6);
    expect(contextHeight({ height: 'tall' })).toBe(6);
    expect(contextHeight({ height: '900' })).toBe(200);
    expect(neighbourHeight(undefined)).toBe(6);
    expect(neighbourHeight(12)).toBe(12);
  });
});

describe('massing', () => {
  const top = (xs: number[]) => Math.max(...xs.filter((_, i) => i % 3 === 2));
  test('a rectangle gets a gable along its longer side', () => {
    const g = gableRect(box(0, 0, 12, 8))!;
    expect(g.hl).toBeCloseTo(6); expect(g.hw).toBeCloseTo(4);
    expect(Math.abs(g.u[0])).toBeCloseTo(1);
    const m = neighbourMassing(box(0, 0, 12, 8), 7);
    expect(m.gable).toBe(true);
    expect(top(m.roof)).toBeCloseTo(7);
    // the ridge runs along x at y = 4
    const ridge = [];
    for (let i = 0; i < m.roof.length; i += 3) if (Math.abs(m.roof[i + 2] - 7) < 1e-9) ridge.push(m.roof[i + 1]);
    expect(ridge.every((y) => Math.abs(y - 4) < 1e-9)).toBe(true);
    expect(m.walls.length % 9).toBe(0);
  });
  test('an L shape or a low building is flat', () => {
    const L: P2[] = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
    expect(gableRect(L)).toBeNull();
    const m = neighbourMassing(L, 8);
    expect(m.gable).toBe(false);
    expect(top(m.roof)).toBe(8);
    expect(m.roof.length / 9).toBe(4);                  // six corners: four triangles
    expect(neighbourMassing(box(0, 0, 10, 8), 2.6).gable).toBe(false);
  });
});
