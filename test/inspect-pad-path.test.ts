// #528: a graded path crossing a flat terrain pad at another height dips or bumps; inspect/tour and check say where and by how much.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { padPathFindings } from '../src/core/inspect/terrain.ts';

const make = (padH: number, endZ = 0.5) => loadHouse(`house: Pad path
site:
  grade: 0
  plot: [0, 0, 30, 20]
  terrain:
    step: 0.5
    lines:
      - {name: Terrace, points: [[10, 5], [18, 5], [18, 15], [10, 15]], closed: true, flat: true, h: ${padH}}
  features:
    - {type: path, name: Drive, points: [[2, 10], [26, 10]], width: 2, profile: {stations: [{at: 0, z: 0.5}, {at: 24, z: ${endZ}}], landings: []}}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [20, 16], to: [24, 16], outer: true}
      - {from: [24, 16], to: [24, 19], outer: true}
      - {from: [24, 19], to: [20, 19], outer: true}
      - {from: [20, 19], to: [20, 16], outer: true}
`, { lenient: true }).house;

test('a path at 0.5 m over a pad held at 0.4 m is reported with the pad, place and difference', () => {
  const h = make(0.4);
  const f = padPathFindings(h);
  expect(f.length).toBe(1);
  expect(f[0].severity).toBe('medium');
  expect(f[0].size).toBeCloseTo(0.1, 2);
  expect(f[0].reason).toMatch(/Drive.*0\.10 m above the flat pad Terrace/);
  expect(inspectHouse(h).findings.some((x) => x.detector === 'terrain' && x.reason.includes('Drive'))).toBe(true);
});

test('a 30 cm step is high', () => { expect(padPathFindings(make(0.2))[0].severity).toBe('high'); });

test('a path whose profile matches the pad, or a difference of 3 cm, is clean', () => {
  expect(padPathFindings(make(0.5))).toEqual([]);
  expect(padPathFindings(make(0.53))).toEqual([]);
});

test('a path that misses the pad is clean', () => {
  const h = make(0.2);
  h.site.terrain!.lines[0].points = [[10, 14], [18, 14], [18, 18], [10, 18]];
  expect(padPathFindings(h)).toEqual([]);
});
