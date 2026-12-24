// O6 (#321): spatial language -> the shared filter -> matches with reasons. Fictional house, fake snapshot.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { parseQuery, runFilter, snapshotStates } from '../src/core/spatial-filter.ts';

const DIR = resolve(import.meta.dir, 'fixtures/find');
const { house, document } = loadHouse(readFileSync(`${DIR}/house.yaml`, 'utf8'), { lenient: true });
const raw = document.raw();
const states = snapshotStates([JSON.parse(readFileSync(`${DIR}/snap.json`, 'utf8'))]);
const ids = (text: string, s = states) => {
  const p = parseQuery(text, house, raw);
  expect([p.questions, p.unknown]).toEqual([[], []]);
  return runFilter(p.filter, house, raw, s).rows.map((r) => r.id);
};

describe('find', () => {
  test('west-facing open windows: facing from the walls, state from the snapshot, each reason given', () => {
    const p = parseQuery('west-facing open windows', house, raw);
    expect(p.filter).toEqual({ facing: { dir: 'W' }, state: ['open'], kind: ['window'] });
    expect(p.terms.map((t) => t.text)).toEqual(['west', 'open', 'windows']);
    const r = runFilter(p.filter, house, raw, states);
    expect(r.rows.map((x) => x.id)).toEqual(['ground.walls[3].openings[0]', 'upper.walls[3].openings[1]']);   // bed1's west window is closed, the kitchen's faces east
    expect(r.rows[0].why).toEqual(['window', 'faces W (270°)', 'open (binary_sensor.living_window = on)']);
    expect(runFilter(p.filter, house, raw).total).toBe(0);   // no snapshot: no state can match
  });

  test('site north turns the compass', () => {
    const turned = loadHouse(readFileSync(`${DIR}/house.yaml`, 'utf8').replace('site: {ground: false}', 'site: {ground: false, geo: {lat: 59, lon: 18, north_deg: 90}}'), { lenient: true });
    const p = parseQuery('north facing windows', turned.house, turned.document.raw());
    // +y points east, so the plan's west wall faces north
    expect(runFilter(p.filter, turned.house, turned.document.raw()).rows.map((r) => r.id)).toEqual(['ground.walls[3].openings[0]', 'upper.walls[3].openings[0]', 'upper.walls[3].openings[1]']);
  });

  test('near the entrance: the front door, 2 m unless said, stated as an assumption', () => {
    const p = parseQuery('lamps near the entrance', house, raw);
    expect(p.filter.near).toEqual({ target: 'entrance', distance: 2 });
    expect(p.assumptions.join(' ')).toContain('within 2 m');
    expect(ids('lamps near the entrance')).toEqual(['ground:lamp:hall-lamp']);
    expect(ids('lamps within 7 m of the entrance')).toEqual(['ground:lamp:hall-lamp', 'ground:lamp:kitchen-spots', 'ground:lamp:living-lamp']);
  });

  test('ambiguous and unknown terms come back before running', () => {
    const p = parseQuery('lamps in the bedroom', house, raw);
    expect(p.questions).toEqual([{ term: 'bedroom', message: "'bedroom' fits 3 rooms: which one?", options: ['upper/bed1', 'upper/bed2', 'upper/bed3'] }]);
    expect(ids('lamps in the bedrooms')).toEqual(['upper:lamp:bedroom-3-lamp']);   // plural: every bedroom, said as assumed
    expect(parseQuery('windows near', house, raw).questions[0].term).toBe('near');
    expect(parseQuery('frobnicated windows', house, raw).unknown).toEqual(['frobnicated']);
  });

  test('Swedish phrases', () => {
    expect(parseQuery('fönster mot väster på övervåningen', house, raw).filter).toEqual({ kind: ['window'], facing: { dir: 'W' }, floor: ['upper'] });
    expect(ids('fönster mot väster på övervåningen')).toEqual(['upper.walls[3].openings[0]', 'upper.walls[3].openings[1]']);
    expect(ids('tända lampor nära entrén')).toEqual(['ground:lamp:hall-lamp']);
  });

  test('rooms without a temperature sensor', () => {
    expect(ids('rooms without a temperature sensor')).toEqual(['ground/kitchen', 'upper/bed1', 'upper/bed2']);
    expect(ids('rum utan temperaturgivare')).toEqual(['ground/kitchen', 'upper/bed1', 'upper/bed2']);
  });
});
