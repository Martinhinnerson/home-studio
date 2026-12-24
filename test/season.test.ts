// Simulated seasons (#326): what a date does (foliage, snow, lights by the sun), growth, labels, and the builder's
// part (plants' planting dates and exterior lamps reach the viewer). The rendering is test/browser/seasons.ts.
import { describe, expect, test } from 'bun:test';
import { growthScale, leafSeason, plantedYear, resolveSeason, seasonLabel, seasonOf, seasonState, sizeAt } from '../src/viewer/season.ts';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { plantings } from '../src/core/plantings.ts';
import { plantingItems } from '../src/geom/planting.ts';

const STOCKHOLM = { latitude: 59.33, longitude: 18.06 };
const at = (iso: string) => new Date(iso);

describe('season state per date', () => {
  test('winter: bare deciduous trees, snow, lights on after sunset, the sun below the horizon', () => {
    const s = seasonState(at('2027-01-15T15:00:00Z'), STOCKHOLM);    // 16:00 in Stockholm, after sunset
    expect(s.season).toBe('winter');
    expect(s.bare).toBeGreaterThan(0.9);
    expect(s.snow).toBeGreaterThan(0.8);
    expect(s.sun.elevation).toBeLessThan(0);
    expect(s.lightsOn).toBe(true);
    expect(s.temperature).toBeLessThan(0);
  });
  test('a winter noon: snow but the lights off', () => {
    const s = seasonState(at('2027-01-15T11:00:00Z'), STOCKHOLM);
    expect(s.sun.elevation).toBeGreaterThan(0);
    expect(s.lightsOn).toBe(false);
    expect(s.snow).toBeGreaterThan(0.8);
  });
  test('summer: full crowns, no snow, a high sun; autumn tints in October', () => {
    const s = seasonState(at('2027-07-15T11:00:00Z'), STOCKHOLM);
    expect([s.season, s.bare, s.snow, s.frost, s.autumn, s.lightsOn]).toEqual(['summer', 0, 0, 0, 0, false]);
    expect(s.sun.elevation).toBeGreaterThan(45);
    const a = seasonState(at('2027-10-10T11:00:00Z'), STOCKHOLM);
    expect(a.season).toBe('autumn');
    expect(a.autumn).toBeGreaterThan(0.8);
    expect(a.bare).toBeLessThan(0.2);
    expect(a.snow).toBe(0);
  });
  test('little or no snow near the equator; the south has its seasons six months later', () => {
    expect(seasonState(at('2027-01-15T12:00:00Z'), { latitude: 30, longitude: 0 }).snow).toBe(0);
    expect(seasonOf(at('2027-07-15T12:00:00Z'), -34)).toBe('winter');
    expect(leafSeason(at('2027-04-20T12:00:00Z'), -34).autumn).toBeGreaterThan(0.5);
  });
  test('deterministic', () => {
    expect(seasonState(at('2027-03-01T08:00:00Z'), STOCKHOLM)).toEqual(seasonState(at('2027-03-01T08:00:00Z'), STOCKHOLM));
  });
  test('a season alone is its default day this year at noon; a date wins', () => {
    const now = new Date(2026, 11, 24, 9);
    const r = resolveSeason({ season: 'summer' }, now, STOCKHOLM);
    expect([r.season, r.date.getFullYear(), r.date.getMonth(), r.date.getHours()]).toEqual(['summer', 2026, 6, 12]);
    expect(resolveSeason({ date: '2027-01-15T15:00:00Z' }, now, STOCKHOLM).season).toBe('winter');
    expect(() => resolveSeason({ season: 'monsoon' as never }, now)).toThrow();
    expect(() => resolveSeason({ date: 'soon' }, now)).toThrow();
  });
});

describe('garden growth', () => {
  const now = at('2026-12-24T12:00:00Z');
  test('grows with the years since planting, from today\'s size', () => {
    expect(growthScale(2022, now, now, 25)).toBe(1);
    const later = growthScale(2022, at('2030-12-24T12:00:00Z'), now, 25);
    expect(later).toBeGreaterThan(1);
    expect(growthScale(2022, at('2024-12-24T12:00:00Z'), now, 25)).toBeLessThan(1);
    expect(growthScale('2022-05', at('2035-12-24T12:00:00Z'), now, 25)).toBeGreaterThan(later);
  });
  test('capped by the species\' mature size', () => {
    const cap = 1 / sizeAt(2026.97 - 2022, 25);
    expect(growthScale(2022, at('2060-01-01T00:00:00Z'), now, 25)).toBeCloseTo(cap, 2);
    expect(growthScale(2022, at('2090-01-01T00:00:00Z'), now, 25)).toBe(growthScale(2022, at('2060-01-01T00:00:00Z'), now, 25));
    expect(growthScale(2000, at('2040-01-01T00:00:00Z'), now, 10)).toBe(1);   // mature already
  });
  test('no or a bad date: no change', () => {
    expect(growthScale(undefined, now, now)).toBe(1);
    expect(growthScale('spring', at('2040-01-01T00:00:00Z'), now)).toBe(1);
    expect(plantedYear('2019-07-01')).toBeCloseTo(2019.5, 1);
  });
});

describe('labels', () => {
  test('say Simulated and not observed weather', () => {
    const d = at('2027-01-15T14:00:00Z');
    expect(seasonLabel('winter', d, 60)).toBe('Simulated: winter, 15 Jan 15:00 — not observed weather');
    expect(seasonLabel('winter', d, 60, true)).toContain('15 Jan 2027 15:00');
    expect(seasonLabel('summer', d)).toStartWith('Simulated: summer, ');
  });
});

describe('the builder tells the viewer', () => {
  const yaml = `floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 5]}
      - {from: [6, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
    lamps:
      - {entity: light.porch, kind: lantern, at: [3, -0.15], out: s}
      - {entity: light.hall, kind: ceiling, at: [3, 2.5]}
site:
  plot: [-10, -10, 16, 15]
  outdoor:
    - {type: tree, at: [-5, -5], r: 1.5, planted: 2021, name: Oak}
    - {type: tree, shape: conifer, at: [10, 10], r: 1}
  plantings:
    - {id: beds, species: shrub, area: [[8, -6], [12, -6], [12, -3], [8, -3]], planted: "2024-05-01"}
`;
  test('planting dates become node extras; exterior lamps are marked outdoor', async () => {
    const { house } = loadHouse(yaml, { dir: '.', lenient: true });
    const r = await build(house, { readFile: async () => { throw new Error('no files'); } });
    const nodes: any[] = [];
    const walk = (n: any) => { nodes.push(n); (n.children ?? []).forEach(walk); };
    for (const n of r.nodes) walk(n);
    const planted = nodes.filter((n) => n.extras?.planted);
    expect(planted.some((n) => n.extras.planted === '2021' && n.extras.mature === 25)).toBe(true);
    expect(planted.some((n) => n.extras.planted === '2024-05-01' && n.extras.mature === 5)).toBe(true);
    const lamps = Object.fromEntries((r.twin as any).lamps.map((l: any) => [l.entity, l]));
    expect(lamps['light.porch'].outdoor).toBe(true);
    expect(lamps['light.hall'].outdoor).toBeUndefined();
  });
  test('a planting\'s planted date is checked', () => {
    const fail = (m: string): never => { throw new Error(m); };
    expect(plantings([{ id: 'a', species: 'shrub', area: [[0, 0], [1, 0], [1, 1]], planted: 2020 }], fail)[0]!.planted).toBe('2020');
    expect(() => plantings([{ id: 'a', species: 'shrub', area: [[0, 0], [1, 0], [1, 1]], planted: 'last spring' }], fail)).toThrow('planted');
    expect(typeof plantingItems).toBe('function');
  });
});
