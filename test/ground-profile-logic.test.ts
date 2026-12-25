// The ground profile's chart logic (#247): scales, ticks, hit testing, which points are handles.
import { expect, test } from 'bun:test';
import { chartHandles, chartScale, hitHandle, pointAlong, selectedLine, snapHeight, ticks, withHeight } from '../src/app/ground-profile-logic.ts';
import { terrainProfile } from '../src/geom/terrain-profile.ts';
import { loadHouse } from '../src/core/index.ts';
import { join } from 'node:path';

const house = async () => loadHouse(await Bun.file(join(import.meta.dir, 'fixtures/terrain/house.yaml')).text(), { lenient: true }).house;
const box = { width: 600, height: 200, left: 40, right: 10, top: 10, bottom: 30 };

test('scales and back again', () => {
  const sc = chartScale(20, -1, 1, box);
  expect(sc.x(0)).toBe(40);
  expect(sc.x(20)).toBe(590);
  expect(sc.s(sc.x(7))).toBeCloseTo(7);
  expect(sc.z(sc.y(0.4))).toBeCloseTo(0.4);
  expect(sc.lo).toBeLessThan(-1);
  expect(sc.hi).toBeGreaterThan(1);
  expect(sc.s(0)).toBe(0);
  // a flat line still has a metre of height
  const flat = chartScale(10, 0, 0, box);
  expect(flat.hi - flat.lo).toBeCloseTo(1);
});

test('ticks are round numbers', () => {
  expect(ticks(-1.2, 1.3, 4)).toEqual([-1, 0, 1]);
  expect(ticks(0, 21, 8)).toEqual([0, 5, 10, 15, 20]);
  expect(ticks(0, 1.2, 4, 0.3048)).toEqual([0, 0.3048, 0.6096, 0.9144]);
});

test('handles: each place once, on or near the line, and none for heights that are not editable', async () => {
  const h = await house();
  const through = chartHandles(terrainProfile(h, [[14, -9], [14, 12]]), h.site.grade);
  expect(through.map((x) => x.name)).toEqual(['Bank top', 'Knoll']);
  expect(through.map((x) => x.key.endsWith('@0'))).toEqual([true, true]);
  expect(through.map((x) => x.z)).toEqual([0.6, 1.4]);   // above the garden's level, not the house's
  expect(chartHandles(terrainProfile(h, [[-10, -9], [-10, -5]]), h.site.grade)).toEqual([]);
  // along a pad's own edge: its corners
  const pad = chartHandles(terrainProfile(h, selectedLine(h, ['site', 'terrain', 'lines', 1])!), h.site.grade);
  expect(pad.filter((x) => x.name === 'Patio pad').length).toBeGreaterThanOrEqual(4);
  expect(new Set(pad.map((x) => x.key)).size).toBe(pad.length);
  // a pool's pad is derived: not in the file, not a handle
  const derived = { ...h, site: { ...h.site, terrain: { ...h.site.terrain!, lines: h.site.terrain!.lines.map((l) => ({ ...l, derived: 'pool' })) } } };
  expect(chartHandles(terrainProfile(derived, [[14, -9], [14, 12]]), h.site.grade).map((x) => x.name)).toEqual(['Knoll']);
});

test('a press takes the nearest handle within reach', () => {
  const sc = chartScale(20, -1, 1, box), hs = [{ distance: 5, z: 0 }, { distance: 5.3, z: 0 }];
  expect(hitHandle(hs, sc, sc.x(5) + 2, sc.y(0), 12)).toBe(hs[0]!);
  expect(hitHandle(hs, sc, sc.x(5.3), sc.y(0) + 3, 12)).toBe(hs[1]!);
  expect(hitHandle(hs, sc, sc.x(12), sc.y(0), 12)).toBeNull();
});

test('helpers: snapping, along the line, a height for the preview, the line of a selection', async () => {
  expect(snapHeight(0.93, 0.05)).toBe(0.95);
  expect(pointAlong([[0, 0], [4, 0], [4, 4]], 6)).toEqual([4, 2]);
  expect(pointAlong([[0, 0], [4, 0]], 9)).toEqual([4, 0]);
  const h = await house(), bank = h.site.terrain!.lines[0]!;
  const moved = withHeight(h, bank.uid, 1.6);
  expect(moved.site.terrain!.lines[0]!.h).toBe(1.6);
  expect(bank.h).toBe(0.6);
  expect(selectedLine(h, ['site', 'features', 0])).toEqual([[3, -9], [3, -7], [2, -4]]);
  expect(selectedLine(h, ['site', 'terrain', 'lines', 1])!.length).toBe(5);
  expect(selectedLine(h, ['site', 'terrain', 'points', 0])).toBeNull();
});
