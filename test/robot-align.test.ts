// Lining a robot's own map up with the drawing (#953): the maths, what is written, and one undo step. Made-up maps.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { about, alignedTrack, firstBase, fitPairs, guessFit, mapMiddle, mapNumbers, mapPoints, moved, nearest, offText, rectsMiddle, undoFit } from '../src/core/robot-align.ts';
import { applyFit, composeFits, NO_FIT, TRACK_SOURCES, trackSpec, type PointPair, type RobotDevice, type RobotMapFit, type RobotTrack } from '../src/core/robot-track.ts';
import { followProblem } from '../src/core/robot-house.ts';
import { houseChecks } from '../src/core/house-checks.ts';
import { loadHouse } from '../src/core/index.ts';
import { VACUUM_MAPS } from '../src/core/robot-adapters/vacuum-watch.ts';
import { RobotWatch } from '../src/core/robot-adapters/watch.ts';
import { applyCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Source } from '../src/app/files.ts';
import type { Viewport } from '../src/app/viewport.ts';
import type { P2 } from '../src/core/spec.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const near = (p: readonly number[], q: readonly number[], d = 0.01) => expect(Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!)).toBeLessThan(d);
const CORNERS: P2[] = [[1, 1], [9, 1.5], [6, 7], [2, 6]];
/** Where the robot's own map has a place that the drawing has at `p`. */
const pairs = (truth: RobotMapFit, n: number, noise = 0): PointPair[] => CORNERS.slice(0, n).map((to, i) => ({ from: undoFit(truth, [to[0] + (i % 2 ? noise : -noise), to[1]]), to }));
const track = (o: Partial<RobotTrack> = {}): RobotTrack => ({ id: 'r', kind: 'vacuum', frame: 'main', trail: [], route: [], done: [], areas: [], activity: 'working', updated: '', freshness: 'ok', source: 'roborock', ...o });
const robot = (t: RobotDevice['track']): RobotDevice => ({ id: 'main:cylinder:v', kind: 'vacuum', floor: 'main', at: [2, 3], track: t });

describe('points', () => {
  test('a map turned 37 degrees and moved [4, -2]: three pairs give the turn and the move back within 1 cm', () => {
    const truth: RobotMapFit = { offset: [4, -2], rotate: 37, scale: 1 };
    for (const rigid of [true, false]) {
      const r = fitPairs(pairs(truth, 3), rigid)!;
      near(r.fit.offset, [4, -2]);
      expect([r.fit.rotate.toFixed(2), r.fit.scale.toFixed(3), r.fit.mirror ?? false]).toEqual(['37.00', '1.000', false]);
      expect(r.error).toBeLessThan(1e-6);
    }
  });
  test('a vacuum\'s map that is turned over and counts in millimetres is found with three pairs', () => {
    const truth: RobotMapFit = { offset: [4, -2], rotate: 37, scale: 0.001, mirror: true }, r = fitPairs(pairs(truth, 3), false)!;
    expect(r.fit.mirror).toBe(true);
    for (const p of CORNERS) near(applyFit(r.fit, undoFit(truth, p)), p);
    // with two it cannot be told, and stays as it is
    expect([!!fitPairs(pairs(truth, 2), false)!.fit.mirror, !!fitPairs(pairs(truth, 2), false, true)!.fit.mirror]).toEqual([false, true]);
  });
  test('a mower\'s map in metres is never made larger or turned over, and says how far off the points are', () => {
    const r = fitPairs([{ from: [0, 0], to: [0, 0] }, { from: [10, 0], to: [10.4, 0] }], true)!;
    expect([r.fit.scale, r.fit.mirror]).toEqual([1, undefined]);
    expect(r.residuals.map((v) => v.toFixed(3))).toEqual(['0.200', '0.200']);
    const turned = fitPairs(pairs({ offset: [0, 0], rotate: 0, scale: 1, mirror: true }, 3), true)!;
    expect([turned.fit.mirror, turned.error > 1]).toEqual([undefined, true]);          // over a metre: asked about
    expect(fitPairs(pairs({ offset: [4, -2], rotate: 37, scale: 1 }, 3, 0.2), true)!.error).toBeLessThan(0.25);
  });
  test('one pair, or all in one spot: no fit', () => {
    expect(fitPairs(pairs(NO_FIT, 1), true)).toBeNull();
    expect(fitPairs([{ from: [1, 1], to: [2, 2] }, { from: [1, 1], to: [3, 3] }], true)).toBeNull();
  });
  test('in words', () => {
    expect([0.02, 0.204, 0.34, 0.99, 0.999, 1.44].map((m) => offText(m))).toEqual(['2 cm', '20 cm', '35 cm', '100 cm', '1.0 m', '1.4 m']);
    expect(offText(0.2, () => '8"')).toBe('8"');
  });
});

describe('dragging and turning', () => {
  test('a turn leaves the middle where it is, also of a map that is turned over', () => {
    const f: RobotMapFit = { offset: [3, 1], rotate: 20, scale: 0.5, mirror: true }, c = applyFit(f, [4, 2]);
    for (const o of [{ turn: 30 }, { size: 2 }, { mirror: true }, { turn: -200, size: 0.1 }]) near(applyFit(about(f, c, o), [4, 2]), c, 1e-9);
    expect(about(f, c, { turn: 30 }).rotate).toBeCloseTo(50, 9);
    expect(about(about(f, c, { mirror: true }), c, { mirror: true }).mirror ?? false).toBe(true);
    near(applyFit(moved(f, [1, -1]), [0, 0]), [4, 0], 1e-9);
    near(undoFit(f, applyFit(f, [7, -3])), [7, -3], 1e-9);
  });
  test('what is written: the old map and the change in one, in millimetres; nothing when nothing changed', () => {
    const old = { source: 'sensors' as const, position: { x: 'sensor.x', y: 'sensor.y' }, map: { offset: [1, 2] as P2, rotate: 90, scale: 0.001 } };
    expect(alignedTrack(old, NO_FIT)).toBeNull();
    const d = about(moved(NO_FIT, [0.5, 0]), [3, 3], { turn: 10 }), next = alignedTrack(old, d)!;
    expect(next).toMatchObject({ source: 'sensors', position: old.position, map: { rotate: 100, scale: 0.001 } });
    near(applyFit(trackSpec(next)!.map!, [1000, 500]), applyFit(composeFits(old.map, d), [1000, 500]), 0.002);
    // moved back to nothing: no map at all; a mower's size is never written
    expect(alignedTrack({ source: 'gps', entity: 'device_tracker.m', map: { offset: [1, 0], rotate: 0, scale: 1 } }, moved(NO_FIT, [-1, 0]))).toEqual({ source: 'gps', entity: 'device_tracker.m' });
    expect(alignedTrack({ source: 'gps', entity: 'device_tracker.m' }, { offset: [1, 0], rotate: 0, scale: 1.01 })).toEqual({ source: 'gps', entity: 'device_tracker.m', map: { offset: [1, 0] } });
  });
  test('a map nobody has placed: its size by how large its numbers are', () => {
    const v = robot({ source: 'sensors', position: { x: 'sensor.x', y: 'sensor.y' } });
    expect([[25500, 24000], [NaN, 310, -80], [4.2, 1]].map((n) => firstBase(v, n).scale)).toEqual([0.001, 0.01, 1]);
    expect(firstBase(robot({ ...v.track, map: { offset: [1, 1], rotate: 5, scale: 1 } }), [25500]).rotate).toBe(5);
  });
});

describe('a vacuum\'s own map', () => {
  const vac = (source: string, map?: RobotMapFit) => robot({ source: source as any, entity: source === 'valetudo' ? 'sensor.m' : 'camera.m', ...(map && { map }) });
  // the picture of a made-up map: 50 mm a pixel, y down, and the vacuum's y up
  const calibration = [[0, 0], [1000, 0], [0, 1000]].map(([x, y]) => ({ vacuum: { x, y }, map: { x: 100 + x! / 50, y: 200 - y! / 50 } }));
  test('its size by its source, and the way round it is drawn in its app', () => {
    expect(firstBase(vac('valetudo'), [12, 9])).toEqual({ offset: [0, 0], rotate: 0, scale: 0.01, mirror: true });
    expect(firstBase(vac('dreame'), [12, 9])).toEqual({ offset: [0, 0], rotate: 0, scale: 0.001 });
    expect(firstBase(vac('dreame'), [], calibration)).toEqual({ offset: [0, 0], rotate: 0, scale: 0.001 });
    const over = calibration.map((c) => ({ ...c, map: { x: c.map.x, y: 400 - c.map.y } }));           // drawn the other way up
    expect(firstBase(vac('xiaomi-map'), [], over)).toEqual({ offset: [0, 0], rotate: 0, scale: 0.001, mirror: true });
    const quarter = calibration.map((c) => ({ ...c, map: { x: 500 - c.map.y, y: c.map.x } }));
    expect(Math.abs(firstBase(vac('dreame'), [], quarter).rotate)).toBe(90);
  });
  test('its numbers are read by its adapter, and the first line-up is written also when it is not moved', () => {
    const own = VACUUM_MAPS.dreame!({ vacuum_position: { x: 100, y: -200, a: 0 }, charger_position: { x: 0, y: 0 }, rooms: { 1: { x0: -3000, y0: 0, x1: 0, y1: 4000, name: 'Hall' } } })!;
    expect(mapNumbers(own)).toHaveLength(12);
    expect(alignedTrack(vac('dreame').track, NO_FIT, firstBase(vac('dreame'), mapNumbers(own)))).toMatchObject({ map: { scale: 0.001 } });
  });
  test('without track.map it is not shown, and Check the house says why; lined up, it does not', () => {
    const yaml = (line: string) => `house: T\nfloors:\n  - id: g\n    z: 0\n    walls: [{from: [0, 0], to: [5, 0]}, {from: [5, 0], to: [5, 5]}, {from: [5, 5], to: [0, 5]}, {from: [0, 5], to: [0, 0]}]\n    rooms: [{key: r, name: Room, rects: [[0, 0, 5, 5]]}]\n    devices: [{type: cylinder, kind: vacuum, name: Dusty, at: [1, 1], entity: vacuum.v, track: {source: dreame, entity: camera.m${line}}}]\n`;
    const said = (line: string) => houseChecks(loadHouse(yaml(line)).house).filter((c) => c.code === 'robot-place');
    expect(said('')).toMatchObject([{ why: 'map', name: 'Dusty', id: 'g:cylinder:dusty' }]);
    expect(said(', map: {scale: 0.001}')).toEqual([]);
    expect(followProblem({ site: {} } as any, vac('valetudo'))).toBe('map');
  });
});

test('every source of the list gets a tracker: a new one without a case in watch.ts fails here', () => {
  const like: Record<string, Partial<RobotDevice['track']>> = { gps: { entity: 'device_tracker.m' }, sensors: { position: { x: 'sensor.x', y: 'sensor.y' } }, mammotion: { position: 'device_tracker.m' },
    dreame: { entity: 'camera.m' }, 'xiaomi-map': { entity: 'camera.m' }, valetudo: { entity: 'sensor.m' } };
  const geo = { lat: 59, lon: 18, north: 0, anchor: [0, 0] as P2 };
  for (const source of TRACK_SOURCES) {
    const w = new RobotWatch([{ ...robot({ source, map: { offset: [0, 0], rotate: 0, scale: 1 }, ...like[source] } as any), entity: 'vacuum.v' }], geo);
    expect([source, w.trackers.length]).toEqual([source, 1]);
  }
});
test('a vacuum that only tells its place is lined up too: with nothing in the house file it is heard, in metres', () => {
  const at = '2030-06-01T10:00:00Z', st = (attributes = {}) => ({ state: 'cleaning', attributes, last_changed: at, last_updated: at });
  const cases = { roborock: { 'roborock.get_vacuum_current_position@vacuum.v': { at, response: { 'vacuum.v': { x: 25500, y: 27500 } } } }, ecovacs: { 'ecovacs.raw_get_positions@vacuum.v': { at, response: { 'vacuum.v': { ret: 'ok', resp: { body: { code: 0, data: { deebotPos: { x: 25500, y: 27500, a: 0, invalid: 0 } } } } } } } }, roomba: {} };
  for (const [source, answers] of Object.entries(cases)) {
    const r: RobotDevice = { id: 'v', kind: 'vacuum', floor: 'main', entity: 'vacuum.v', track: { source: source as any } };
    expect([source, followProblem({ site: {} } as any, r), new RobotWatch([r], null).trackers.length]).toEqual([source, 'map', 0]);
    const w = new RobotWatch([{ ...r, track: { ...r.track, map: firstBase(r, []) } }], null);
    w.hear({ 'vacuum.v': st(source === 'roomba' ? { position: '(25500, 27500, 0)' } : {}) }, answers);
    const p = w.tracks(Date.parse(at))[0]!.position!;
    near([p.x, p.y], [25.5, 27.5], 1e-6);
  }
});

describe('a place to start from', () => {
  const room = (name: string, x: number, y: number): RobotTrack['areas'][number] => ({ id: name, name, kind: 'room', outline: [[x - 1, y - 1], [x + 1, y - 1], [x + 1, y + 1], [x - 1, y + 1]] });
  test('its rooms on the drawn rooms of the same name; one name twice says nothing', () => {
    const t = track({ areas: [room('Hall', 0, 0), room('kitchen ', 4, 0), room('Bath', 0, 3)] });
    const drawn = { rooms: [{ name: 'Hall', middle: [5, 5] as P2 }, { name: 'Kitchen', middle: [5, 9] as P2 }, { name: 'Bath', middle: [2, 5] as P2 }] };
    const g = guessFit(t, drawn, false)!;
    expect([g.by, g.fit.rotate.toFixed(1), g.error < 1e-6]).toEqual(['rooms', '90.0', true]);
    expect(guessFit(track({ areas: [room('Hall', 0, 0), room('Hall', 4, 0)] }), drawn, false)).toBeNull();
  });
  test('else its dock on the drawn dock; a dock it has not told is no help', () => {
    expect(guessFit(track({ dock: [1, 1] }), { dock: [3, 0], rooms: [] }, false)).toMatchObject({ by: 'dock', fit: { offset: [2, -1], rotate: 0, scale: 1 } });
    expect(guessFit(track({ dock: [1, 1], source: 'gps' }), { dock: [3, 0], rooms: [] }, true)).toBeNull();
  });
  test('the middle of a room in two parts, the points one can take, and the nearest', () => {
    expect(rectsMiddle([[0, 0, 2, 2], [2, 0, 4, 1]])!.map((v) => v.toFixed(3))).toEqual(['1.667', '0.833']);
    expect(rectsMiddle([])).toBeNull();
    const t = track({ dock: [0, 0], position: { x: 4, y: 2 }, trail: [[[0, 0], [4, 2]]] });
    expect(mapPoints(t)).toHaveLength(4);
    expect(mapMiddle(t)).toEqual([2, 1]);
    expect([nearest([[0, 0], [1, 0]], [0.8, 0], 0.5), nearest([[0, 0]], [2, 0], 0.5)]).toEqual([[1, 0], null]);
  });
});

test('one edit of the house, and undo takes it back', () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  let ed: Editor;
  try {
    ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.rebuild = () => {};
    ed.load(source, { label: 'a', name: 'a.yaml', readFile: async () => new Uint8Array() } as Source);
  } finally { if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document'); }
  const was: RobotDevice['track'] = { source: 'sensors', position: { x: 'sensor.x', y: 'sensor.y' }, map: { offset: [0, 0], rotate: 0, scale: 0.001 } };
  expect(ed.edit((d) => { applyCommands(d, [{ op: 'device.add', floor: 'main', kind: 'vacuum', type: 'cylinder', name: 'V', at: [1, 1], entity: 'vacuum.v', track: was } as any]); })).toBe(true);
  const before = ed.doc!.toString(), geo = JSON.stringify(ed.raw.site?.geo);
  const fit = fitPairs(pairs({ offset: [4, -2], rotate: 37, scale: 1 }, 3), false)!;
  expect(ed.edit((d) => { applyCommands(d, [{ op: 'device.set', id: 'main:cylinder:v', track: alignedTrack(was, fit.fit) } as any]); })).toBe(true);
  expect(ed.doc!.toString()).toContain('rotate: 37');
  expect(JSON.stringify(ed.raw.site?.geo)).toBe(geo);
  ed.undo();
  expect(ed.doc!.toString()).toBe(before);
});
