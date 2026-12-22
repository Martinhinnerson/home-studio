// #149: kerbs on paths and driveways: thin strips along both edges, straight and curved; none without the option.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { Materials } from '../src/geom/materials.ts';
import { buildFeature } from '../src/geom/site-features.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';

const HOUSE = (features: unknown[]) => `house: T
site:
  grade: -0.3
  plot: [-10, -10, 20, 20]
  features: ${JSON.stringify(features)}
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [6, 0], outer: true}, {from: [6, 0], to: [6, 4], outer: true}, {from: [6, 4], to: [0, 4], outer: true}, {from: [0, 4], to: [0, 0], outer: true}]
    rooms: [{key: r, name: R, rects: [[0, 0, 6, 4]]}]
`;
const mats = new Materials();
const make = (f: Record<string, unknown>) => {
  const h = loadHouse(HOUSE([f])).house;
  const [n] = buildFeature(h, h.site.features![0], mats);
  const b = n.mesh!.bounds()!, l = n.loc ?? [0, 0, 0];
  return { h, n, f: h.site.features![0], min: b.min.map((v, i) => v + l[i]), max: b.max.map((v, i) => v + l[i]), tris: n.mesh!.triangles() };
};
const STRAIGHT = { type: 'path', points: [[0, -5], [10, -5]], width: 1 };
const CURVED = { type: 'path', points: [[0, -8], [6, -8], [9, -4]], width: 1, radius: 2 };

describe('kerbs', () => {
  test('defaults: concrete, 5 cm wide, 3 cm high', () => {
    expect(make({ ...STRAIGHT, kerbs: true }).f.kerbs).toEqual({ material: 'concrete', width: 0.05, height: 0.03 });
    expect(make({ ...STRAIGHT, kerbs: { material: 'stone', width: 0.1 } }).f.kerbs).toEqual({ material: 'stone', width: 0.1, height: 0.03 });
    expect(make(STRAIGHT).f.kerbs).toBeNull();
  });

  test('a straight path gets a strip on each side, outside its width', () => {
    const bare = make(STRAIGHT), k = make({ ...STRAIGHT, kerbs: { width: 0.08, height: 0.04 } });
    expect(bare.max[1] - bare.min[1]).toBeCloseTo(1, 6);
    expect(k.max[1] - k.min[1]).toBeCloseTo(1 + 2 * 0.08, 6);
    expect(k.max[2]).toBeCloseTo(-0.3 + 0.03 + 0.04, 6);
    expect(k.tris).toBeGreaterThan(bare.tris);
  });

  test('a curved path gets kerbs along both edges, following the bend', () => {
    const bare = make(CURVED), k = make({ ...CURVED, kerbs: true });
    expect(k.tris).toBeGreaterThan(bare.tris * 2.5);
    expect(k.max[2]).toBeCloseTo(-0.3 + 0.03 + 0.03, 6);
    expect(k.max[0] - k.min[0]).toBeGreaterThan(bare.max[0] - bare.min[0]);
  });

  test('a driveway takes kerbs; a fence does not', () => {
    expect(make({ type: 'driveway', points: [[0, -5], [10, -5]], kerbs: true }).f.kerbs).not.toBeNull();
    expect(() => loadHouse(HOUSE([{ type: 'fence', points: [[0, -5], [10, -5]], kerbs: true }]), { lenient: true })).toThrow(/kerbs/);
  });

  test('the plan draws the kerbs as a wider line under the path', () => {
    const h = loadHouse(HOUSE([{ ...CURVED, kerbs: { material: 'stone' } }])).house;
    expect(sitePlanSvg(h)).toContain('data-kerbs="site:path:path"');
    expect(sitePlanSvg(loadHouse(HOUSE([CURVED])).house)).not.toContain('data-kerbs');
  });
});
