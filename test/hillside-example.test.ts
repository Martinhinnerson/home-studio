// The Hillside House example (#500) is a showcase of the terrain features: it must keep loading strictly and the
// features it demonstrates must hold together. Mechanisms, not exact contents: graded paths within their limits,
// retaining walls with varying heights where the slope needs them, the house inside its setbacks, a walk-out foundation.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { pathProfile } from '../src/geom/path-profile.ts';
import { suggestWalls } from '../src/geom/retaining-suggest.ts';
import { setbackReport } from '../src/geom/setbacks.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';

const house = () => loadHouse(readFileSync(join(import.meta.dir, '../examples/hillside-house/house.yaml'), 'utf8')).house;

test('every graded path and driveway has a profile with widths or a limit, and stays within its max slope', () => {
  const h = house(), grid = solveTerrain(h.site);
  const graded = (h.site.features ?? []).filter((f) => (f.type === 'path' || f.type === 'driveway') && f.profile);
  expect(graded.some((f) => f.type === 'driveway' && f.widths?.length)).toBe(true);
  for (const f of graded) {
    expect(f.profile!.maxSlope).toBeGreaterThan(0);
    expect(pathProfile(f, (x, y) => groundAt(grid!, x, y)).violations).toEqual([]);
  }
});

test('the slope is held: retaining walls with heights that vary along them, and nothing left to suggest', () => {
  const h = house();
  const walls = (h.site.features ?? []).filter((f) => f.type === 'wall' && f.retain);
  expect(walls.some((w) => (w.retain!.stations?.length ?? 0) >= 2)).toBe(true);
  expect(suggestWalls(h)).toEqual([]);
});

test('the house keeps its setbacks and walks out on the downhill side', () => {
  const h = house(), r = setbackReport(h)!;
  expect(r.buildings.every((b) => b.status === 'ok')).toBe(true);
  expect(h.foundation?.type).toBe('walkout');
  const grid = solveTerrain(h.site)!, lower = [...h.floors].sort((a, b) => a.z - b.z)[0];
  // the uphill side is about a storey higher than the downhill side
  const rise = groundAt(grid, 6, 9.6) - groundAt(grid, 6, -0.6);
  expect(rise).toBeGreaterThan(lower.height);
});
