import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { pathProfile } from '../src/geom/path-profile.ts';
import { addPoint, clampAt, freeSpot, partsOf, pointsOf, preview, removePoint, setPoint, startShape, valueAt } from '../src/app/path-shape-logic.ts';

const YAML = `house: Shape
site:
  features:
    - type: driveway
      name: Drive   # keep the name
      points: [[0, 0], [20, 0]]
floors:
  - {id: g, z: 0, height: 2.5, walls: [{from: [0, 5], to: [4, 5], outer: true}]}
`;
const F = ['site', 'features', 0];
const open = (yaml = YAML) => HouseDocument.parse(yaml);
const feature = (d: HouseDocument) => d.house().site.features![0];
const slope = (x: number) => x / 10;   // ground rising 10 %

test('starting adds both ends at the ground; adding, moving and removing keep comments', () => {
  const d = open();
  startShape(d, F, 'height', feature(d), slope);
  expect(feature(d).profile!.stations).toEqual([{ at: 0, z: 0 }, { at: 20, z: 2 }]);
  expect(valueAt(feature(d), 'height', 5, slope)).toBe(0.5);
  const k = addPoint(d, F, 'height', feature(d), 8, 0.4);
  expect(k).toBe(1);
  expect(pointsOf(feature(d), 'height').map((p) => [p.s, p.value])).toEqual([[0, 0], [8, 0.4], [20, 2]]);
  setPoint(d, F, 'height', 1, 10, 0.5);
  setPoint(d, F, 'height', 1, null, 0.6);
  expect(feature(d).profile!.stations[1]).toEqual({ at: 10, z: 0.6 });
  removePoint(d, F, 'height', feature(d), 1);
  removePoint(d, F, 'height', feature(d), 1);
  removePoint(d, F, 'height', feature(d), 0);
  expect(feature(d).profile).toBeFalsy();
  expect(d.toString()).toContain('# keep the name');
  expect(d.toString()).not.toContain('profile');
});

test('a station at a point of the path stays there until moved along; other comments stay', () => {
  const d = open(YAML.replace('[20, 0]]', '[20, 0]]\n      profile:\n        max_slope: 8   # the garage\n        stations:\n          - {point: 0, z: 0}   # the road\n          - {point: 1, z: 2}'));
  setPoint(d, F, 'height', 1, null, 1.8);
  expect(feature(d).profile!.stations[1]).toEqual({ point: 1, z: 1.8 });
  setPoint(d, F, 'height', 1, 18, null);
  expect(feature(d).profile!.stations[1]).toEqual({ at: 18, z: 1.8 });
  expect(d.toString()).toContain('# the garage');
  expect(d.toString()).toContain('# the road');
});

test('parts carry their slope and the check\'s verdict', () => {
  const d = open();
  d.set([...F, 'profile'], { stations: [{ at: 0, z: 0 }, { at: 10, z: 0.5 }, { at: 20, z: 1.7 }], max_slope: 8 });
  const f = feature(d), parts = partsOf(f, pathProfile(f, slope, 0.25));
  expect(parts.map((p) => [p.from, p.to, Math.round(p.slope), p.tooSteep])).toEqual([[0, 10, 5, false], [10, 20, 12, true]]);
});

test('widths: the ends take today\'s width, so nothing changes', () => {
  const d = open();
  startShape(d, F, 'width', feature(d));
  expect(feature(d).widths).toEqual([{ at: 0, width: 3 }, { at: 20, width: 3 }]);
  expect(preview(feature(d), 'width', 1, 15, 4).widths![1]).toEqual({ at: 15, width: 4 });
  expect(feature(d).widths![1]).toEqual({ at: 20, width: 3 });
  removePoint(d, F, 'width', feature(d), 0);
  removePoint(d, F, 'width', feature(d), 0);
  expect(d.toString()).not.toContain('widths');
});

test('a point stays between its neighbours; a new one goes in the longest stretch', () => {
  const pts = [{ k: 0, s: 0, value: 0 }, { k: 1, s: 4, value: 0 }, { k: 2, s: 20, value: 0 }];
  expect(clampAt(pts, 1, -3, 20)).toBe(0.05);
  expect(clampAt(pts, 1, 25, 20)).toBe(19.95);
  expect(clampAt(pts, 2, 30, 20)).toBe(20);
  expect(freeSpot(pts, 20)).toBe(12);
  expect(freeSpot([], 20)).toBe(10);
});
