// #597: which floors stack together and lie under each other in the viewer: a house and two detached
// buildings standing higher than its floor, and the same twin as an older build wrote it (no names).
import { expect, test } from 'bun:test';
import { baseOf, byHeight, floorUnder, stack, stackWith, standsBeside } from '../src/viewer/floor-groups.ts';
import { yardFixture } from './fixtures/viewer/yard.ts';

const { twin } = await yardFixture();
const floors = Object.fromEntries(Object.entries(twin.floors as Record<string, { z: number; building?: string }>)
  .map(([k, f]) => [k, { z: f.z, of: f.building ?? '', building: !!f.building }]));

test('each building stacks only its own floors', () => {
  expect(byHeight(floors)).toEqual(['ground', 'cottage', 'upper', 'shed', 'loft']);
  expect(stack(floors, '')).toEqual(['ground', 'upper']);
  expect(stack(floors, 'Cottage')).toEqual(['cottage', 'loft']);
  expect(stack(floors, 'Shed')).toEqual(['shed']);
  expect(stackWith(floors, 'loft')).toEqual(['cottage', 'loft']);
});

test('the floor below is the same building\'s', () => {
  const under = (k: string) => floorUnder(floors, k, baseOf(floors, stackWith(floors, k)));
  expect(under('upper')).toBe('ground');            // not the cottage, though its height lies between
  expect(under('loft')).toBe('cottage');            // not the house's upper floor
  for (const k of ['ground', 'cottage', 'shed']) expect(under(k)).toBeNull();
});

test('a cellar is under nothing, and the floor above the base floor stands on it', () => {
  const f = { cellar: { z: -2.6 }, ground: { z: 0 }, upper: { z: 2.8 } };
  const base = baseOf(f, byHeight(f));
  expect(base).toBe('ground');
  expect(floorUnder(f, 'upper', base)).toBe('ground');
  expect(floorUnder(f, 'ground', base)).toBeNull();
  expect(floorUnder(f, 'cellar', base)).toBeNull();
});

test('the floors of other buildings that stand in the garden', () => {
  const beside = (view: string) => byHeight(floors).filter((k) => k !== view && standsBeside(floors, k, view, 'ground'));
  expect(beside('ground')).toEqual(['cottage', 'shed', 'loft']);
  expect(beside('cottage')).toEqual(['ground', 'shed']);       // the house's base floor carries the ground; the loft is not drawn
  expect(beside('loft')).toEqual(['ground', 'shed']);
});

test('a twin without building names is one group, as before', () => {
  const old = Object.fromEntries(Object.entries(floors).map(([k, f]) => [k, { z: f.z, of: '', building: f.building }]));
  expect(stack(old, '')).toEqual(byHeight(floors));
  expect(floorUnder(old, 'upper', 'ground')).toBe('cottage');
  expect(byHeight(floors).filter((k) => standsBeside(old, k, 'upper', 'ground'))).toEqual(['cottage', 'shed', 'loft']);
});
