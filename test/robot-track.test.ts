// The neutral robot model (#948): the fit from a robot's own map, GPS, the trail and how old it is, and `track:` in the
// house file. Every number here is made up.
import { describe, expect, test } from 'bun:test';
import { modelToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import schema from '../schema/house.schema.json';
import { addToTrail, applyFit, composeFits, EMPTY_TRAIL, fitFromPairs, fitHeading, fromCalibration, fromGeo, linesLength, robotActivity, robotFreshness, STALE_MS, TRACK_SOURCES, trackProblem,
  trailHeading, type RobotMapFit } from '../src/core/robot-track.ts';
import type { P2 } from '../src/core/spec.ts';

const near = (a: readonly number[], b: readonly number[], d = 0.001) => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThan(d));
const pairs = (f: RobotMapFit, pts: P2[]) => pts.map((from) => ({ from, to: applyFit(f, from) }));

describe('the fit from the robot\'s map to the house', () => {
  const own: P2[] = [[25500, 25500], [27100, 25600], [25900, 28800]];           // millimetres, as many vacuums count
  test('three pairs give a fourth point back within 1 mm', () => {
    const f: RobotMapFit = { offset: [-3.2, 7.4], rotate: 37, scale: 0.001 };
    const got = fitFromPairs(pairs(f, own))!;
    near(applyFit(got.fit, [24000, 23000]), applyFit(f, [24000, 23000]));
    expect(got.fit.mirror).toBeUndefined();
    expect(got.error).toBeLessThan(1e-6);
  });
  test('two pairs with a quarter turn', () => {
    const got = fitFromPairs([{ from: [0, 0], to: [2, 1] }, { from: [4, 0], to: [2, 5] }])!;
    expect(got.fit.rotate).toBeCloseTo(90, 6);
    expect(got.fit.scale).toBeCloseTo(1, 9);
    near(applyFit(got.fit, [0, 3]), [-1, 1]);
  });
  test('a mirrored map is found with three pairs, and told with two', () => {
    const f: RobotMapFit = { offset: [5, 2], rotate: -120, scale: 0.05, mirror: true };
    const three = fitFromPairs(pairs(f, [[10, 10], [90, 20], [40, 70]]))!;
    expect(three.fit.mirror).toBe(true);
    near(applyFit(three.fit, [5, 88]), applyFit(f, [5, 88]));
    near(applyFit(fitFromPairs(pairs(f, [[10, 10], [90, 20]]), true)!.fit, [5, 88]), applyFit(f, [5, 88]));
  });
  test('a pair that is wrong shows in its residual; points on each other give none', () => {
    const p = pairs({ offset: [0, 0], rotate: 0, scale: 1 }, [[0, 0], [5, 0], [5, 5], [0, 5]]);
    p[2]!.to = [5.8, 5];
    const got = fitFromPairs(p)!;
    expect(Math.max(...got.residuals)).toBe(got.residuals[2]!);
    expect(got.error).toBeGreaterThan(0.1);
    expect(fitFromPairs([{ from: [1, 1], to: [0, 0] }, { from: [1, 1], to: [2, 2] }])).toBeNull();
    expect(fitFromPairs([p[0]!])).toBeNull();
  });
  test('fits after each other, and headings through them', () => {
    const a: RobotMapFit = { offset: [3, 4], rotate: 25, scale: 2, mirror: true }, b: RobotMapFit = { offset: [-1, 6], rotate: 70, scale: 0.1, mirror: true };
    const both = composeFits(a, b);
    near(applyFit(both, [7, -2]), applyFit(b, applyFit(a, [7, -2])), 1e-9);
    // a heading is where a step that way goes
    for (const f of [a, both]) {
      const o = applyFit(f, [0, 0]), p = applyFit(f, [Math.cos(0.7), Math.sin(0.7)]);
      expect(fitHeading(f, 0.7 * 180 / Math.PI)).toBeCloseTo((Math.atan2(p[1] - o[1], p[0] - o[0]) * 180 / Math.PI + 360) % 360, 6);
    }
  });
  test('calibration points of a map card, from the vacuum to the picture\'s pixels', () => {
    const got = fromCalibration([{ vacuum: { x: 25500, y: 25500 }, map: { x: 100, y: 200 } }, { vacuum: { x: 26500, y: 25500 }, map: { x: 120, y: 200 } }, { vacuum: { x: 25500, y: 26500 }, map: { x: 100, y: 180 } }])!;
    near(applyFit(got.fit, [26500, 26500]), [120, 180], 1e-6);
    expect(got.fit.mirror).toBe(true);                                           // a picture's y grows downwards
    expect(fromCalibration([{ vacuum: { x: 1, y: 2 } }])).toBeNull();
    expect(fromCalibration('no')).toBeNull();
  });
});

describe('GPS through site.geo', () => {
  const geo = (north: number): SiteGeo => ({ lat: 59, lon: 18, north, anchor: [0, 0] });
  const [lat, lon] = modelToLatLon(geo(0), [10, 0]);                              // 10 m east of the anchor
  test('10 m east lands at [10, 0]', () => near(fromGeo(geo(0)).point(lat, lon), [10, 0]));
  test('and turns with north_deg 30', () => {
    near(fromGeo(geo(30)).point(lat, lon), [10 * Math.cos(Math.PI / 6), 10 * Math.sin(Math.PI / 6)]);
    expect(fromGeo(geo(30)).heading(90)).toBeCloseTo(30, 9);                      // eastwards
    expect(fromGeo(geo(30)).heading(30)).toBeCloseTo(90, 9);                      // along +y
  });
  test('with the robot\'s own correction', () => near(fromGeo(geo(0), { offset: [0.4, -0.2], rotate: 0, scale: 1 }).point(lat, lon), [10.4, -0.2]));
});

describe('the trail', () => {
  const walk = (steps: [number, number, number][], o = {}) => steps.reduce((t, [x, y, s]) => addToTrail(t, [x, y], s * 1000, o), EMPTY_TRAIL);
  test('a point only after 0.15 m', () => {
    expect(walk([[0, 0, 0], [0.1, 0, 1], [0.2, 0, 2], [0.21, 0, 3]]).lines).toEqual([[[0, 0], [0.2, 0]]]);
  });
  test('breaks at a gap of over a minute and at a jump of over 5 m', () => {
    expect(walk([[0, 0, 0], [1, 0, 10], [4, 0, 75], [5, 0, 80], [15, 0, 82]]).lines).toEqual([[[0, 0], [1, 0]], [[4, 0], [5, 0]], [[15, 0]]]);
  });
  test('one that stood still a long while goes on from there', () => {
    expect(walk([[0, 0, 0], [1, 0, 10], [1.4, 0, 900], [2, 0, 905]]).lines).toHaveLength(1);
  });
  test('a long step it had the time to drive is no jump, when the speed is given', () => {
    const steps: [number, number, number][] = [[0, 0, 0], [20, 0, 50], [60, 0, 60]];
    expect(walk(steps).lines).toHaveLength(3);
    expect(walk(steps, { speed: 0.7 }).lines).toEqual([[[0, 0], [20, 0]], [[60, 0]]]);
  });
  test('keeps at most 2000 points, the newest, and takes nothing older than the last', () => {
    let t = EMPTY_TRAIL;
    for (let i = 0; i < 2600; i++) t = addToTrail(t, [i % 700 ? (i % 700) * 0.2 : 500, i], i * 100);
    expect(t.count).toBe(2000);
    expect(t.lines.flat()).toHaveLength(2000);
    expect(t.lines.flat().at(-1)![1]).toBe(2599);
    expect(addToTrail(t, [0, 0], 5)).toBe(t);
  });
  test('its length and the way it drove last', () => {
    const t = walk([[0, 0, 0], [3, 0, 5], [3, 4, 10]]);
    expect(linesLength(t.lines)).toBeCloseTo(7, 9);
    expect(trailHeading(t)).toBeCloseTo(90, 9);
    expect(trailHeading(walk([[0, 0, 0]]))).toBeUndefined();
  });
});

describe('what it is doing and how old that is', () => {
  test('stale after 2 minutes at work, never in the dock (nothing changes there); never heard is unknown', () => {
    const at = '2026-06-01T10:00:00Z', t = Date.parse(at);
    expect(robotFreshness(at, t + 119e3, 'working')).toBe('ok');
    expect(robotFreshness(at, t + 121e3, 'working')).toBe('stale');
    expect(robotFreshness(at, t + 121e3, 'docked')).toBe('ok');
    expect(robotFreshness(at, t + STALE_MS.paused + 1, 'paused')).toBe('stale');
    expect(robotFreshness('', t, 'working')).toBe('unknown');
  });
  test('the states of mowers and vacuums', () => {
    const says = (s: string) => robotActivity(s);
    expect(['mowing', 'cleaning', 'segment_cleaning', 'leaving_dock', 'on'].map(says)).toEqual(Array(5).fill('working'));
    expect(['returning', 'going_home', 'return_to_dock'].map(says)).toEqual(Array(3).fill('returning'));
    expect(['docked', 'charging', 'parked_in_cs'].map(says)).toEqual(Array(3).fill('docked'));
    expect([says('paused'), says('idle'), says('error'), says('unavailable'), robotActivity(undefined)]).toEqual(['paused', 'paused', 'error', 'unknown', 'unknown']);
  });
});

describe('track: in the house file', () => {
  test('what is wrong is said', () => {
    const ok = { source: 'gps', entity: 'device_tracker.mower' };
    expect(trackProblem(ok, 'mower')).toBeUndefined();
    expect(trackProblem({ source: 'sensors', position: { x: 'sensor.a', y: 'sensor.b' }, map: { offset: [1, 2], rotate: 90, scale: 0.001, mirror: true } }, 'vacuum')).toBeUndefined();
    expect(trackProblem(ok, 'screen')).toContain('mower');
    for (const [bad, word] of [[{ source: 'magic' }, 'source'], [{ source: 'gps' }, 'device_tracker'], [{ ...ok, color: 1 }, 'color'], [{ ...ok, map: { scale: 0 } }, 'scale'],
      [{ ...ok, position: { lat: 'sensor.a' } }, 'position'], [{ source: 'sensors', position: { lat: 'sensor.a', lon: 'sensor.b' } }, 'sensors'], [{ ...ok, floors: { a: 1 } }, 'floors'], ['x', 'mapping']] as const) {
      expect(trackProblem(bad, 'mower')).toContain(word);
    }
  });
  const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
  const twinOf = async (text: string): Promise<any> => (await build(loadHouse(text).house, { readFile: () => { throw new Error('no files'); }, now: new Date(0) })).twin;
  const track = { source: 'gps', entity: 'device_tracker.mower' };

  test('device.add and device.set take it, null removes it, and twin.json lists the robots', async () => {
    const r = stageCommands(source, [
      { op: 'device.add', floor: 'site', kind: 'mower', type: 'box', name: 'Mower', at: [9, 2], entity: 'lawn_mower.mower', track },
      { op: 'device.add', floor: 'upper', kind: 'vacuum', type: 'cylinder', name: 'Vacuum', at: [1, 1], entity: 'vacuum.robot', track: { source: 'sensors', position: { x: 'sensor.x', y: 'sensor.y' }, map: { scale: 0.001 } } },
    ] as any);
    const twin = await twinOf(r.document.toString());
    expect(twin.robots).toEqual([
      { id: 'upper:cylinder:vacuum', kind: 'vacuum', floor: 'upper', name: 'Vacuum', at: [1, 1], entity: 'vacuum.robot', track: { source: 'sensors', position: { x: 'sensor.x', y: 'sensor.y' }, map: { offset: [0, 0], rotate: 0, scale: 0.001 } } },
      { id: 'site:box:mower', kind: 'mower', floor: 'site', name: 'Mower', at: [9, 2], entity: 'lawn_mower.mower', track },
    ]);
    const off = stageCommands(r.document.toString(), [{ op: 'device.set', id: 'site:box:mower', track: null }] as any);
    expect(off.document.raw().site.outdoor[0].track).toBeUndefined();
    expect(() => stageCommands(r.document.toString(), [{ op: 'device.set', id: 'site:box:mower', track: { source: 'gps' } }] as any)).toThrow(/device_tracker/);
    expect(() => stageCommands(source, [{ op: 'device.add', floor: 'main', kind: 'screen', at: [1, 1], track }] as any)).toThrow(/only a device of kind/);
  });
  test('a house without one gets no key; a wrong one does not load; the schema knows the sources', async () => {
    expect('robots' in await twinOf(source)).toBe(false);
    expect(() => loadHouse(source.replace('site: {ground: false}', 'site: {ground: false, outdoor: [{type: box, kind: mower, at: [1, 1], track: {source: gps}}]}'))).toThrow(/site.outdoor\[0\]: track/);
    expect((schema as any).$defs.track.properties.source.enum).toEqual([...TRACK_SOURCES]);
  });
});
