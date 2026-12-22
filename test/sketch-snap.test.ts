import { expect, test } from 'bun:test';
import { siteTargets, snapCorner, snapRectCorner, snapSketch, type XY } from '../src/geom/sketch-snap.ts';

const site = { plot: [-10, -10, 10, 10], footprint: [0, 0, 6, 4], features: [{ points: [[2, 6], [8, 6], [8, 9], [2, 9]], closed: true }] };
const t = siteTargets(site);
const grid = (p: XY): XY => [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2];

test('a corner snaps to a nearby feature point, then to an edge, else stays free', () => {
  expect(snapCorner([8.05, 6.04], t, 0.1)).toEqual({ p: [8, 6], kind: 'point' });
  expect(snapCorner([5, 6.04], t, 0.1)).toEqual({ p: [5, 6], kind: 'edge' });
  expect(snapCorner([5, 7.5], t, 0.1)).toBeNull();
});

test('a closed sketch lands exactly on a lawn corner and merges duplicates', () => {
  const ring = snapSketch([[2.03, 6.02], [5, 7.5], [8, 7.5], [2.01, 5.98]], t, 0.1, true);
  expect(ring).toEqual([[2, 6], [5, 7.5], [8, 7.5]]);
});

test('a rectangle corner aligns to the house walls, then snaps to edges', () => {
  expect(snapRectCorner([6.04, 2.2], t, 0.1, grid)).toEqual({ p: [6, 2], kind: 'axis' });
  expect(snapRectCorner([3.3, 2.2], t, 0.1, grid)).toEqual({ p: [3.5, 2], kind: 'grid' });
});
