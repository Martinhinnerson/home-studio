// Roof features (test/fixtures/model/roofs.yaml): overhangs at the eaves and the gables apart,
// fascia, barge boards and a ridge cap, dormers cut into the slope, a wing that runs into the main
// roof, a lean-to against a wall, gable walls that are not façade; and the errors.

import { describe, expect, test } from 'bun:test';
import { buildModel, bounds, hitsAt, loadModel, materials } from './model-helpers.ts';
import { normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import { ceilingOf } from '../src/geom/site.ts';
import { build } from '../src/build.ts';

const tan = (d: number) => Math.tan((d * Math.PI) / 180);
const cos = (d: number) => Math.cos((d * Math.PI) / 180);

describe('roofs: the example', async () => {
  const b = await buildModel('roofs.yaml');

  test('the file is valid', () => expect(validate(loadModel('roofs.yaml'))).toEqual([]));

  test('nodes, roles and where they come from', () => {
    const roofish = b.nodes.filter((n) => ['roof', 'facade', 'window'].includes(String(n.extras?.role)) && n.extras?.src?.toString().startsWith('site.'));
    expect(roofish.map((n) => [n.name, n.extras!.role, n.extras!.src])).toEqual([
      ['Main', 'roof', 'site.roofs[0]'], ['Facade gable Main', 'facade', 'site.roofs[0]'], ['Main chimney', 'roof', 'site.roofs[0]'],
      ['Main dormer 1', 'roof', 'site.roofs[0].dormers[0]'], ['Main dormer 1 walls', 'facade', 'site.roofs[0].dormers[0]'], ['Main dormer 1 window', 'window', 'site.roofs[0].dormers[0]'],
      ['Main dormer 2', 'roof', 'site.roofs[0].dormers[1]'], ['Main dormer 2 walls', 'facade', 'site.roofs[0].dormers[1]'], ['Main dormer 2 window', 'window', 'site.roofs[0].dormers[1]'],
      ['Main dormer 3', 'roof', 'site.roofs[0].dormers[2]'], ['Main dormer 3 walls', 'facade', 'site.roofs[0].dormers[2]'], ['Main dormer 3 window', 'window', 'site.roofs[0].dormers[2]'],
      ['Wing', 'roof', 'site.roofs[1]'], ['Facade gable Wing', 'roof', 'site.roofs[1]'],          // gable_facade: false
      ['Lean-to', 'roof', 'site.roofs[2]'], ['Facade gable Lean-to', 'facade', 'site.roofs[2]'],
    ]);
    for (const n of roofish) expect(n.extras!.upper).toBe(1);
  });

  test('overhangs: 0.5 m at the eaves, 0.25 m at the gables (plus the barge boards)', () => {
    const bb = bounds(b.get('Main'));
    expect(bb.min[0]).toBeCloseTo(-0.15 - 0.25 - 0.03, 3);
    expect(bb.max[0]).toBeCloseTo(10.15 + 0.25 + 0.03, 3);
    expect(bb.min[1]).toBeCloseTo(-0.15 - 0.5 - 0.14, 3);           // the gutter in front of the eaves
    expect(bb.max[1]).toBeCloseTo(8.15 + 0.5 + 0.14, 3);
    // the ridge: the attic's knee (1.0) plus half the span up the slope, the roof's thickness and the cap on top
    const ridge = 2.7 + 1.0 + 4.15 * tan(40);
    expect(bb.max[2]).toBeGreaterThan(ridge + 0.12 / cos(40));
    expect(bb.max[2]).toBeLessThan(ridge + 0.12 / cos(40) + 0.13);
  });

  test('fascia, barge boards and ridge cap in their own materials', () => {
    expect(materials(b.get('Main')).sort()).toEqual(['roof_metal', 'roof_tiles', 'white']);
    // the wing has fascia and barge boards, but no ridge cap; the lean-to none of them
    expect(materials(b.get('Wing')).sort()).toEqual(['roof_metal', 'roof_tiles', 'white']);
    expect(materials(b.get('Lean-to')).sort()).toEqual(['roof_metal', 'roof_tiles']);
    // the ridge cap stands on the ridge
    const capTop = Math.max(...hitsAt(b.get('Main'), 5, 4));
    expect(capTop).toBeGreaterThan(2.7 + 1.0 + 4.15 * tan(40) + 0.12 / cos(40) + 0.05);
  });

  test('dormers cut a hole in the slope, and stand in it', () => {
    const main = b.get('Main');
    // the middle of the gable dormer, 1 m up the slope: no roof there, the dormer's roof over it
    expect(hitsAt(main, 1.6, -0.15 + 1.0)).toEqual([]);
    expect(hitsAt(b.get('Main dormer 1'), 1.6, -0.15 + 1.0).length).toBeGreaterThan(0);
    // beside it the slope is whole
    expect(hitsAt(main, 3.2, -0.15 + 1.0).length).toBeGreaterThan(0);
    // its front stands 0.6 m up the slope, its eaves at the attic's height
    const w = bounds(b.get('Main dormer 1 walls'));
    expect(w.min[1]).toBeCloseTo(-0.15 + 0.6, 3);
    expect(w.min[0]).toBeCloseTo(1.6 - 0.9, 3);
    expect(w.max[0]).toBeCloseTo(1.6 + 0.9, 3);
    expect(w.max[2]).toBeCloseTo(2.7 + 2.4 + 0.9 * tan(35), 3);     // the gable's top: eaves + half its width up its pitch
    // the window: 1.3 m wide (the dormer's width less 0.5), up to 0.12 m under the eaves
    const win = bounds(b.get('Main dormer 1 window'));
    expect(win.max[0] - win.min[0]).toBeCloseTo(1.3, 3);
    expect(win.max[2]).toBeCloseTo(2.7 + 2.4 - 0.12, 3);
    // the north dormer: its own materials
    expect(materials(b.get('Main dormer 3')).sort()).toEqual(['roof_seam', 'white']);
    expect(materials(b.get('Main dormer 3 walls'))).toEqual(['boards']);
  });

  test("the attic's ceiling rises under a dormer", () => {
    const attic = b.house.floors[1];
    const c = ceilingOf(attic, b.house)!;
    const y = -0.15 + 1.0;
    expect(c.ceil(1.6, y)).toBeCloseTo(2.4, 5);                        // the floor's height (the dormer's eaves are at it)
    expect(c.ceil(3.2, y)).toBeCloseTo(1.0 + 1.0 * tan(40), 5);        // beside it: the slope
    expect(c.kinks[0]).toContain(1.6 - 0.9 + 0.1);
  });

  test('the wing runs into the main roof: cut where they meet, no gable, gutters or trim inside it', () => {
    const wing = bounds(b.get('Wing'));
    expect(wing.max[1]).toBeGreaterThan(-0.15);                       // past the main wall, under the main roof
    expect(wing.max[1]).toBeLessThan(1.0);
    // where it runs in, it is on top of the main roof, never under it
    const main = b.get('Main'), w = b.get('Wing');
    for (const [x, y] of [[5, -0.4], [5, -0.1], [4.0, -0.3]]) {
      const top = Math.max(...hitsAt(main, x, y), -Infinity), wt = Math.max(...hitsAt(w, x, y), -Infinity);
      if (wt > -Infinity && top > -Infinity) expect(wt).toBeGreaterThanOrEqual(top - 0.2);
    }
    // only the south gable
    const g = bounds(b.get('Facade gable Wing'));
    expect(g.max[1]).toBeCloseTo(-5.0 + 0.3, 3);
    // the main roof's south gutter stops at the wing: none over its middle
    const gutterHits = hitsAt(main, 5, -0.15 - 0.5 - 0.07);
    expect(gutterHits).toEqual([]);
    expect(hitsAt(main, 1, -0.15 - 0.5 - 0.07).length).toBeGreaterThan(0);
  });

  test('the lean-to against the wall: no overhang, no fascia or wall on that side', () => {
    const l = bounds(b.get('Lean-to'));
    expect(l.min[0]).toBeCloseTo(10.15, 3);
    const g = bounds(b.get('Facade gable Lean-to'));
    expect(g.min[0]).toBeGreaterThanOrEqual(10.15 - 1e-6);
    expect(g.max[2]).toBeCloseTo(2.5 + (12.5 - 10.15) * tan(12), 3);
  });

  test('the roof for rain is still the main roof', () => {
    const rain = (b.result.twin as any).site.roof;
    expect(rain).toMatchObject({ axis: 'x', ridge: 4, half: 4.65, slope: +tan(40).toFixed(3) });
    expect(rain.eave).toBeCloseTo(2.7 + 1.0 - 0.5 * tan(40), 3);
  });
});

describe('roofs: errors', () => {
  const raw = () => loadModel('roofs.yaml');
  const main = (r: any) => r.site.roofs[0];
  const fails = (edit: (r: any) => void, msg: RegExp) => {
    const r = raw();
    edit(r);
    expect(() => normalize(r)).toThrow(msg);
  };
  const buildFails = async (edit: (r: any) => void, msg: RegExp) => {
    const r = raw();
    edit(r);
    const h = normalize(r);
    await expect(build(h, { readFile: async () => new Uint8Array() })).rejects.toThrow(msg);
  };

  test('overhang', () => fails((r) => { main(r).overhang = { eave: 1 }; }, /overhang: give eaves and gables/));
  test('a dormer on a side without a slope', () => fails((r) => { main(r).dormers[0].side = 'e'; }, /dormers\[0\]: the ridge runs along x, so the slopes face n and s/));
  test('a dormer without at', () => fails((r) => { delete main(r).dormers[0].at; }, /dormers\[0\]: needs at/));
  test('a window wider than its dormer', () => fails((r) => { main(r).dormers[0].window = { width: 1.75 }; }, /window: width 1.75/));
  test('joins an unknown roof', () => fails((r) => { r.site.roofs[1].joins = 'Nope'; }, /site.roofs\[1\].joins: no roof is named 'Nope'/));
  test('a flat roof cannot join', () => fails((r) => { r.site.roofs[1].type = 'flat'; }, /only a gable, hip or shed roof can run into another roof/));
  test('against: sides', () => fails((r) => { r.site.roofs[2].against = ['up']; }, /against: sides are n, s, e and w/));
  test('the schema knows the keys', () => {
    const r = raw();
    main(r).dormers[0].colour = 'red';
    expect(validate(r).map((p) => p.path)).toEqual(['site.roofs[0].dormers[0].colour']);
  });
  test('a dormer past the ridge', () => buildFails((r) => { main(r).dormers[0].width = 3.0; main(r).dormers[0].pitch = 60; main(r).dormers[0].at = 2.0; }, /dormers\[0\]: the dormer reaches .* past the ridge/));
  test('a dormer outside the walls', () => buildFails((r) => { main(r).dormers[0].at = 0.3; }, /dormers\[0\]: the dormer .* does not fit inside the roof's walls/));
  test("a dormer's window sill under the roof", () => buildFails((r) => { main(r).dormers[0].window = { sill: 1.0 }; }, /window: its sill \(1.00 m\) is below the roof/));
  test('over a floor with knee walls the gables start above its ceiling, leaving its gable walls and their windows free', async () => {
    // the attic (z 2.7, height 2.4, knee 1.0) has windows in its east and west walls, 0.6 to 2.0 m up
    const b = await buildModel('roofs.yaml');
    expect(bounds(b.get('Facade gable Main')).min[2]).toBeGreaterThan(2.7 + 2.4 - 1e-6);      // planar (dormers)
    const plain = await buildModel('roofs.yaml', (r) => { delete r.site.roofs[0].dormers; r.site.roofs.splice(1); });
    expect(bounds(plain.get('Facade gable')).min[2]).toBeGreaterThan(2.7 + 2.4 - 1e-6);  // a plain gable roof
    expect(bounds(plain.get('Facade gable')).max[2]).toBeCloseTo(2.7 + 1.0 + 4.15 * tan(40), 3);   // up to the ridge (the walls' outside, -0.15 to 8.15)
  });

  test('a wing that does not reach the roof it joins', () => buildFails((r) => { r.site.roofs[1].rect = [3, -9, 7, -6]; }, /joins: neither end of it lies under 'Main'/));
});

describe('roofs: without the new keys nothing changes', () => {
  test('gable_facade and verge leave a plain roof as it was', async () => {
    const plain = await buildModel('roofs.yaml', (r) => { r.site.roofs = [{ name: 'Main', floor: 'attic', ridge: 'x', pitch: 40 }]; });
    const same = await buildModel('roofs.yaml', (r) => { r.site.roofs = [{ name: 'Main', floor: 'attic', ridge: 'x', pitch: 40, overhang: { eaves: 0.4, gables: 0.4 }, gable_facade: true }]; });
    const tris = (x: typeof plain) => [...x.get('Roof').mesh!.groups.values()].map((g) => g.pos);
    expect(tris(same)).toEqual(tris(plain));
  });
});
