// The terrain tools' pure parts (#154): the slope helper's maths and picking a terrain control.
import { describe, expect, test } from 'bun:test';
import { cornersSlope, hitSrc, isTerrainPath, plotCorners, slopeCorners, terrainPick, terrainShape } from '../src/app/terrain-edit.ts';
import type { Rect } from '../src/core/spec.ts';

const plot: Rect = [-10, -5, 20, 15];        // 30 m east-west, 20 m north-south

describe('slopeCorners', () => {
  test('falls towards the south: the south corners low, the north ones high, level at the centre', () => {
    const [sw, se, ne, nw] = slopeCorners(plot, 2, 's');
    expect(sw).toBe(-1); expect(se).toBe(-1); expect(ne).toBe(1); expect(nw).toBe(1);
  });
  test('the fall is across the plot in each direction', () => {
    for (const dir of ['n', 'e', 's', 'w'] as const) {
      const c = slopeCorners(plot, 3, dir);
      expect(Math.max(...c) - Math.min(...c)).toBeCloseTo(3, 6);
    }
    expect(slopeCorners(plot, 3, 'e')).toEqual([1.5, -1.5, -1.5, 1.5]);
    expect(slopeCorners(plot, 3, 'w')).toEqual([-1.5, 1.5, 1.5, -1.5]);
    expect(slopeCorners(plot, 3, 'n')).toEqual([1.5, 1.5, -1.5, -1.5]);
  });
  test('level with the garden at the anchor (the house)', () => {
    // anchor at the south edge: the south corners stay at 0, the north ones rise by the whole fall
    expect(slopeCorners(plot, 2, 's', [0, -5])).toEqual([0, 0, 2, 2]);
    // a plane through the corners: the height at the anchor is 0
    const a: [number, number] = [4, 3], c = slopeCorners(plot, 1.2, 'e', a);
    const u = (a[0] - plot[0]) / (plot[2] - plot[0]), v = (a[1] - plot[1]) / (plot[3] - plot[1]);
    const at = (c[0] * (1 - u) + c[1] * u) * (1 - v) + (c[3] * (1 - u) + c[2] * u) * v;
    expect(at).toBeCloseTo(0, 2);
  });
  test('a negative fall rises towards the side; zero is level', () => {
    expect(slopeCorners(plot, -2, 's')).toEqual([1, 1, -1, -1]);
    expect(slopeCorners(plot, 0, 'n')).toEqual([0, 0, 0, 0]);
  });
  test('rounded to millimetres', () => {
    for (const h of slopeCorners([0, 0, 7, 3], 1, 'e', [1, 1])) expect(Math.round(h * 1000) / 1000).toBe(h);
  });
});

describe('cornersSlope', () => {
  test('reads back what slopeCorners made', () => {
    for (const dir of ['n', 'e', 's', 'w'] as const) {
      expect(cornersSlope(slopeCorners(plot, 2.4, dir, [0, 0]))).toEqual({ fall: 2.4, dir });
    }
  });
  test('null when flat, missing or not a plain one-way fall', () => {
    expect(cornersSlope(null)).toBeNull();
    expect(cornersSlope([0, 0, 0, 0])).toBeNull();
    expect(cornersSlope([-1.2, -1.6, 0.8, 1.2])).toBeNull();
  });
});

describe('terrainPick', () => {
  const t = terrainShape({ site: { terrain: {
    points: [{ name: 'Knoll', at: [14, 10], h: 1.4 }],
    lines: [{ points: [[-10, 8], [0, 8], [10, 8]], h: 0.6 }, { points: [[0, -4], [6, -4], [6, 0]], closed: true, flat: true, h: 0 }],
  } } })!;
  test('a spot height and a vertex within the tolerance', () => {
    expect(terrainPick(t, [14.1, 10], 0.3)).toMatchObject({ kind: 'point', i: 0 });
    expect(terrainPick(t, [0.1, 8.1], 0.3)).toMatchObject({ kind: 'line', i: 0, vertex: 1 });
    expect(hitSrc(terrainPick(t, [6, 0.1], 0.3)!)).toBe('site.terrain.lines[1]');
  });
  test('a segment, the closing one of a closed line too; segments can be left out', () => {
    expect(terrainPick(t, [5, 8.1], 0.3)).toMatchObject({ kind: 'segment', i: 0, after: 1, foot: [5, 8] });
    expect(terrainPick(t, [3, -2.1], 0.3)).toMatchObject({ kind: 'segment', i: 1, after: 2 });
    expect(terrainPick(t, [5, 8.1], 0.3, false)).toBeNull();
    expect(terrainPick(t, [5, 3], 0.3)).toBeNull();
    expect(terrainPick(null, [0, 0], 1)).toBeNull();
  });
  test('isTerrainPath', () => {
    expect(isTerrainPath(['site', 'terrain', 'points', 0])).toBe(true);
    expect(isTerrainPath(['site', 'terrain', 'lines', 2])).toBe(true);
    expect(isTerrainPath(['site', 'terrain', 'corners'])).toBe(false);
    expect(isTerrainPath(['site', 'features', 0])).toBe(false);
  });
  test('plotCorners order: SW, SE, NE, NW', () => {
    expect(plotCorners(plot)).toEqual([[-10, -5], [20, -5], [20, 15], [-10, 15]]);
  });
});
