// Vacuums whose own map an entity holds (#954): a made-up flat of 4 by 5 m with two rooms, a dock and one no-go box, and
// attributes shaped as the integrations' own source says. No connection to any Home Assistant.
import { describe, expect, test } from 'bun:test';
import type { HeardState } from '../src/core/robot-adapters/gps.ts';
import { RobotWatch } from '../src/core/robot-adapters/watch.ts';
import { dreameMap } from '../src/core/robot-adapters/dreame.ts';
import { xiaomiMap } from '../src/core/robot-adapters/xiaomi-map.ts';
import { fitThroughPicture, mapAttributes, PATH_CAP } from '../src/core/robot-adapters/vacuum-map.ts';
import { applyFit, trackProblem, type RobotDevice, type RobotMapFit } from '../src/core/robot-track.ts';
import { robotTag } from '../src/core/robot-words.ts';
import { closed, hatch } from '../src/viewer/robot-lines.ts';
import { compactState, createLiveHub, followedState, parseScope } from '../src/ha/live.ts';
import { loadHouse } from '../src/core/index.ts';
import { robotsOf } from '../src/core/robot-house.ts';
import { usedEntities } from '../src/ha/match.ts';
import type { P2 } from '../src/core/spec.ts';

const T0 = Date.parse('2030-06-01T10:00:00Z'), iso = (s: number) => new Date(T0 + s * 1000).toISOString();
/** Turned, mirrored and moved, in millimetres; and the way back, worked out here by hand and not by the code. */
const FIT: RobotMapFit = { offset: [12.5, -3.25], rotate: 37, scale: 0.001, mirror: true };
const own = ([x, y]: P2, f = FIT): P2 => {
  const a = f.rotate * Math.PI / 180, u = (x - f.offset[0]) / f.scale, v = (y - f.offset[1]) / f.scale, p = u * Math.cos(a) + v * Math.sin(a), q = -u * Math.sin(a) + v * Math.cos(a);
  return [p, f.mirror ? -q : q];
};
const at = (x: number, y: number, f = FIT) => { const [a, b] = own([x, y], f); return { x: a, y: b }; };
const corners = (...p: P2[]) => Object.fromEntries(p.flatMap((c, i) => { const q = own(c); return [[`x${i}`, q[0]], [`y${i}`, q[1]]]; }));
const near = (a: readonly number[] | undefined, x: number, y: number, by = 0.001) => { expect(Math.abs(a![0]! - x)).toBeLessThan(by); expect(Math.abs(a![1]! - y)).toBeLessThan(by); };
/** Its rooms are boxes square to its own map: given in its own millimetres. */
const rooms = { 1: { ...{ x0: 0, y0: 0, x1: 4000, y1: 3000 }, name: 'Kitchen', custom: 'x' }, 2: { x0: 0, y0: 3000, x1: 4000, y1: 5000 }, 3: { x0: null, y0: 0, x1: 1, y1: 1 } };
const noGo = corners([13, -3], [14, -3], [14, -2], [13, -2]), wall = corners([12, 0], [13, 0]);
const robot = (source: 'dreame' | 'xiaomi-map', over: Partial<RobotDevice['track']> = {}): RobotDevice =>
  ({ id: 'v', kind: 'vacuum', floor: 'main', name: 'Vacuum', at: [1, 1], entity: 'vacuum.v', track: { source, entity: 'camera.v', map: FIT, ...over } });
const cam = (attributes: Record<string, unknown>, s: number): HeardState => ({ state: 'idle', attributes, last_updated: iso(s) });
const state = (s: string): HeardState => ({ state: s, attributes: {}, last_updated: iso(0) });
const say = (w: RobotWatch, c: HeardState, doing = 'cleaning') => w.hear({ 'camera.v': c, 'vacuum.v': state(doing) });
/** Facing north in the house: straight up is 90; the vacuum's own `a` for it, on a map that is turned and mirrored. */
const NORTH = 37 - 90;

const dreame = (x: number, y: number, more = {}) => ({ calibration_points: [], vacuum_position: { ...at(x, y), a: NORTH }, charger_position: { ...at(12.6, -3), a: 0 }, rooms, no_go_areas: [{ ...noGo, angle: null }], virtual_walls: [wall],
  no_mopping_areas: [noGo], map_id: 7, map_name: 'Flat', ...more });
const line = Array.from({ length: 30 }, (_, i): P2 => [13 + (i % 10) * 0.1, -1 + Math.floor(i / 10) * 0.3]);
const xiaomi = (more = {}) => ({ calibration_points: [], vacuum_position: { ...at(...line[29]!), a: NORTH }, charger: at(12.6, -3), path: { point_length: 30, point_size: 4, angle: 0, path: [line.slice(0, 20).map((p) => at(...p)), line.slice(20).map((p) => at(...p))] },
  goto_predicted_path: { path: [[at(13, 0), at(14, 0), at(14, 1)]] }, rooms, no_go_areas: [noGo], walls: [wall], ...more });

describe('Dreame', () => {
  test('position, heading, dock, rooms, no-go box and wall are where they are in the house', () => {
    const w = new RobotWatch([robot('dreame')], null);
    say(w, cam(dreame(13, -1), 0));
    const t = w.tracks(T0 + 1000)[0]!;
    near([t.position!.x, t.position!.y], 13, -1);
    expect(t.position!.heading!).toBeCloseTo(90, 6);
    near(t.dock, 12.6, -3);
    expect([t.source, t.frame, t.kind, t.activity, t.freshness, t.updated]).toEqual(['dreame', 'main', 'vacuum', 'working', 'ok', iso(0)]);
    expect(t.areas.map((a) => [a.kind, a.name])).toEqual([['room', 'Kitchen'], ['room', undefined], ['no-go', undefined], ['no-go', undefined]]);
    [[13, -3], [14, -3], [14, -2], [13, -2]].forEach(([x, y], i) => near(t.areas[2]!.outline[i], x!, y!));
    // the kitchen is 4 by 3 m on the floor, whichever way it is turned
    const k = t.areas[0]!.outline, d = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    expect(d(k[0]!, k[1]!)).toBeCloseTo(4, 6);
    expect(d(k[1]!, k[2]!)).toBeCloseTo(3, 6);
    near(k[0], 12.5, -3.25);
    // a wall nobody built is a line that can be drawn
    near(t.areas[3]!.outline[0], 12, 0); near(t.areas[3]!.outline[1], 13, 0);
    expect(closed(t.areas[3]!.outline).length).toBeGreaterThan(2);
    expect(hatch(t.areas[3]!.outline)).toEqual([]);
  });
  test('no path in it: the line grows from where it is heard, once a place', () => {
    const w = new RobotWatch([robot('dreame')], null);
    [[13, -1], [13.5, -1], [13.5, -1], [13.5, 0]].forEach(([x, y], i) => say(w, cam(dreame(x!, y!, { extra: i }), i * 5)));
    const t = w.tracks(T0 + 16e3)[0]!;
    expect(t.trail).toHaveLength(1);
    expect(t.trail[0]).toHaveLength(3);
    near(t.trail[0]![2], 13.5, 0);
  });
  test('an area with an angle is turned about its middle', () => {
    const box = { x0: 0, y0: 0, x1: 2, y1: 0, x2: 2, y2: 1, x3: 0, y3: 1 };
    const o = dreameMap({ no_go_areas: [{ ...box, angle: 90 }] })!.areas[0]!.outline;
    [[1.5, -0.5], [1.5, 1.5], [0.5, 1.5], [0.5, -0.5]].forEach(([x, y], i) => near(o[i], x!, y!));
  });
  test('only a new access token is no news: the robot grows old', () => {
    const w = new RobotWatch([robot('dreame')], null);
    say(w, cam(dreame(13, -1), 0)); say(w, cam(dreame(13, -1), 300));
    const t = w.tracks(T0 + 301e3)[0]!;
    expect([t.updated, t.freshness]).toEqual([iso(0), 'stale']);
  });
  test('without vacuum_position it has no position and is not heard from; the map is still there', () => {
    const w = new RobotWatch([robot('dreame')], null);
    say(w, cam(dreame(0, 0, { vacuum_position: null }), 0));
    const t = w.tracks(T0)[0]!;
    expect(t.position).toBeUndefined();
    expect(robotTag(t, T0, (s) => s).seen).toBe('not heard from');
    expect(t.areas).toHaveLength(4);
  });
  test('gone or empty: the last place stays, and is old', () => {
    const w = new RobotWatch([robot('dreame')], null);
    say(w, cam(dreame(13, -1), 0));
    say(w, cam({ calibration_points: [] }, 5));
    let t = w.tracks(T0 + 6e3)[0]!;
    near([t.position!.x, t.position!.y], 13, -1);
    say(w, { state: 'unavailable', attributes: {}, last_updated: iso(8) });
    t = w.tracks(T0 + 9e3)[0]!;
    near([t.position!.x, t.position!.y], 13, -1);
    expect([t.updated, t.freshness]).toEqual([iso(0), 'stale']);
  });
  test('the floor by the name of its map; a map with no floor in the house is not shown; another map starts a new line', () => {
    const w = new RobotWatch([robot('dreame', { floors: { Flat: 'upper', 8: 'main' } })], null);
    say(w, cam(dreame(13, -1), 0)); say(w, cam(dreame(13.4, -1), 5));
    expect([w.tracks(T0 + 5e3)[0]!.frame, w.tracks(T0 + 5e3)[0]!.trail[0]!.length]).toEqual(['upper', 2]);
    say(w, cam(dreame(13, -1, { map_name: 'Cellar', map_id: 8 }), 10));
    expect([w.tracks(T0 + 10e3)[0]!.frame, w.tracks(T0 + 10e3)[0]!.trail[0]!.length]).toEqual(['main', 1]);
    say(w, cam(dreame(13, -1, { map_name: 'Attic', map_id: 9 }), 15));
    expect(w.tracks(T0 + 15e3)).toEqual([]);
  });
});

describe('Xiaomi map extractor', () => {
  test('its path of 30 points, planned way, dock and zones', () => {
    const w = new RobotWatch([robot('xiaomi-map')], null);
    say(w, cam(xiaomi(), 0));
    const t = w.tracks(T0 + 1000)[0]!;
    expect(t.trail.map((l) => l.length)).toEqual([20, 10]);
    t.trail.flat().forEach((p, i) => near(p, ...line[i]!));
    expect(t.route).toHaveLength(1);
    near(t.route[0]![2], 14, 1);
    near(t.dock, 12.6, -3);
    near([t.position!.x, t.position!.y], ...line[29]!);
    expect(t.areas.map((a) => a.kind)).toEqual(['room', 'room', 'no-go', 'no-go']);
    say(w, cam(xiaomi(), 5), 'docked');
    expect(w.tracks(T0 + 5e3)[0]!.route).toEqual([]);         // home: nothing left to drive
  });
  test('only what the user chose: a position alone is enough, and turns the way it drives', () => {
    const w = new RobotWatch([robot('xiaomi-map')], null);
    say(w, cam({ vacuum_position: at(13, -1) }, 0)); say(w, cam({ vacuum_position: at(13, 0) }, 5));
    const t = w.tracks(T0 + 5e3)[0]!;
    expect(t.position!.heading!).toBeCloseTo(90, 6);
    expect([t.areas, t.route, t.trail[0]!.length, t.dock]).toEqual([[], [], 2, [1, 1]] as any);
  });
  test('odd values give nothing', () => {
    const odd = { vacuum_position: 'home', charger: { x: '1', y: 2 }, path: { path: [[{ x: NaN, y: 1 }, null, 3]] }, goto_predicted_path: [1], rooms: [1, null], no_go_areas: [{ x0: 1 }, null], walls: 'none' };
    for (const read of [dreameMap, xiaomiMap]) for (const a of [odd, {}, { path: null }, { vacuum_position: { x: Infinity, y: 0 } }]) expect(read(a as any)).toBeNull();
    const w = new RobotWatch([robot('xiaomi-map')], null);
    say(w, cam(odd, 0));
    w.hear({});
    expect(w.tracks(T0)).toEqual([]);
  });
  test('without `map` nothing is placed: a scale is never guessed', () => {
    expect(new RobotWatch([robot('xiaomi-map', { map: undefined })], null).trackers).toEqual([]);
  });
});

test('a map lined up by its picture: the calibration points give the same places in metres', () => {
  // the picture: 40 px a metre, y down, turned over the house another way than the vacuum's own map
  const picture: RobotMapFit = { offset: [9, 6], rotate: -20, scale: 1 / 40, mirror: true };
  const cal = ([[0, 0], [10000, 0], [0, 10000]] as P2[]).map(([x, y]) => { const [px, py] = own(applyFit(FIT, [x, y]), picture); return { vacuum: { x, y }, map: { x: px, y: py } }; });
  const f = fitThroughPicture(cal, picture)!;
  for (const p of [[13, -1], [12.6, -3], [16, 2]] as P2[]) near(applyFit(f, own(p)), ...p);
  expect(f.scale).toBeCloseTo(0.001, 9);
  expect(fitThroughPicture([{ vacuum: {}, map: {} }], picture)).toBeNull();
  expect(fitThroughPicture(undefined, picture)).toBeNull();
});

describe('what leaves the server', () => {
  const long = Array.from({ length: 5000 }, (_, i) => ({ x: i, y: 0, secret: 1 }));
  const s = { entity_id: 'camera.v', state: 'idle', last_updated: iso(0), attributes: { ...xiaomi({ path: { path: [long.slice(0, 4000), long.slice(4000)] } }), access_token: 'T', entity_picture: '/api/camera_proxy/camera.v?token=T', friendly_name: 'Map', image: { size: 1 }, obstacles_with_photo: [1], recovery_map_picture: ['/x?token=T'] } };
  test('the map, cut to the newest points; no picture, address or token', () => {
    const a = followedState(s).attributes as any;
    expect(a.path.path.map((l: unknown[]) => l.length)).toEqual([PATH_CAP - 1000, 1000]);
    expect(a.path.path[1].at(-1)).toEqual({ x: 4999, y: 0 });
    expect(Object.keys(a).sort()).toEqual(['calibration_points', 'charger', 'friendly_name', 'goto_predicted_path', 'no_go_areas', 'path', 'rooms', 'vacuum_position', 'walls']);
    expect(JSON.stringify(a)).not.toContain('token');
    expect(a.rooms[1]).toEqual({ x0: 0, y0: 0, x1: 4000, y1: 3000, name: 'Kitchen' });
    const { path: _, ...rest } = xiaomi();
    expect(xiaomiMap(a)!.areas).toEqual(xiaomiMap(rest)!.areas);
  });
  test('a page gets the map of a camera its house names, at the start and with each change, and of no other', async () => {
    let on: any;
    const conn = { open: true, ping() {}, close() {}, states: async (o: any) => { on = o; return [s, { ...s, entity_id: 'camera.other' }]; } };
    const hub = createLiveHub({ config: () => ({ url: 'http://made-up.invalid', token: 'T' }) as any, connection: () => conn as any }), got: any[] = [];
    const off = hub.add(parseScope('camera.v'), 'house', (e) => got.push(e));
    await Bun.sleep(0);
    on.onState('camera.v', s); on.onState('camera.other', s);
    off(); hub.close();
    const sent = got.filter((e) => e.event !== 'status');
    expect(sent.map((e) => e.event)).toEqual(['snapshot', 'state']);
    expect(sent[0].data.entities.map((e: any) => e.entity_id)).toEqual(['camera.v']);
    for (const a of [sent[0].data.entities[0].attributes, sent[1].data.attributes]) { expect(a.vacuum_position).toBeDefined(); expect(JSON.stringify(a)).not.toContain('token'); }
  });
  test('the snapshot of all entities has no maps, and an ordinary camera is as before', () => {
    expect(Object.keys(compactState(s).attributes).sort()).toEqual(['entity_picture', 'friendly_name']);
    expect(followedState({ ...s, attributes: { friendly_name: 'Door', entity_picture: '/x', brand: 'b' } }).attributes).toEqual({ friendly_name: 'Door', entity_picture: '/x' });
    expect(mapAttributes('light.v', s.attributes)).toBeNull();
    expect(mapAttributes('camera.v', undefined)).toBeNull();
  });
});

test('in the house file: the camera is named and followed, and a wrong entity is told', () => {
  const track = { source: 'dreame', entity: 'camera.v', map: { scale: 0.001 } };
  expect(trackProblem(track, 'vacuum')).toBeUndefined();
  expect(trackProblem({ source: 'dreame' }, 'vacuum')).toMatch(/camera/);
  expect(trackProblem({ ...track, entity: 'vacuum.v' }, 'vacuum')).toMatch(/camera/);
  expect(trackProblem({ ...track, position: { x: 'sensor.a', y: 'sensor.b' } }, 'vacuum')).toMatch(/position/);
  const h = loadHouse(`house: T\nfloors:\n  - id: main\n    z: 0\n    walls: [{from: [0, 0], to: [5, 0]}, {from: [5, 0], to: [5, 5]}, {from: [5, 5], to: [0, 5]}, {from: [0, 5], to: [0, 0]}]\n    rooms: [{key: r, name: Room, rects: [[0, 0, 5, 5]]}]\n    devices:\n      - {type: cylinder, kind: vacuum, name: V, at: [1, 1], r: 0.18, h: 0.1, entity: vacuum.v, track: {source: xiaomi-map, entity: camera.v, map: {scale: 0.001, mirror: true}}}\n`);
  expect(robotsOf(h.house)[0]!.track).toEqual({ source: 'xiaomi-map', entity: 'camera.v', map: { offset: [0, 0], rotate: 0, scale: 0.001, mirror: true } });
  expect([...usedEntities({ floors: [{ devices: [{ track }] }] }).keys()]).toEqual(['camera.v']);
});
