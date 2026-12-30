// A Mammotion mower's map, way and progress (#952): made-up answers at a made-up place, in the shapes that the
// integration's source writes (src/core/robot-adapters/mammotion.ts says where). No real mower.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MammotionTracker, mammotionMap, mammotionPath, mammotionProgress, splitPath } from '../src/core/robot-adapters/mammotion.ts';
import { RobotWatch } from '../src/core/robot-adapters/watch.ts';
import { fromGeo, linesLength, trackProblem, trackSpec, type RobotDevice } from '../src/core/robot-track.ts';
import { robotTag } from '../src/core/robot-words.ts';
import type { P2 } from '../src/core/spec.ts';
import { robotReads } from '../src/core/response-services.ts';
import { closed } from '../src/viewer/robot-lines.ts';
import { createHaLive } from '../src/app/ha-live.ts';

const read = (n: string) => JSON.parse(readFileSync(join(import.meta.dir, `fixtures/robots/mammotion-${n}.json`), 'utf8'));
const MAP = read('map'), PATH = read('path'), PROGRESS = read('progress'), DRIVEN = read('driven');
const geo = { lat: 59, lon: 18, north: 0, anchor: [0, 0] as P2 } as any, g = fromGeo(geo), place = (lon: number, lat: number) => g.point(lat, lon);
const near = (p: readonly number[] | undefined, x: number, y: number) => { expect(Math.hypot(p![0]! - x, p![1]! - y)).toBeLessThan(0.05); };
const T = Date.parse('2030-06-01T10:00:00Z'), iso = (s: number) => new Date(T + s * 1000).toISOString();
const robot = (track: Partial<RobotDevice['track']> = {}): RobotDevice => ({ id: 'm', kind: 'mower', floor: 'site', name: 'Mower', at: [0, 0], entity: 'lawn_mower.m', track: { source: 'mammotion', position: 'device_tracker.m', ...track } });
const answers = (at = 0) => ({ 'mammotion.get_geojson@lawn_mower.m': { at: iso(at), response: MAP }, 'mammotion.get_mow_path_geojson@lawn_mower.m': { at: iso(at), response: PATH }, 'mammotion.get_mow_progress_geojson@lawn_mower.m': { at: iso(at), response: PROGRESS } });
const state = (s: string, since = 0) => ({ 'lawn_mower.m': { state: s, attributes: {}, last_changed: iso(since), last_updated: iso(since) } });

describe('the answers', () => {
  test('areas with names, an obstacle, a fence, the dock and the base station, in their places; the rest is nothing', () => {
    const m = mammotionMap(MAP, place);
    expect(m.areas.map((a) => [a.id, a.kind, a.name, a.outline.length])).toEqual([['area:101', 'work', 'East lawn', 4], ['area:102', 'work', 'Area 2', 4], ['obstacle:201', 'obstacle', 'Obstacle 1', 4], ['virtual_wall:301', 'no-go', 'Virtual wall 1', 3]]);
    const wall = m.areas[3]!.outline;
    expect(closed(wall).length).toBeGreaterThan(2);         // a fence of two points is drawn as a line
    near(wall[0], 11.5, 6); near(wall[1], 11.5, 8);
    expect(wall.every((p) => Math.abs(p[0] - 11.5) < 0.05)).toBe(true);
    for (const [x, y] of [[11.5, -4], [17, -4], [17, 2.5], [11.5, 2.5]]) expect(m.areas[0]!.outline.some((p) => Math.hypot(p[0] - x!, p[1] - y!) < 0.05)).toBe(true);
    near(m.dock, 11.2, 2); near(m.base, 16, -6);
  });
  test('the planned way starts where it is driven first, though it is written backwards', () => {
    const p = mammotionPath(PATH, place);
    expect(p.map((l) => l.length)).toEqual([40]);
    near(p[0]![0], 12, -3.5); near(p[0]![1], 12, 2);
  });
  test('mow_progress is what remains: the rest of the plan is done, up to where the mower is', () => {
    const plan = mammotionPath(PATH, place), p = mammotionProgress(PROGRESS, place), s = splitPath(plan, p);
    near(p.at, 14.75, -1);
    near(s.route[0]![0], 14.75, -1); near(s.route[0]!.at(-1), 16.75, -3.5);
    near(s.done[0]![0], 12, -3.5); near(s.done[0]!.at(-1), 14.75, -1);
    expect(linesLength(s.route) + linesLength(s.done)).toBeCloseTo(linesLength(plan), 1);
  });
  test('a model that keeps the way it drove: that is what is done', () => {
    const s = splitPath(mammotionPath(PATH, place), mammotionProgress(DRIVEN, place));
    expect(s.done.map((l) => l.length)).toEqual([15]);
    near(s.done[0]![0], 12, -3.5);
  });
  test('progress of another job is not taken as done of this plan', () => {
    const other = mammotionProgress(PROGRESS, (lon, lat) => { const [x, y] = place(lon, lat); return [x + 0.11, y]; });
    expect(splitPath(mammotionPath(PATH, place), other).done).toEqual([]);
  });
  test('anything unlike it is nothing, never an error', () => {
    const odd = [null, undefined, 1, 'x', [], {}, { features: null }, { features: [null, 1, {}, { properties: { type_name: 'area' } }, { properties: { type_name: 'constructor' }, geometry: { type: 'Polygon', coordinates: 3 } },
      { properties: { type_name: 'area' }, geometry: { type: 'Polygon', coordinates: [[['a', 1], [18, 59]]] } }, { properties: { type_name: 'mow_progress' }, geometry: { type: 'LineString', coordinates: null } }, { properties: { type_name: 'station', title: 'Dock' }, geometry: { type: 'Point', coordinates: [0, 0] } }] }];
    for (const a of odd) { expect(mammotionMap(a, place)).toEqual({ areas: [] }); expect(mammotionPath(a, place)).toEqual([]); expect(mammotionProgress(a, place)).toEqual({ remaining: [], driven: [] }); }
  });
});

describe('the mower', () => {
  const heard = (s: string, a: any = answers(), extra: any = {}) => { const t = new MammotionTracker(robot(), geo); t.hear({ ...state(s, -60), ...extra }, a); return t; };
  test('at work: everything, and how far it has come', () => {
    const k = heard('mowing').track(T + 5000)!;
    expect([k.areas.length, k.route.length, k.done.length, k.activity, k.source, k.freshness]).toEqual([4, 1, 1, 'working', 'mammotion', 'ok']);
    expect(k.progress!).toBeCloseTo(linesLength(k.done) / (linesLength(k.done) + linesLength(k.route)), 9);
    near([k.position!.x, k.position!.y], 14.75, -1);       // no tracker heard: where its progress says
    near(k.dock, 11.2, 2);
  });
  test('its tracker is where it is, and its own offset is not added again', () => {
    const k = heard('mowing', answers(), { 'device_tracker.m': { state: 'home', attributes: { latitude: 59 + 1 / 111_412, longitude: 18 + 13 / 57_470, gps_accuracy: 0.05 }, last_updated: iso(3) } }).track(T + 5000)!;
    near([k.position!.x, k.position!.y], 13, 1);
    expect(k.updated).toBe(iso(3));
  });
  test('an answer that Home Assistant has put under the entity is read the same', () => {
    const k = heard('docked', { 'mammotion.get_geojson@lawn_mower.m': { at: iso(0), response: { 'lawn_mower.m': MAP } } }).track(T + 1000)!;
    expect([k.areas.length, k.noMap]).toEqual([4, undefined]);
  });
  test('docked: its map stays, no plan and nothing mown', () => {
    const k = heard('docked').track(T + 5000)!;
    expect([k.areas.length, k.route, k.done, k.position, k.progress]).toEqual([4, [], [], undefined, undefined]);
  });
  test('a new job does not show the plan of the one before', () => {
    const t = heard('mowing');
    t.hear(state('docked', 600), answers());
    t.hear(state('mowing', 900), answers());
    expect(t.track(T + 900e3)!.route).toEqual([]);
    t.hear(state('mowing', 900), answers(905));
    expect(t.track(T + 906e3)!.route).toHaveLength(1);
  });
  test('no areas in the answer: no map yet, said in words', () => {
    const k = heard('docked', { 'mammotion.get_geojson@lawn_mower.m': { at: iso(0), response: { type: 'FeatureCollection', features: [] } } }).track(T + 1000)!;
    expect([k.areas, k.noMap]).toEqual([[], true]);
    expect(robotTag(k, T + 1000, (s) => s).seen).toBe('seen just now, no map yet');
  });
  test('nothing answered and no place heard: nothing is drawn; the house moves it all with its own correction', () => {
    expect(heard('mowing', {}).track(T)).toBeNull();
    const t = new MammotionTracker(robot({ map: { offset: [1, 2], rotate: 0, scale: 1 } }), geo);
    t.hear(state('docked'), answers());
    near(t.track(T)!.dock, 12.2, 4);
  });
  test('only for a house on the map', () => {
    expect(new RobotWatch([robot()], null).trackers).toHaveLength(0);
    expect(new RobotWatch([robot()], geo).trackers).toHaveLength(1);
  });
});

describe('the house file and the stream', () => {
  test('track: the source, the mower\'s own entity or the one named, and its device tracker', () => {
    for (const ok of [{ source: 'mammotion' }, { source: 'mammotion', position: 'device_tracker.m' }, { source: 'mammotion', entity: 'lawn_mower.m', position: 'device_tracker.m', map: { offset: [1, 0] } }, { source: 'roborock' }, { source: 'ecovacs', entity: 'vacuum.v' }]) expect([ok, trackProblem(ok, 'mower')]).toEqual([ok, undefined]);
    for (const bad of [{ source: 'mammotion', position: 'sensor.x' }, { source: 'mammotion', position: { lat: 'sensor.a', lon: 'sensor.b' } }, { source: 'mammotion', entity: 'device_tracker.m' }, { source: 'roborock', position: 'device_tracker.m' }, { source: 'gps', position: 'device_tracker.m' }, { source: 'mammotion', map: { scale: 0 } }]) expect([bad, typeof trackProblem(bad, 'mower')]).toEqual([bad, 'string']);
    expect(trackSpec({ source: 'mammotion', position: 'device_tracker.m' })).toEqual({ source: 'mammotion', position: 'device_tracker.m' });
    expect(robotReads({ site: { outdoor: [{ kind: 'mower', entity: 'lawn_mower.m', track: { source: 'mammotion' } }] } }).map((r) => r.service)).toEqual(['mammotion.get_geojson', 'mammotion.get_mow_path_geojson', 'mammotion.get_mow_progress_geojson']);
  });
  const stream = (...events: [string, unknown][]) => new Response(new ReadableStream({ start(c) { for (const [e, d] of events) c.enqueue(new TextEncoder().encode(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`)); } }), { headers: { 'content-type': 'text/event-stream' } });
  const until = async (f: () => boolean) => { const end = Date.now() + 3000; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await Bun.sleep(2); } };
  const reads = [{ service: 'mammotion.get_geojson', entity: 'lawn_mower.m' }], K = 'mammotion.get_geojson@lawn_mower.m';
  test('an answer is told as a change and kept; an error leaves the last one', async () => {
    const live = createHaLive({ fetch: (async () => stream(['snapshot', { entities: [] }], ['data', { key: K, at: 'a', response: { features: [] } }], ['data', { key: K, at: 'b', error: 'no' }])) as any });
    let told = 0; live.subscribe(() => { told++; });
    live.setScope('h', [], reads);
    await until(() => !!live.answers!()[K]);
    const n = told; await Bun.sleep(5);
    expect(n).toBeGreaterThan(0);
    expect(live.answers!()[K]).toEqual({ at: 'a', response: { features: [] } });
    live.close();
  });
  test('a server whose saved house does not name the robot: the states are followed all the same', async () => {
    const urls: string[] = [];
    const live = createHaLive({ fetch: (async (u: string) => { urls.push(u); return u.includes('reads=') ? new Response('{"code":"invalid"}', { status: 400 }) : stream(['status', { status: 'connected' }], ['snapshot', { entities: [] }]); }) as any });
    live.setScope('h', [], reads);
    await until(() => live.status === 'live');
    expect(urls.map((u) => u.includes('reads='))).toEqual([true, false]);
    live.close();
  });
  test('only the asking changes: the states stay on screen', async () => {
    const live = createHaLive({ fetch: (async () => stream(['status', { status: 'connected' }], ['snapshot', { entities: [{ entity_id: 'light.a', state: 'on' }] }])) as any });
    live.setScope('h', ['light.a']);
    await until(() => !!live.snapshot()['light.a']);
    let lost = false; live.subscribe((e) => { lost ||= e.removed.length > 0 || e.status !== 'live'; });
    live.setScope('h', ['light.a'], reads);
    await Bun.sleep(20);
    expect([lost, !!live.snapshot()['light.a']]).toEqual([false, true]);
    live.close();
  });
});
