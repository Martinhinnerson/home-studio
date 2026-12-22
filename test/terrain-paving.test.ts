// site.outdoor paving (a street or yard: {type: paving, rect}) is laid on the sloped ground (#180); flat sites are unchanged.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import type { House } from '../src/core/spec.ts';
import { build } from '../src/build.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';

const read = { readFile: async () => new Uint8Array() };
const garden = (): House => loadHouse(readFileSync(join(import.meta.dir, 'fixtures/terrain/garden.yaml'), 'utf8')).house;
const RECT = [-12, 16, 4, 20];   // a street across the slope

async function streetVerts(h: House): Promise<{ v: number[][]; name: string }> {
  h.site.outdoor.push({ type: 'paving', name: 'Test yard', rect: RECT, material: 'asphalt', h: 0.03 } as never);
  const r = await build(h, { ...read, now: new Date(0), lenient: true });
  const out: number[][] = [];
  const walk = (ns: any[]) => { for (const n of ns) { if (n.name === 'Test yard') for (const g of n.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i] + (n.loc?.[0] ?? 0), g.pos[i + 1] + (n.loc?.[1] ?? 0), g.pos[i + 2] + (n.loc?.[2] ?? 0)]); if (n.children) walk(n.children); } };
  walk(r.nodes as any[]);
  return { v: out, name: 'Test yard' };
}

describe('outdoor paving on a slope', () => {
  test('vertices sit on the ground across the whole rect', async () => {
    const h = garden();
    const g = solveTerrain(h.site)!;
    const { v } = await streetVerts(h);
    expect(v.length).toBeGreaterThan(12);
    let spread = 0;
    for (const [x, y, z] of v) {
      const d = z - groundAt(g, x, y);
      expect(d).toBeGreaterThan(-0.02);
      expect(d).toBeLessThan(0.05);   // the plate's thickness at most
      spread = Math.max(spread, groundAt(g, x, y));
    }
    const zs = v.map((p) => p[2]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.2);   // it really follows a slope
  });

  test('a flat site builds the plate as before', async () => {
    const h = garden();
    delete (h.site as any).terrain;
    const { v } = await streetVerts(h);
    const zs = new Set(v.map((p) => p[2].toFixed(4)));
    expect(zs.size).toBe(2);   // bottom and top of one level box
  });
});
