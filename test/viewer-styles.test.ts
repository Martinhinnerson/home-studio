// Presentation styles (#259): the style table, categories and exploded offsets in src/viewer/styles.ts.
import { describe, expect, test } from 'bun:test';
import { categoryOf, DEFAULT_STYLE, EXPLODE_GAP, explodedOffsets, isTransparent, overrideFor, PLANNED_STYLES, styleName, VIEWER_STYLES } from '../src/viewer/styles.ts';

describe('style names', () => {
  test('known styles only; material is the default', () => {
    expect(DEFAULT_STYLE).toBe('material');
    expect(VIEWER_STYLES[0]).toBe('material');
    for (const s of VIEWER_STYLES) expect(styleName(s)).toBe(s);
    for (const bad of ['line', 'Clay', '', null, 3, undefined]) expect(styleName(bad)).toBeNull();
    for (const p of PLANNED_STYLES) expect((VIEWER_STYLES as readonly string[]).includes(p)).toBe(false);
  });
});

describe('categories and overrides', () => {
  test('roles map to categories; entities are devices; no role is furniture', () => {
    expect(categoryOf('walls')).toBe('structure');
    expect(categoryOf('roof')).toBe('roof');
    expect(categoryOf('floor')).toBe('floor');
    expect(categoryOf('window')).toBe('glass');
    expect(categoryOf('ground')).toBe('ground');
    expect(categoryOf(null)).toBe('furniture');
    expect(categoryOf('unheard-of')).toBe('furniture');
    expect(categoryOf('walls', true)).toBe('device');
  });
  test('material changes nothing', () => {
    for (const c of ['structure', 'roof', 'floor', 'ground', 'glass', 'device', 'furniture'] as const) expect(overrideFor('material', c)).toBeNull();
  });
  test('white and clay: one look for every surface, but glass and devices keep theirs', () => {
    for (const s of ['white', 'clay'] as const) {
      const looks = new Set(['structure', 'roof', 'floor', 'ground', 'furniture'].map((c) => overrideFor(s, c as any)!.key));
      expect([...looks]).toEqual([s]);
      expect(overrideFor(s, 'glass')).toBeNull();
      expect(overrideFor(s, 'device')).toBeNull();
    }
    expect(overrideFor('white', 'roof')!.color).not.toBe(overrideFor('clay', 'roof')!.color);
  });
  test('xray: structure and roofs see-through, furniture and floors as they are', () => {
    for (const c of ['structure', 'roof'] as const) expect(isTransparent(overrideFor('xray', c)!)).toBe(true);
    for (const c of ['floor', 'furniture', 'ground', 'device'] as const) expect(overrideFor('xray', c)).toBeNull();
  });
  test('exploded changes no material', () => {
    expect(overrideFor('exploded', 'structure')).toBeNull();
  });
});

describe('exploded offsets', () => {
  const floors = [{ key: 'upper', z: 2.8 }, { key: 'ground', z: 0 }, { key: 'attic', z: 5.6 }, { key: 'cellar', z: -2.6 }];
  test('the lowest floor stays, each floor above rises one more gap', () => {
    expect(explodedOffsets(floors, true)).toEqual({ cellar: 0, ground: EXPLODE_GAP, upper: 2 * EXPLODE_GAP, attic: 3 * EXPLODE_GAP });
    expect(explodedOffsets(floors, true, 2).attic).toBe(6);
  });
  test('off: every floor 0, exactly', () => {
    for (const v of Object.values(explodedOffsets(floors, false))) expect(Object.is(v, 0)).toBe(true);
  });
  test('floors at the same height rise together; none gives nothing', () => {
    const o = explodedOffsets([{ key: 'a', z: 0 }, { key: 'b', z: 0.02 }, { key: 'c', z: 3 }], true, 3);
    expect(o).toEqual({ a: 0, b: 0, c: 3 });
    expect(explodedOffsets([], true)).toEqual({});
  });
});
