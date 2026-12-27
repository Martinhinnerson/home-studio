// The kinds of tree (#782): a change of kind keeps the height, the pine is named in both languages and known
// where the other shapes are.
import { describe, expect, test } from 'bun:test';
import { kindFields, TREE_KINDS, treeHeight, treeKind } from '../src/core/tree-kind.ts';
import { plantings, SPECIES } from '../src/core/plantings.ts';
import { PRESETS, SPECIES_LABELS } from '../src/app/planting-logic.ts';
import { osmTrees, planTrees, treeItem } from '../src/geom/chm-trees.ts';
import { loadHouse } from '../src/core/index.ts';
import { COVER, LIBRARY, Materials } from '../src/geom/materials.ts';
import { buildThing } from '../src/geom/furniture.ts';
import { sheds } from '../src/viewer/cover.ts';

const apply = (it: Record<string, unknown>, fields: Record<string, unknown> | null) => {
  const out = { ...it, ...fields };
  for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
  return out;
};

describe('changing the kind of a tree', () => {
  const trees: Record<string, unknown>[] = [
    { type: 'tree', at: [1, 2], r: 1.3 },
    { type: 'tree', at: [1, 2], r: 1.5, trunk: 2, name: 'A' },
    { type: 'tree', shape: 'conifer', at: [1, 2], r: 0.9 },
    { type: 'tree', shape: 'birch', at: [1, 2], r: 1, id: 'b' },
    { type: 'tree', shape: 'pine', at: [1, 2], r: 2, h: 14 },
  ];
  test('every kind to every other keeps the height, place, radius and name', () => {
    for (const it of trees) for (const kind of TREE_KINDS) {
      const next = apply(it, kindFields(it, kind));
      expect(treeKind(next)).toBe(kind);
      expect(treeHeight(next)).toBeCloseTo(treeHeight(it), 1);
      expect([next.at, next.r, next.name, next.id]).toEqual([it.at, it.r, it.name, it.id]);
      // and back again
      expect(treeHeight(apply(next, kindFields(next, treeKind(it))))).toBeCloseTo(treeHeight(it), 1);
    }
  });
  test('the same kind changes nothing; the keys that no longer count go', () => {
    expect(kindFields({ type: 'tree' }, 'round')).toBeNull();
    expect(kindFields({ type: 'tree', trunk: 2, r: 1 }, 'pine')).toEqual({ shape: 'pine', h: 3.6, trunk: null });
    expect(kindFields({ type: 'tree', shape: 'conifer', r: 1, h: 6 }, 'round')).toEqual({ shape: 'round', trunk: 4.4, h: null });
  });
  test('a measured tree keeps its measured height, both ways', () => {
    const measured = { type: 'tree', at: [0, 0], r: 3, h: 9, trunk: 5.4, source: 'chm' };
    expect(treeHeight(measured)).toBe(9);
    expect(kindFields(measured, 'pine')).toEqual({ shape: 'pine', h: 9, trunk: null });
    expect(kindFields({ type: 'tree', shape: 'pine', r: 3, h: 9, source: 'chm' }, 'round')).toEqual({ shape: 'round', trunk: 4.2, h: 9 });
  });
  test('a very low, wide tree keeps a short trunk', () => {
    expect(kindFields({ type: 'tree', shape: 'conifer', r: 3, h: 2 }, 'round')!.trunk).toBe(0.2);
  });
});

describe('the pine where the other kinds are', () => {
  test('a planting species and a preset, named Spruces and Pines', () => {
    expect(SPECIES.pine).toEqual({ type: 'tree', shape: 'pine', r: 1.2 });
    expect([SPECIES_LABELS.conifer, SPECIES_LABELS.pine]).toEqual(['Spruces', 'Pines']);
    expect(PRESETS.some((p) => p.id === 'pine')).toBe(true);
    const [p] = plantings([{ id: 'x', species: 'pine', area: [[0, 0], [5, 0], [5, 5]] }], (m) => { throw new Error(m); });
    expect(p!.mix).toEqual([{ species: 'pine', weight: 1 }]);
  });
  test('its needles stay in winter and its triangles stay few', async () => {
    expect(LIBRARY.pine_needles![0]).toBe('Pine needles');
    expect(COVER.pine_needles).toBe('leaf');
    expect(sheds('Pine needles')).toBe(false);
    const ctx: any = { house: { site: { grade: 0 }, models: {}, defaults: {} }, floor: null, z: 0, zBase: 0, ground: true, mats: new Materials(), readFile: async () => new Uint8Array() };
    const mesh = (await buildThing({ type: 'tree', shape: 'pine', src: 't', at: [1, 1], r: 2, h: 12 } as any, ctx)).nodes[0]!.mesh!;
    expect([...mesh.groups.values()].map((g) => g.material.key).sort()).toEqual(['pine_bark', 'pine_bark_grey', 'pine_needles']);
    expect(mesh.triangles()).toBeLessThan(900);
  });
});

describe('trees from open data', () => {
  const geo = { lat: 59.3, lon: 18, north: 0, anchor: [0, 0] } as any;
  const point = (properties: Record<string, unknown>) => ({ type: 'Feature', properties: { natural: 'tree', ...properties }, geometry: { type: 'Point', coordinates: [18, 59.3] } });
  const shapes = (props: Record<string, unknown>[], conifers?: 'pine') =>
    osmTrees({ type: 'FeatureCollection', features: props.map(point) }, geo, conifers).trees.map((t) => t.shape);
  test('a named pine is a pine; a named spruce stays one', () => {
    const named = [{ genus: 'Pinus' }, { species: 'Pinus sylvestris' }, { 'species:sv': 'Tall' }, { 'species:en': 'Scots pine' }];
    expect(shapes(named)).toEqual(['pine', 'pine', 'pine', 'pine']);
    expect(shapes([{ leaf_type: 'needleleaved' }, { genus: 'Picea' }])).toEqual(['conifer', 'conifer']);
    expect(shapes([{ leaf_type: 'needleleaved' }, { genus: 'Picea' }, { genus: 'Betula' }], 'pine')).toEqual(['pine', 'conifer', 'birch']);
  });
  test('a pine is written with its height and no trunk', () => {
    expect(treeItem({ at: [1, 2], h: 18, r: 3, shape: 'pine', source: 'osm' })).toEqual({ type: 'tree', shape: 'pine', at: [1, 2], r: 3, h: 18, source: 'osm' });
  });
  test('the height data\'s conifers are spruces unless said; OpenStreetMap\'s name counts for the same tree', () => {
    const chm = [{ at: [-15, 10] as [number, number], h: 18, r: 3, shape: 'conifer' as const, source: 'chm' as const }];
    const osm = { at: [-15.5, 10] as [number, number], h: 8, r: 2, shape: 'pine' as const, source: 'osm' as const, named: true };
    const { house } = loadHouse('house: T\nsite: {plot: [-30, -30, 30, 30]}\nfloors:\n  - {id: g, name: G, z: 0, height: 2.5}\n');
    expect(planTrees(house, [], [...chm, osm], { sources: ['chm', 'osm'] }).add).toEqual([{ type: 'tree', shape: 'pine', at: [-15, 10], r: 3, h: 18, source: 'chm' }]);
    expect(planTrees(house, [], chm, { sources: ['chm'] }).add[0]!.shape).toBe('conifer');
    expect(chm[0]!.shape).toBe('conifer');
  });
});
