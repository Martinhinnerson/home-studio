// "Line up with the map" (#763): the arithmetic of moving and turning the plot over a map, catching on a street or a
// neighbour, fitting a drawn road, and the one edit it makes. Made-up places round a public square.
import { describe, expect, test } from 'bun:test';
import { latLonToModel, modelToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { placed } from '../src/core/map-fit.ts';
import { fitRoad, geoAt, geoChange, joinStreets, mapTargets, northOnPlan, onPlan, plotLines, poseOfGeo, slide, snapPose, startAt, turnedBy, worthFitting, type Pose } from '../src/core/map-align.ts';
import type { P2 } from '../src/core/spec.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';

const geo: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 12, anchor: [1, 2] };
const pivot: P2 = [4, 3];
const near = (a: readonly number[], b: readonly number[], by = 0.02) => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThan(by));
const start = startAt(geo, pivot);

describe('positions', () => {
  test('the start gives the position back, and says nothing changed', () => {
    const g = geoAt(start, start.pose, geo.anchor);
    expect([g.lat, g.lon, g.north]).toEqual([geo.lat, geo.lon, geo.north]);
    expect(geoChange(start, start.pose, geo)).toBeNull();
  });
  test('a move and a turn, and back: every point lands where it should', () => {
    const pose: Pose = { north: 352.4, at: [7.5, -3.25] }, g = geoAt(start, pose, geo.anchor);
    // the plot's middle has moved by just that much east and north
    const a = modelToLatLon(geo, pivot), b = modelToLatLon(g, pivot), east = latLonToModel({ lat: a[0], lon: a[1], north: 0, anchor: [0, 0] }, b[0], b[1]);
    near(east, [7.5, -3.25]);
    for (const p of [[0, 0], [20, -8], [-11, 30]] as P2[]) near(latLonToModel(start.frame, ...modelToLatLon(g, p)), placed(p, pose, pivot));
    const back = poseOfGeo(start, g);
    expect(Math.abs(turnedBy(back.north, pose.north))).toBeLessThan(0.006);
    near(back.at, pose.at);
  });
  test('the bearing is left out when only moved', () => {
    expect(geoChange(start, { north: 12, at: [1, 0] }, geo)).not.toHaveProperty('north_deg');
    expect(geoChange(start, { north: 13.456, at: [0, 0] }, geo)!.north_deg).toBe(13.46);
  });
  test('turned through north', () => {
    expect(turnedBy(350, 10)).toBe(20);
    expect(turnedBy(10, 350)).toBe(-20);
  });
  test('the map slides the way the plot does not', () => {
    const pose: Pose = { north: 30, at: [5, 9] }, to = geoAt(start, pose, geo.anchor), s = slide(geo, to), r = s.turn * Math.PI / 180;
    for (const p of [[0, 0], [40, 10], [-25, 60]] as P2[]) {
      const [lat, lon] = modelToLatLon(geo, p);                                    // a place on the map, drawn at p before
      const now: P2 = [p[0] * Math.cos(r) - p[1] * Math.sin(r) + s.by[0], p[0] * Math.sin(r) + p[1] * Math.cos(r) + s.by[1]];
      near(now, latLonToModel(to, lat, lon));
    }
  });
  test('a map point on the plan is the way back of placed()', () => {
    const pose: Pose = { north: 77, at: [-3, 4] };
    near(onPlan(placed([12, -5], pose, pivot), pose, pivot), [12, -5], 1e-9);
    const n = northOnPlan(77), o = placed(pivot, pose, pivot), q = placed([pivot[0] + n[0], pivot[1] + n[1]], pose, pivot);
    near([q[0] - o[0], q[1] - o[1]], [0, 1], 1e-9);
  });
});

const road: P2[] = [[-10, 20], [18, 20]], ring: P2[] = [[-10, -10], [18, -10], [18, 18], [-10, 18]];
const flat: Pose = { north: 0, at: pivot };      // the map's metres are the plan's here
describe('catching', () => {
  const lines = plotLines([road], ring);
  test('a road near a street goes onto it and turns with it', () => {
    const street: P2[] = [[-60, 18], [60, 24]], s = snapPose(flat, pivot, lines, mapTargets([street], [], ring), { deg: 4, m: 2 }, 'move')!;
    expect([s.line.kind, s.target.kind, s.inLine]).toEqual(['road', 'street', true]);
    const slope = 6 / 120;
    for (const p of road) { const [x, y] = placed(p, s.pose, pivot); expect(Math.abs(y - (21 + slope * x))).toBeLessThan(1e-6); }
    expect(turnedBy(0, s.pose.north)).toBeCloseTo(-Math.atan(slope) * 180 / Math.PI, 6);
  });
  test('not from afar, not askew, and not past the end of the street', () => {
    const reach = { deg: 4, m: 2 };
    for (const street of [[[-60, 25], [60, 25]], [[-60, 5], [60, 35]], [[40, 20], [90, 20]]] as P2[][]) expect(snapPose(flat, pivot, lines, mapTargets([street], [], ring), reach, 'move')).toBeNull();
  });
  test('an edge goes in line with a neighbour it is parallel to; the building on the plot is the house, and left out', () => {
    const neighbour: P2[] = [[30, -9.4], [40, -9.4], [40, 2], [30, 2]], own: P2[] = [[0, -9.7], [9, -9.7], [9, 6], [0, 6]];
    const s = snapPose(flat, pivot, lines, mapTargets([], [neighbour, own], ring), { deg: 4, m: 1 }, 'move')!;
    expect(s.target.a[0]).toBeGreaterThan(20);
    near(s.pose.at, [4, 3.6], 1e-9);
    expect(mapTargets([], [neighbour, own], ring)).toHaveLength(4);
  });
  test('turning: parallel only, the place stays', () => {
    const s = snapPose({ north: 3, at: [5, 4] }, pivot, lines, mapTargets([[[-60, 30], [60, 30]]], [], ring), { deg: 4, m: 1 }, 'turn')!;
    expect(s.pose.north).toBeCloseTo(0, 9);
    expect(s.pose.at).toEqual([5, 4]);
    expect(s.inLine).toBe(false);
  });
});

describe('Fit to the road', () => {
  // a street with a slow bend, cut at a crossing as the map does, seen from a plot that is off by a known amount
  const bend = (x: number): P2 => [x, 20 + 0.002 * x * x], xs = Array.from({ length: 41 }, (_, i) => -80 + i * 4);
  const streets: P2[][] = [xs.slice(0, 18).map(bend), xs.slice(17).map(bend).reverse(), [[-12, 13], [-12, 80]], [[-80, 75], [80, 78]]];
  const drawn = xs.filter((x) => Math.abs(x) <= 24).map(bend);
  test('finds the way back', () => {
    const start: Pose = { north: 5, at: [2, -3.4] }, f = fitRoad(start, pivot, [drawn], streets)!;
    expect(worthFitting(f)).toBe(true);
    expect(f.rms).toBeLessThan(0.05);
    expect(f.off).toBeGreaterThan(1);
    for (const p of drawn) { const [x, y] = placed(p, f.pose, pivot); expect(Math.abs(y - bend(x)[1])).toBeLessThan(0.15); }
    expect(Math.abs(f.turn + 5)).toBeLessThan(2);                      // a bend this slow leaves the turn a little free
    expect(worthFitting(fitRoad(f.pose, pivot, [drawn], streets))).toBe(false);
  });
  test('a straight road keeps its place along the street', () => {
    const f = fitRoad(flat, pivot, [road], [[[-90, 23], [90, 23]]])!;
    near(f.pose.at, [4, 6], 1e-3);
    expect(f.off).toBeCloseTo(3, 6);
  });
  test('no street near, one across, or no road: nothing to offer', () => {
    expect(fitRoad(flat, pivot, [road], [[[-90, 90], [90, 90]]])).toBeNull();
    expect(fitRoad(flat, pivot, [road], [[[4, -90], [4, 90]]])).toBeNull();
    expect(fitRoad(flat, pivot, [], streets)).toBeNull();
    expect(worthFitting(null)).toBe(false);
  });
  test('streets are joined where they go on, not round a corner', () => {
    expect(joinStreets(streets).map((s) => s.length).sort((a, b) => a - b)).toEqual([2, 2, 41]);
  });
});

test('the edit changes site.geo alone, and comments and everything else stay', () => {
  const text = `house: Square # ours
site:
  geo: {lat: 59.32507, lon: 18.07078, north_deg: 12, anchor: [1, 2]} # from the map
  plot: [-10, -10, 18, 18] # paced out
  features:
    - {type: road, points: [[-10, 20], [18, 20]], width: 5}
floors:
  - {id: g, name: Ground, z: 0, walls: [{from: [0, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 6], outer: true}, {from: [8, 6], to: [0, 6], outer: true}, {from: [0, 6], to: [0, 0], outer: true}], rooms: []}
`;
  const doc = HouseDocument.parse(text), before = doc.raw(), change = geoChange(start, { north: 14.25, at: [3, -1] }, geo)!;
  applyCommands(doc, [{ op: 'site.set', geo: change } as EditCommand]);
  const after = doc.raw(), lines = doc.toString().split('\n');
  expect(after.site.geo).toEqual({ ...change, anchor: [1, 2] });
  expect({ ...after, site: { ...after.site, geo: null } }).toEqual({ ...before, site: { ...before.site, geo: null } });
  expect(text.split('\n').filter((l, i) => l !== lines[i])).toHaveLength(1);
  expect(lines[2]).toContain('# from the map');
});
