// A robot's place from Home Assistant's states (#950): made-up states near a made-up anchor (59.0000, 18.0000), shaped as
// Home Assistant's device trackers give them. No connection to any Home Assistant but the made-up one.
import { describe, expect, test } from 'bun:test';
import { RobotWatch } from '../src/core/robot-adapters/watch.ts';
import { StateTracker, HISTORY_MS, type HeardState } from '../src/core/robot-adapters/gps.ts';
import type { RobotDevice } from '../src/core/robot-track.ts';
import { loadHouse } from '../src/core/index.ts';
import { houseChecks } from '../src/core/house-checks.ts';
import { attributeAllowList, compactState } from '../src/ha/live.ts';
import { placesFrom, placesMessage } from '../src/ha/places.ts';
import { historyFrom } from '../src/ha/panel-live.ts';
import { usedEntities } from '../src/ha/match.ts';

const geo = { lat: 59, lon: 18, north: 0, anchor: [0, 0] as [number, number], elevation: 0 } as any;
const M_LAT = 111_412, M_LON = 57_470;                     // metres a degree at 59 N, near enough here
const lat = (y: number) => 59 + y / M_LAT, lon = (x: number) => 18 + x / M_LON;
const T0 = Date.parse('2030-06-01T10:00:00Z'), iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const robot = (over: Partial<RobotDevice['track']> = {}, more: Partial<RobotDevice> = {}): RobotDevice =>
  ({ id: 'm', kind: 'mower', floor: 'site', name: 'Mower', at: [0, 0], entity: 'lawn_mower.m', track: { source: 'gps', entity: 'device_tracker.m', ...over }, ...more });
const at = (x: number, y: number, s: number, extra: Record<string, unknown> = {}): HeardState =>
  ({ state: 'home', attributes: { latitude: lat(y), longitude: lon(x), gps_accuracy: 0.05, ...extra }, last_updated: iso(s) });
const mowing: HeardState = { state: 'mowing', attributes: {}, last_updated: iso(0) };
const near = (p: readonly number[], x: number, y: number) => { expect(Math.abs(p[0]! - x)).toBeLessThan(0.05); expect(Math.abs(p[1]! - y)).toBeLessThan(0.05); };
const say = (t: StateTracker, s: HeardState, m: HeardState | undefined = mowing) => t.hear({ 'device_tracker.m': s, 'lawn_mower.m': m });

describe('a device tracker', () => {
  test('three updates make a line of three points where they are', () => {
    const t = new StateTracker(robot(), geo);
    say(t, at(2, 1, 0)); say(t, at(5, 1, 10)); say(t, at(5, 4, 20));
    const k = t.track(T0 + 22e3)!;
    expect(k.trail).toHaveLength(1);
    expect(k.trail[0]).toHaveLength(3);
    [[2, 1], [5, 1], [5, 4]].forEach(([x, y], i) => near(k.trail[0]![i]!, x!, y!));
    near([k.position!.x, k.position!.y], 5, 4);
    expect(k.position!.heading!).toBeCloseTo(90, 0);        // it drove north
    expect([k.activity, k.freshness, k.updated, k.position!.accuracy]).toEqual(['working', 'ok', iso(20), 0.05]);
  });
  test('the same state again adds nothing', () => {
    const t = new StateTracker(robot(), geo);
    for (let i = 0; i < 3; i++) say(t, at(2, 1, 0));
    expect(t.track(T0)!.trail).toEqual([[expect.anything()]] as any);
  });
  test('before it has moved, `direction` turns it; then the way it drove', () => {
    const t = new StateTracker(robot(), geo);
    say(t, at(0, 0, 0, { direction: 90 }));
    expect(t.track(T0)!.position!.heading).toBeCloseTo(0, 6);   // a bearing of 90 is east
    say(t, at(0, 3, 10, { direction: 90 }));
    expect(t.track(T0 + 10e3)!.position!.heading!).toBeCloseTo(90, 0);
  });
  test('its own correction moves it', () => {
    const t = new StateTracker(robot({ map: { offset: [1, -2], rotate: 0, scale: 1 } }), geo);
    say(t, at(5, 5, 0));
    near([t.track(T0)!.position!.x, t.track(T0)!.position!.y], 6, 3);
  });
  test('unavailable: the last place stays and is old', () => {
    const t = new StateTracker(robot(), geo);
    say(t, at(2, 1, 0)); say(t, at(5, 1, 10));
    say(t, { state: 'unavailable', attributes: {}, last_updated: iso(15) });
    const k = t.track(T0 + 16e3)!;
    near([k.position!.x, k.position!.y], 5, 1);
    expect([k.freshness, k.updated]).toEqual(['stale', iso(10)]);
  });
  test('old at work after two minutes; silent in its dock is not old', () => {
    const t = new StateTracker(robot(), geo);
    say(t, at(2, 1, 0));
    expect(t.track(T0 + 1200e3)!.freshness).toBe('stale');
    say(t, at(2, 1, 0), { ...mowing, state: 'docked' });
    expect(t.track(T0 + 8 * 3600e3)!.freshness).toBe('ok');
  });
  test('no fix yet (0, 0), no numbers or a very vague place: nothing is drawn', () => {
    const t = new StateTracker(robot(), geo);
    say(t, { state: 'home', attributes: { latitude: 0, longitude: 0 }, last_updated: iso(0) });
    say(t, { state: 'home', attributes: {}, last_updated: iso(1) });
    say(t, at(2, 2, 2, { gps_accuracy: 800 }));
    expect(t.track(T0)).toBeNull();
  });
});

describe('two sensors', () => {
  const s = (v: number, time: number): HeardState => ({ state: String(v), attributes: {}, last_updated: iso(time) });
  test('latitude and longitude', () => {
    const t = new StateTracker(robot({ entity: undefined, position: { lat: 'sensor.a', lon: 'sensor.b' } }), geo);
    t.hear({ 'sensor.a': s(lat(3), 0), 'sensor.b': s(lon(4), 0) });
    near([t.track(T0)!.position!.x, t.track(T0)!.position!.y], 4, 3);
  });
  test('x and y in millimetres; the two halves of one step are one point', () => {
    const t = new StateTracker(robot({ source: 'sensors', entity: undefined, position: { x: 'sensor.x', y: 'sensor.y' }, map: { offset: [1, 1], rotate: 0, scale: 0.001 } }, { kind: 'vacuum', floor: 'ground' }), null);
    t.hear({ 'sensor.x': s(0, 0), 'sensor.y': s(0, 0) });
    t.hear({ 'sensor.x': s(2000, 5), 'sensor.y': s(0, 0) });
    t.hear({ 'sensor.x': s(2000, 5), 'sensor.y': s(3000, 5.2) });
    expect(t.track(T0 + 6e3)!.trail).toEqual([[[1, 1], [3, 4]]]);
  });
});

describe('the last hours', () => {
  const raw = { 'device_tracker.m': [[0, 0, 0], [2, 0, 30], [4, 0, 60]].map(([x, y, s]) => ({ s: 'home', a: { latitude: lat(y!), longitude: lon(x!), gps_accuracy: 0.05, ip: '10.0.0.1' }, lu: T0 / 1000 + s! })) };
  test('a history answer fills the line, asked once, for three hours', async () => {
    const w = new RobotWatch([robot()], geo), asked: [string[], number][] = [];
    w.hear({ 'device_tracker.m': at(6, 0, 90), 'lawn_mower.m': mowing });
    const ask = async (ids: string[], a: Date, b: Date) => { asked.push([ids, b.getTime() - a.getTime()]); return placesFrom(raw, ids); };
    expect(await w.backfill(ask, new Date(T0 + 90e3))).toBe(true);
    expect(await w.backfill(ask)).toBe(false);
    expect(asked).toEqual([[['device_tracker.m'], HISTORY_MS]]);
    const l = w.tracks(T0 + 91e3)[0]!.trail;
    expect(l).toHaveLength(1);
    [0, 2, 4, 6].forEach((x, i) => near(l[0]![i]!, x, 0));
    w.hear({ 'device_tracker.m': at(8, 0, 95), 'lawn_mower.m': mowing });
    expect(w.tracks(T0 + 96e3)[0]!.trail[0]).toHaveLength(5);
  });
  test('refused: the line starts now', async () => {
    const w = new RobotWatch([robot()], geo);
    w.hear({ 'device_tracker.m': at(6, 0, 90) });
    expect(await w.backfill(async () => { throw new Error('no'); })).toBe(false);
    expect(w.tracks(T0 + 91e3)).toHaveLength(1);
  });
  test('only the attributes that Live may show come along, and the request leaves none of the small steps out', () => {
    expect(Object.keys(placesFrom(raw, ['device_tracker.m'])['device_tracker.m']![0]!.attributes!).sort()).toEqual(['gps_accuracy', 'latitude', 'longitude']);
    expect(placesMessage(['device_tracker.m'], 'a', 'b')).toMatchObject({ type: 'history/history_during_period', no_attributes: false, minimal_response: false, significant_changes_only: false });
    expect(historyFrom(raw, ['device_tracker.m'])['device_tracker.m']![0]).toEqual({ state: 'home', at: iso(0) });   // the ordinary read stays without
  });
});

describe('the house', () => {
  const yaml = (geoLine: string) => `house: T\nsite:\n  plot: [-10, -10, 20, 20]\n${geoLine}  outdoor:\n    - {type: box, kind: mower, name: Mower, at: [12, 2], size: [0.6, 0.6, 0.3], entity: lawn_mower.m, track: {source: gps, entity: device_tracker.m}}\nfloors:\n  - id: g\n    z: 0\n    walls: [{from: [0, 0], to: [5, 0]}, {from: [5, 0], to: [5, 5]}, {from: [5, 5], to: [0, 5]}, {from: [0, 5], to: [0, 0]}]\n    rooms: [{key: r, name: Room, rects: [[0, 0, 5, 5]]}]\n`;
  const of = (g: string) => loadHouse(yaml(g)).house;
  test('without a place on the map there is a warning, and nothing is followed', () => {
    const c = houseChecks(of('')).filter((x) => x.code === 'robot-place');
    expect(c).toHaveLength(1);
    expect(c[0]!.message).toContain('Mower');
    expect(new RobotWatch([robot()], null).trackers).toHaveLength(0);
    expect(houseChecks(of('  geo: {lat: 59.0, lon: 18.0}\n')).filter((x) => x.code === 'robot-place')).toEqual([]);
  });
  test('the tracker is asked for and may show its place', () => {
    expect([...usedEntities(of('')).keys()]).toContain('device_tracker.m');
    expect(attributeAllowList('device_tracker')).toEqual(expect.arrayContaining(['latitude', 'longitude', 'gps_accuracy', 'direction']));
    expect(compactState({ entity_id: 'device_tracker.m', state: 'home', attributes: { latitude: 59, ip: 'x' } }).attributes).toEqual({ latitude: 59 });
  });
});
