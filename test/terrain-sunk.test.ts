// A terrace set below the ground (#179): its outline is cut out of the sloped ground, a retaining face runs from
// its top up to the ground round the cut, and a raised deck or a flat site is unaffected.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import type { House } from '../src/core/spec.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { Materials } from '../src/geom/materials.ts';
import { gridAt, retainingFaces, sunkTerraces, terrainHoles, terrainOf } from '../src/geom/terrain-mesh.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { levels } from '../src/geom/site-features.ts';

const hillRaw = (): House => loadHouse(readFileSync(join(import.meta.dir, 'fixtures/terrain/hillside-walkout.yaml'), 'utf8')).house;
/** The Hillside House with the ground over its walk-out terrace left 0.5 m below grade (-1.85 m), above the terrace's -2.73 m top. */
const hill = (): House => {
  const h = hillRaw();
  const pad = (h.site.terrain!.lines ?? []).find((l) => l.name === 'Walk-out terrace pad')!;
  pad.h = -0.5;
  return h;
};
const garden = (): House => loadHouse(readFileSync(join(import.meta.dir, 'fixtures/terrain/garden.yaml'), 'utf8')).house;
const read = { readFile: async () => new Uint8Array() };

const find = (ns: SceneNode[], name: string): SceneNode | undefined => {
  for (const n of ns) { if (n.name === name) return n; const c = find(n.children ?? [], name); if (c) return c; }
  return undefined;
};

describe('a terrace below the ground', () => {
  test('the shipped Hillside example has its pad below the top: nothing is sunk, nothing cut', () => {
    expect(sunkTerraces(hillRaw())).toEqual([]);
  });

  test("the walk-out terrace's outline is a hole in the ground", () => {
    const h = hill(), t = sunkTerraces(h);
    expect(t.length).toBe(1);
    expect(t[0].top).toBeCloseTo(-2.73, 2);
    expect(terrainHoles(h).some((q) => q.length === 4 && q.some((p) => Math.abs(p[0] - 9.8) < 1e-6 && Math.abs(p[1] + 5.9) < 1e-6))).toBe(true);
  });

  test('the retaining face runs from the terrace top up to the ground', () => {
    const h = hill(), g = terrainOf(h.site)!, top = sunkTerraces(h)[0].top;
    const mesh = retainingFaces(h, 0, new Materials(h.materials).get('stone'))!;
    expect(mesh).not.toBeNull();
    let n = 0, high = 0;
    for (const q of mesh.groups.values()) for (let i = 0; i < q.pos.length; i += 3) {
      const [x, y, z] = [q.pos[i], q.pos[i + 1], q.pos[i + 2]];
      if (Math.abs(z - top) < 1e-9) continue;
      n++; high = Math.max(high, z - top);
      expect(z).toBeCloseTo(Math.max(gridAt(g, x, y), top), 6);
    }
    expect(n).toBeGreaterThan(4);
    expect(high).toBeGreaterThan(0.3);
  });

  test('no ground above the terrace inside its outline; the build has the retaining node', async () => {
    const h = hill(), r = await build(h, { ...read, now: new Date(0), lenient: true });
    const top = sunkTerraces(h)[0].top;
    const ground = find(r.nodes, 'Ground');
    expect(find(r.nodes, 'Terrace retaining edge')).toBeDefined();
    expect(ground).toBeDefined();
    const l = ground!.loc ?? [0, 0, 0];
    for (const q of ground!.mesh!.groups.values()) for (let i = 0; i < q.pos.length; i += 9) {
      const xs = [0, 3, 6].map((k) => q.pos[i + k] + l[0]), ys = [1, 4, 7].map((k) => q.pos[i + k] + l[1]), zs = [2, 5, 8].map((k) => q.pos[i + k] + l[2]);
      const cx = (xs[0] + xs[1] + xs[2]) / 3, cy = (ys[0] + ys[1] + ys[2]) / 3;
      if (q.nrm[i + 2] > 0.1 && cx > 0.01 && cx < 9.79 && cy > -5.89 && cy < -0.09) throw new Error(`ground triangle inside the terrace at ${cx},${cy} z=${zs}`);
    }
    expect(top).toBeLessThan(-2);
  });

  test('a raised deck is not sunk; without terrain nothing is', () => {
    const g = garden();
    expect(sunkTerraces(g).length).toBe(0);
    for (const f of g.site.features ?? []) if (f.type === 'deck') expect(levels(f, g).top).toBeGreaterThan(-100);
    const flat = hill(); flat.site.terrain = undefined;
    expect(sunkTerraces(flat)).toEqual([]);
    expect(retainingFaces(flat, 0, new Materials(flat.materials).get('stone'))).toBeNull();
  });

  test('a build without a sunk terrace has no retaining node', async () => {
    const h = garden(), r = await build(h, { ...read, now: new Date(0), lenient: true });
    expect(writeHouseGlb(r).length).toBeGreaterThan(0);
    expect(find(r.nodes, 'Terrace retaining edge')).toBeUndefined();
    
  });
});
