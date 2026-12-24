import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { HouseDocument, loadHouse } from '../src/core/index.ts';
import { analyseFoundation, compareFoundations } from '../src/geom/foundation.ts';
import { siteSurface } from '../src/geom/cut-fill.ts';

const TEXT = readFileSync(new URL('fixtures/terrain/hillside-walkout.yaml', import.meta.url), 'utf8');
const load = (t = TEXT) => loadHouse(t).house;

test('default is the current behaviour: no foundation key, slab, floors where they are', () => {
  const h = load();
  expect(h.foundation).toBeUndefined();
  const r = analyseFoundation(h)!;
  expect(r.type).toBe('slab');
  expect(r.floor).toEqual({ min: -2.7, max: -2.7 });
});

test('a foundation block normalizes and rejects bad input', () => {
  const h = load(TEXT.replace('floors:', 'foundation: {type: stepped, axis: y, steps: [{at: 5, level: 1}, {at: 2, level: 0.5}], level: -2.7}\nfloors:'));
  expect(h.foundation).toEqual({ type: 'stepped', level: -2.7, axis: 'y', steps: [{ at: 2, level: 0.5 }, { at: 5, level: 1 }] });
  expect(() => load(TEXT.replace('floors:', 'foundation: {type: bunker}\nfloors:'))).toThrow();
});

test('Hillside, slab: ground above the floor is flagged and the garden door is a single step', () => {
  const r = analyseFoundation(load())!;
  expect(r.holes.needsExcavation).toBe(true);
  expect(r.holes.area).toBeGreaterThan(50);
  expect(r.warnings.join(' ')).toMatch(/excavation/);
  expect(r.cut).toBeGreaterThan(50);
  expect(r.doors).toHaveLength(1);
  expect(r.doors[0]).toMatchObject({ kind: 'step', steps: 1, ramp: true });
  expect(r.doors[0].rise).toBeCloseTo(0.07, 2);
  expect(r.exposed.min).toBeLessThan(0);
});

test('slab vs piers with the floor at the entry level: slab fills, piers dig nothing much, pier heights match the ground', () => {
  const h = load(); h.foundation = { type: 'slab', level: 0 };
  const c = compareFoundations(h, ['slab', 'piers'])!;
  const [slab, piers] = c.rows;
  expect(slab.fill).toBeGreaterThan(100);
  expect(slab.cut).toBeLessThan(1);
  expect(piers.fill).toBe(0);
  expect(piers.cut).toBeLessThan(slab.fill / 10);
  const ground = siteSurface(h.site);
  expect(piers.piers!.count).toBe(30);
  expect(piers.piers!.max).toBeCloseTo(0 - ground(0, 0), 2);   // the south-west pier is on the lowest ground
  expect(piers.piers!.min).toBeCloseTo(0 - Math.max(ground(0, 8), ground(10, 8)), 1);
  expect(slab.doors[0].rise).toBeCloseTo(2.77, 2);
  expect(slab.doors[0].kind).toBe('stairs');
  expect(c.table).toMatch(/slab\s+piers/);
});

test('a door below the ground is buried; a short pier is counted', () => {
  const h = load(); h.foundation = { type: 'piers', level: -3.2, crawl: 0.4 };
  const r = analyseFoundation(h)!;
  expect(r.doors[0].kind).toBe('buried');
  expect(r.piers!.short).toBeGreaterThan(0);
  expect(r.warnings.join(' ')).toMatch(/buried|ground is/);
});

test('walkout puts the floor just above the lowest ground, stepped follows its steps', () => {
  const w = analyseFoundation(load(), { type: 'walkout' })!;
  expect(w.floor.min).toBeCloseTo(-2.77 + 0.15, 2);
  expect(w.doors[0].rise).toBeCloseTo(0.15, 2);
  const s = analyseFoundation(load(), { type: 'stepped', axis: 'y', level: -2.7, steps: [{ at: 4, level: 1.2 }] })!;
  expect(s.floor).toEqual({ min: -2.7, max: -1.5 });
});

test('reversible: setting the strategy and removing it gives byte-identical text and an identical house', () => {
  const doc = HouseDocument.parse(TEXT);
  const before = doc.house();
  doc.set(['foundation'], { type: 'piers', crawl: 0.5 });
  expect(doc.house().foundation).toEqual({ type: 'piers', crawl: 0.5 });
  expect(doc.toString()).not.toBe(TEXT);
  doc.remove(['foundation']);
  expect(doc.toString()).toBe(TEXT);
  expect(JSON.stringify(doc.house())).toBe(JSON.stringify(before));
});

test('a walk-out is dug in by design: no excavation warning, its buried perimeter wall counted as a retaining wall (#521)', () => {
  const h = load(); h.foundation = { type: 'walkout', level: -2.7 };
  const r = analyseFoundation(h)!;
  expect(r.holes).toMatchObject({ needsExcavation: false, retained: true });
  expect(r.holes.maxDepth).toBeGreaterThan(2);
  expect(r.warnings.join(' ')).not.toMatch(/excavation/);
  const q = r.quantities, rw = q.retaining!;
  expect(rw.length).toBeCloseTo(r.exposed.buriedLength, 3);
  expect(rw.maxHeight).toBeCloseTo(-r.exposed.min, 2);
  expect(rw.volume).toBeCloseTo(rw.length * rw.height * rw.thickness, 1);
  expect(q.concrete).toBeCloseTo(q.slab.volume + q.wall.volume + rw.volume, 2);
  // a slab at the same level has no such wall and still needs digging out
  expect(analyseFoundation(h, { type: 'slab' })!.quantities.retaining).toBeUndefined();
  // dug in past its storey (the floor above lower than the ground): the floor above is buried too, which is a problem again
  const low = load(TEXT.replace('    z: 0\n    height: 2.55', '    z: -0.5\n    height: 2.55')); low.foundation = { type: 'walkout', level: -2.7 };
  const d = analyseFoundation(low)!;
  expect(d.holes).toMatchObject({ needsExcavation: true, retained: false });
  expect(d.warnings.join(' ')).toMatch(/past its storey/);
});
