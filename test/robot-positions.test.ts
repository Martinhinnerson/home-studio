// Vacuums that only tell where they are (#955): made-up answers and states, shaped as the integrations' own source says.
import { describe, expect, test } from 'bun:test';
import type { HeardState } from '../src/core/robot-adapters/gps.ts';
import { RobotWatch } from '../src/core/robot-adapters/watch.ts';
import { ecovacsPlace } from '../src/core/robot-adapters/ecovacs.ts';
import { roborockMaps, roborockPlace } from '../src/core/robot-adapters/roborock.ts';
import { roombaPlace } from '../src/core/robot-adapters/roomba.ts';
import { trackProblem, type RobotDevice } from '../src/core/robot-track.ts';
import { readKey, robotReads } from '../src/core/response-services.ts';
import { compactState, followedState } from '../src/ha/live.ts';
import type { P2 } from '../src/core/spec.ts';

const T0 = Date.parse('2030-06-01T10:00:00Z'), iso = (s: number) => new Date(T0 + s * 1000).toISOString();
/** Turned a quarter: the robot's +x is the house's north, its +y the house's west. By hand: (x, y) mm is [5 - y / 1000, 2 + x / 1000]. */
const FIT = { offset: [5, 2] as P2, rotate: 90, scale: 0.001 };
const own = (x: number, y: number) => ({ x: Math.round((y - 2) * 1000), y: Math.round((5 - x) * 1000) });
type Source = 'roborock' | 'ecovacs' | 'roomba';
const robot = (source: Source, over: Partial<RobotDevice['track']> = {}): RobotDevice => ({ id: 'v', kind: 'vacuum', floor: 'main', name: 'V', at: [1, 1], entity: 'vacuum.v', track: { source, map: FIT, ...over } });
const vac = (state: string, s: number, attributes = {}, changed = 0): HeardState => ({ state, attributes, last_updated: iso(s), last_changed: iso(changed) });
const near = (p: { x: number; y: number } | undefined, x: number, y: number) => { expect(p!.x).toBeCloseTo(x, 6); expect(p!.y).toBeCloseTo(y, 6); };
const KEY = { roborock: 'roborock.get_vacuum_current_position@vacuum.v', ecovacs: 'ecovacs.raw_get_positions@vacuum.v' };
/** As Home Assistant gives the answer of an entity's service: by entity. */
const wrap = (response: unknown, s: number) => ({ at: iso(s), response: { 'vacuum.v': response } });
const deebot = (x: number, y: number, more: object = {}, dock: unknown = [{ ...own(1.5, 2.5), a: 0, t: 3, invalid: 0 }]) =>
  ({ id: 'x', ret: 'ok', resp: { header: { ver: '0.0.1' }, body: { code: 0, msg: 'ok', data: { deebotPos: { ...own(x, y), a: 85, invalid: 0, ...more }, chargePos: dock } } } });

describe('Roborock and Ecovacs, asked every half minute', () => {
  for (const source of ['roborock', 'ecovacs'] as const) test(`${source}: ten places make a line of ten points where they are`, () => {
    const w = new RobotWatch([robot(source)], null);
    for (let i = 0; i < 10; i++) for (let again = 0; again < 2; again++)
      w.hear({ 'vacuum.v': vac('cleaning', 0) }, { [KEY[source]]: wrap(source === 'roborock' ? own(2 + i, 3) : deebot(2 + i, 3), i * 31) });
    const t = w.tracks(T0 + 280e3)[0]!;
    expect(t.trail.map((l) => l.length)).toEqual([10]);
    t.trail[0]!.forEach(([x, y], i) => near({ x, y }, 2 + i, 3));
    near(t.position, 11, 3);
    expect(t.position!.heading!).toBeCloseTo(0, 6);              // it drove east
    expect([t.source, t.frame, t.activity, t.freshness, t.updated, t.areas, t.route]).toEqual([source, 'main', 'working', 'ok', iso(279), [], []]);
    if (source === 'ecovacs') near({ x: t.dock![0], y: t.dock![1] }, 1.5, 2.5); else expect(t.dock).toEqual([1, 1]);
  });
  test('no answer any more (position not found): the last place stays, and is old', () => {
    const w = new RobotWatch([robot('roborock')], null), answers = { [KEY.roborock]: wrap(own(3, 3), 0) };
    w.hear({ 'vacuum.v': vac('cleaning', 0) }, answers);
    expect(w.tracks(T0 + 60e3)[0]!.freshness).toBe('ok');
    w.hear({ 'vacuum.v': vac('cleaning', 150) }, answers);
    const t = w.tracks(T0 + 150e3)[0]!;
    near(t.position, 3, 3);
    expect([t.freshness, t.updated]).toEqual(['stale', iso(0)]);
  });
  test('home: it is not asked there, so its state says where it is, not its last answer', () => {
    const w = new RobotWatch([robot('roborock')], null), answers = { [KEY.roborock]: wrap(own(9, 9), 0) };
    w.hear({ 'vacuum.v': vac('returning', 0) }, answers);
    near(w.tracks(T0 + 1e3)[0]!.position, 9, 9);
    w.hear({ 'vacuum.v': vac('docked', 40, {}, 20) }, answers);
    const t = w.tracks(T0 + 3600e3)[0]!;
    expect([t.position, t.updated, t.freshness]).toEqual([{ x: 1, y: 1 }, iso(20), 'ok']);
  });
  test('long without news: the line breaks', () => {
    const w = new RobotWatch([robot('roborock')], null);
    [[2, 0], [3, 30], [6, 400], [7, 430]].forEach(([x, s]) => w.hear({ 'vacuum.v': vac('cleaning', 0) }, { [KEY.roborock]: wrap(own(x!, 3), s!) }));
    expect(w.tracks(T0 + 430e3)[0]!.trail.map((l) => l.length)).toEqual([2, 2]);
  });
  test('Roborock\'s maps: names for a list; the floor only when there is one map', () => {
    const maps = { maps: [{ flag: 0, name: 'Ground', rooms: { 16: 'Kitchen', 17: null } }, { flag: 1, name: 'Upper', rooms: {} }] };
    expect(roborockMaps(maps)).toEqual([{ flag: 0, name: 'Ground', rooms: [{ id: '16', name: 'Kitchen' }] }, { flag: 1, name: 'Upper', rooms: [] }]);
    for (const odd of [null, {}, { maps: 'x' }, { maps: [null, { name: 'x' }] }]) expect(roborockMaps(odd)).toEqual([]);
    const frames = (list: unknown, floors?: Record<string, string>) => {
      const w = new RobotWatch([robot('roborock', floors && { floors })], null);
      w.hear({ 'vacuum.v': vac('cleaning', 0) }, { [KEY.roborock]: wrap(own(3, 3), 0), 'roborock.get_maps@vacuum.v': wrap(list, 0) });
      return w.tracks(T0).map((t) => t.frame);
    };
    const one = { maps: maps.maps.slice(1) };
    expect([frames(one, { Upper: 'up' }), frames(one, { 1: 'up' }), frames(one, { Cellar: 'c' }), frames(maps, { Upper: 'up' }), frames(maps)]).toEqual([['up'], ['up'], [], [], ['main']]);
  });
  test('Ecovacs: older models in XML, and what does not look right is nothing', () => {
    const xml = (s: string) => ecovacsPlace({ ret: 'ok', resp: s });
    expect(xml(`<ctl ret='ok' t='p' p='77,-5' a='-3' valid='1'/>`)).toEqual({ at: [77, -5] });
    expect(xml('<ctl ret="ok" t="p" p="77,-5" a="-3"/>')).toEqual({ at: [77, -5] });
    for (const s of [`<ctl ret='error'/>`, `<ctl ret='ok' t='p'></ctl>`, `<ctl ret='ok' t='x' p='77,-5'/>`, `<ctl ret='ok' t='p' p='77,-5' valid='0'/>`, `<ctl ret='ok' t='p' p='a,b'/>`, 'hello', '']) expect(xml(s)).toEqual({});
    expect(ecovacsPlace(deebot(3, 3, { invalid: 1 }, { x: 5, y: 9 }))).toEqual({ dock: [5, 9] });
    for (const odd of [null, undefined, 3, 'x', {}, { ret: 'fail', resp: deebot(1, 1).resp }, { resp: {} }, { resp: { body: { code: 500, data: { deebotPos: { x: 1, y: 1 } } } } }, { resp: { body: { code: 0, data: { deebotPos: { x: '1', y: 1 } } } } }, { resp: { body: { data: { deebotPos: [null] } } } }]) expect(ecovacsPlace(odd)).toEqual({});
    for (const odd of [null, {}, { x: 1 }, { x: '1', y: 2 }, [1, 2]]) expect(roborockPlace(odd)).toEqual({});
  });
  test('only what is on the list is asked, of the vacuum the house names', () => {
    const house = { floors: [{ devices: (['roborock', 'ecovacs', 'roomba'] as const).map((source) => ({ kind: 'vacuum', entity: `vacuum.${source}`, track: { source } })) }] };
    expect(robotReads(house).map(readKey).sort()).toEqual(['ecovacs.raw_get_positions@vacuum.ecovacs', 'roborock.get_maps@vacuum.roborock', 'roborock.get_vacuum_current_position@vacuum.roborock']);
  });
});

describe('Roomba, in its state', () => {
  const at = (x: number, y: number, theta: number) => { const p = own(x, y); return { position: `(${p.x}, ${p.y}, ${theta})` }; };
  test('the text is read, with the way it faces', () => {
    expect(roombaPlace('(120, -45, 90)')).toEqual({ at: [120, -45], heading: 90, dock: [0, 0] });
    for (const odd of [null, undefined, '', '(1, 2)', '(a, b, c)', '(None, 1, 2)', [1, 2, 3], '(1, 2, 3) x', '1, 2, 3']) expect(roombaPlace(odd)).toEqual({});
  });
  test('where it is, the line it drives and its dock; the same place again is no news', () => {
    const w = new RobotWatch([robot('roomba')], null);
    w.hear({ 'vacuum.v': vac('cleaning', 0, at(3, 3, 0)) });
    expect(w.tracks(T0)[0]!.position!.heading).toBeCloseTo(90, 6);      // its +x is the house's north
    w.hear({ 'vacuum.v': vac('cleaning', 2, at(3, 4, 0)) });
    w.hear({ 'vacuum.v': vac('cleaning', 300, at(3, 4, 0)) });
    w.hear({ 'vacuum.v': vac('cleaning', 310, { position: null }) });
    const t = w.tracks(T0 + 310e3)[0]!;
    near(t.position, 3, 4);
    near({ x: t.dock![0], y: t.dock![1] }, 5, 2);                        // its own [0, 0]
    expect([t.trail[0]!.length, t.updated, t.freshness]).toEqual([2, iso(2), 'stale']);
  });
  test('its place reaches the page of the house that names it, and no snapshot of all entities', () => {
    const s = { entity_id: 'vacuum.v', state: 'cleaning', attributes: { position: '(1, 2, 3)', battery_level: 50, bin: 'x' } };
    expect(followedState(s).attributes).toEqual({ battery_level: 50, position: '(1, 2, 3)' });
    expect(compactState(s).attributes).toEqual({ battery_level: 50 });
  });
});

test('in the house file: the vacuum\'s own entity or none; without `map` nothing is placed', () => {
  for (const source of ['roborock', 'ecovacs', 'roomba'] as const) {
    expect(trackProblem({ source }, 'vacuum')).toBeUndefined();
    expect(trackProblem({ source, entity: 'vacuum.v', map: { scale: 0.001 } }, 'running')).toBeUndefined();
    expect(trackProblem({ source, entity: 'camera.v' }, 'vacuum')).toMatch(/own vacuum entity/);
    expect(trackProblem({ source, position: { x: 'sensor.a', y: 'sensor.b' } }, 'vacuum')).toMatch(/position/);
    expect(new RobotWatch([robot(source, { map: undefined })], null).trackers).toEqual([]);
  }
});
