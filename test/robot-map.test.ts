// Which of its maps a vacuum uses, and whether that still lies where it was lined up (#957): made-up maps of the house in
// test/fixtures/robot-floors. No real robot, no Home Assistant.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanFit, guessFit, mapNumbers, nextBase, rectsMiddle } from '../src/core/robot-align.ts';
import { dreameMap } from '../src/core/robot-adapters/dreame.ts';
import type { HeardState } from '../src/core/robot-adapters/gps.ts';
import { RobotWatch } from '../src/core/robot-adapters/watch.ts';
import { houseChecks } from '../src/core/house-checks.ts';
import { checkRules } from '../src/core/rule-check.ts';
import { loadHouse } from '../src/core/index.ts';
import { followProblem, robotsOf } from '../src/core/robot-house.ts';
import { mapOn, mapSignature, OutsideCount, placedTrack, sameSignature, toldOf } from '../src/core/robot-map.ts';
import { applyFit, composeFits, trackProblem, trackSpec, type RobotDevice, type RobotTrack } from '../src/core/robot-track.ts';
import { robotTag } from '../src/core/robot-words.ts';
import { applyCommands } from '../src/app/commands.ts';
import { SimRound, simRobots } from '../src/app/sim-robots.ts';
import { robotWay } from '../src/geom/robot-cover.ts';
import { usedEntities } from '../src/ha/match.ts';
import type { P2 } from '../src/core/spec.ts';
import { A, again, B, cameraOf, own, type MadeMap } from './robot-maps.ts';

const FILE = readFileSync(join(import.meta.dir, 'fixtures/robot-floors/house.yaml'), 'utf8'), ID = 'ground:cylinder:dusty', DOCK: P2 = [5.6, 0.4];
const T0 = Date.parse('2030-06-01T10:00:00Z'), iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const told = (m: MadeMap) => toldOf(dreameMap(cameraOf(m, [1, 1]))!);
const fitOf = (m: MadeMap) => cleanFit({ ...m.fit, scale: 0.001 });
/** The house with these maps lined up, one after the other, as the tool writes them. */
function lined(...maps: [MadeMap, string][]) {
  const h = loadHouse(FILE), doc = h.document;
  for (const [m, floor] of maps) {
    const track = placedTrack(doc.findItem(ID)!.item.track, 'ground', told(m), floor, fitOf(m));
    if (track) applyCommands(doc, [{ op: 'device.set', id: ID, track } as any]);
  }
  return loadHouse(doc.toString());
}
const robotIn = (h: ReturnType<typeof loadHouse>): RobotDevice => robotsOf(h.house)[0]!;
class Heard {
  s = 0;
  readonly w: RobotWatch;
  constructor(r: RobotDevice) { this.w = new RobotWatch([r], null); }
  say(attributes: Record<string, unknown>, seconds = 5, doing = 'cleaning'): RobotTrack | undefined {
    this.s += seconds;
    const cam: HeardState = { state: 'idle', attributes, last_updated: iso(this.s) };
    this.w.hear({ 'camera.dusty_map': cam, 'vacuum.dusty': { state: doing, last_updated: iso(0) } });
    return this.now;
  }
  get now(): RobotTrack | undefined { return this.w.tracks(T0 + this.s * 1000)[0]; }
}
const near = (p: { x: number; y: number } | undefined, q: P2, d = 0.01) => expect(Math.hypot(p!.x - q[0], p!.y - q[1])).toBeLessThan(d);
const atDock = (t: RobotTrack | undefined, doubt: string) => {
  expect([t!.doubt, t!.frame, t!.trail, t!.route, t!.done, t!.areas, t!.position]).toEqual([doubt, 'ground', [], [], [], [], { x: DOCK[0], y: DOCK[1] }] as any);
};

describe('two maps, ground and upper', () => {
  const h = lined([A, 'ground'], [B, 'upper']);
  test('the robot is on the floor of the map it uses, where it is there, and its line begins anew', () => {
    const v = new Heard(robotIn(h));
    v.say(cameraOf(A, [2, 3])); v.say(cameraOf(A, [3, 3]));
    expect([v.now!.frame, v.now!.doubt, v.now!.trail[0]!.length, v.now!.areas.length]).toEqual(['ground', undefined, 2, 3]);
    near(v.now!.position, [3, 3]);
    v.say(cameraOf(B, [8, 6.5]));
    expect([v.now!.frame, v.now!.doubt, v.now!.trail.flat().length]).toEqual(['upper', undefined, 1]);
    near(v.now!.position, [8, 6.5]);
    expect(v.now!.dock).toBeUndefined();                    // its dock is downstairs, not in the same place up here
    v.say(cameraOf(A, [2, 3]));
    expect([v.now!.frame, v.now!.trail.flat().length]).toEqual(['ground', 1]);
    near({ x: v.now!.dock![0], y: v.now!.dock![1] }, DOCK);
  });
  test('a map nobody has lined up is not drawn on another floor: the robot is in its dock and says why', () => {
    const v = new Heard(robotIn(h));
    atDock(v.say(cameraOf({ ...B, id: 12, name: 'Attic', fit: { offset: [0, 0], rotate: 90 } }, [5, 5])), 'new');
    expect(robotTag(v.now!, T0, (s) => s)).toEqual({ title: 'Dusty', seen: 'its map is not lined up yet', old: true });
  });
  test('the first map lined up, the second not yet: upstairs it is in its dock', () => {
    const v = new Heard(robotIn(lined([A, 'ground'])));
    v.say(cameraOf(A, [2, 3]));
    atDock(v.say(cameraOf(B, [8, 6.5])), 'new');
  });
  test('the same map under a new name and a new id is known by its rooms and its dock', () => {
    const v = new Heard(robotIn(h));
    v.say(cameraOf({ ...A, id: 40, name: 'Ground' }, [2, 3]));
    expect([v.now!.frame, v.now!.doubt]).toEqual(['ground', undefined]);
    near(v.now!.position, [2, 3]);
  });
  test('without names, by its rooms and its size', () => {
    const { names: _, ...a } = told(A), { names: _b, ...b } = told(B), track = { ...robotIn(h).track };
    expect([mapOn(track, 'ground', { names: [], ...a })!.floor, mapOn(track, 'ground', { names: [], ...b })!.floor]).toEqual(['ground', 'upper']);
  });
});

describe('the same map, or a new one', () => {
  const h = lined([A, 'ground']);
  test('the same rooms keep the fit, also when their edges have moved a little, or they have other names', () => {
    const v = new Heard(robotIn(h)), wider = { ...A, rooms: A.rooms.map((r) => (r.id === 1 ? { ...r, name: 'Lounge', rect: [-0.2, 0, 6, 8.15] as const } : r)) };
    v.say(cameraOf(wider, [2, 3]));
    expect(v.now!.doubt).toBeUndefined();
    near(v.now!.position, [2, 3]);
    expect(sameSignature(told(A).signature, told(wider).signature, 0.001)).toBe(true);
  });
  test('mapped again, with another [0, 0] and turned: nothing is drawn, whatever it tells of', () => {
    const box = (m: MadeMap) => ({ ...cameraOf(m, [2, 3]) });
    for (const [what, attrs] of Object.entries({ 'under the same name': box(again), 'rooms alone': { ...box(again), charger_position: undefined }, 'dock alone': { ...box(again), rooms: undefined } }))
      expect([what, new Heard(robotIn(h)).say(attrs)?.doubt]).toEqual([what, what === 'dock alone' ? 'dock' : 'changed']);
    atDock(new Heard(robotIn(h)).say(box(again)), 'changed');
  });
  test('its [0, 0] is in its dock both times, and only the turn is new: the box of its rooms tells', () => {
    const turned = { ...A, fit: { offset: DOCK, rotate: 180 as const } };
    atDock(new Heard(robotIn(h)).say(cameraOf(turned, [2, 3])), 'changed');
  });
  test('other rooms, or one more', () => {
    for (const rooms of [A.rooms.slice(1), [...A.rooms, { id: 4, rect: [0, 0, 1, 1] as const }], A.rooms.map((r) => ({ ...r, id: r.id + 10 }))])
      expect(new Heard(robotIn(h)).say(cameraOf({ ...A, rooms }, [2, 3]))!.doubt).toBe('changed');
  });
  test('back on the map it was: it is followed again', () => {
    const v = new Heard(robotIn(h));
    v.say(cameraOf(again, [2, 3]));
    v.say(cameraOf(A, [2, 3]));
    expect(v.now!.doubt).toBeUndefined();
    near(v.now!.position, [2, 3]);
  });
  test('a moved dock: in doubt until the drawing has it there too', () => {
    const moved = { ...A, dock: [9.5, 7.5] as P2 };
    atDock(new Heard(robotIn(h)).say(cameraOf(moved, [2, 3])), 'dock');
    expect(new Heard(robotIn(h)).say(cameraOf({ ...A, dock: [5.6, 0.8] }, [2, 3]))!.doubt).toBeUndefined();      // 0.4 m
    applyCommands(h.document, [{ op: 'device.set', id: ID, at: [9.5, 7.5] } as any]);
    const there = robotIn(loadHouse(h.document.toString()));
    expect(new Heard(there).say(cameraOf(moved, [2, 3]))!.doubt).toBeUndefined();
    // and one that was only moved in the drawing is still known by where it was
    expect(new Heard(there).say(cameraOf(A, [2, 3]))!.doubt).toBeUndefined();
  });
  test('without a dock in the house it has no place at all', () => {
    const { at: _, ...r } = robotIn(lined([A, 'ground'])), t = new Heard(r).say(cameraOf(again, [2, 3]))!;
    expect([t.doubt, t.position, t.dock, t.trail]).toEqual(['changed', undefined, undefined, []]);
  });
});

describe('outside every room', () => {
  /** A map without rooms and without a dock: only where it drives can tell. */
  const bare = (p: P2) => ({ ...cameraOf(A, p), rooms: undefined, charger_position: undefined });
  const r = () => robotIn(lined([A, 'ground']));
  const line = (n: number, y = -2): P2[] => Array.from({ length: n }, (_, i) => [1 + i * 0.4, y]);
  test('ten places outside: in doubt; nine, or one inside between them: not', () => {
    const v = new Heard(r());
    line(9).forEach((p) => v.say(bare(p)));
    expect(v.now!.doubt).toBeUndefined();
    v.say(bare([2, 2])); line(9, -1.5).forEach((p) => v.say(bare(p)));
    expect(v.now!.doubt).toBeUndefined();
    atDock(v.say(bare([9, -2])), 'outside');
    atDock(v.say(bare([2, 2])), 'outside');                 // a room that it seems to be in by chance does not bring it back
  });
  test('how often it is told, and when, does not matter', () => {
    for (const [times, seconds] of [[1, 30], [50, 0.2], [3, 4000]] as const) {
      const v = new Heard(r()), after = (p: P2) => { for (let i = 0; i < times; i++) v.say(bare(p), seconds); return v.now!.doubt; };
      const all = line(12).map(after);
      expect([times, all.indexOf('outside')]).toEqual([times, 9]);
    }
    const still = new Heard(r());
    for (let i = 0; i < 100; i++) still.say(bare([3 + (i % 2) * 0.05, -2]));
    expect(still.now!.doubt).toBeUndefined();               // it stands in one place
  });
  test('beside a wall is not outside, and a floor without rooms says nothing', () => {
    const v = new Heard(r());
    line(20, -0.25).forEach((p) => v.say(bare(p)));
    expect(v.now!.doubt).toBeUndefined();
    const none = new OutsideCount([]);
    line(20).forEach((p) => none.hear(p));
    expect(none.out).toBe(false);
  });
  test('a whole line at once: its end counts, points close to each other as one', () => {
    const rooms: P2[][] = [[[0, 0], [10, 0], [10, 8], [0, 8]]], said = (...lines: P2[][]) => { const c = new OutsideCount(rooms); c.line(lines); return c.out; };
    const dense = Array.from({ length: 60 }, (_, i): P2 => [1 + i * 0.02, -2]);
    expect([said([[1, 1]], line(10)), said(line(9)), said(line(20), [[1, 1]]), said(dense), said(line(5), line(5).map(([x, y]): P2 => [x + 3, y])), said()]).toEqual([true, false, false, false, true, false]);
  });
  test('told that it is right all the same, it is not asked again', () => {
    const h = lined([A, 'ground']), track = placedTrack(h.document.findItem(ID)!.item.track, 'ground', told(A), 'ground', fitOf(A), true)!;
    applyCommands(h.document, [{ op: 'device.set', id: ID, track } as any]);
    const v = new Heard(robotIn(loadHouse(h.document.toString())));
    line(15).forEach((p) => v.say(bare(p)));
    expect(v.now!.doubt).toBeUndefined();
  });
});

describe('in the house file', () => {
  test('a file with one `track.map` is used as before, whatever the robot tells', () => {
    const r = robotIn(loadHouse(FILE));
    expect([r.rooms, Object.keys(r.track)]).toEqual([undefined, ['source', 'entity', 'map']]);
    for (const m of [A, B, again]) { const t = new Heard(r).say(cameraOf(m, [2, 3]))!; expect([t.frame, t.doubt, t.areas.length]).toEqual(['ground', undefined, 3]); }
  });
  test('lined up, the map is known again; comments, the other keys and numbers of others stay', () => {
    const text = lined([A, 'ground'], [B, 'upper']).document.toString(), track = loadHouse(text).document.findItem(ID)!.item.track;
    for (const c of ['# the vacuum, and how its map of each floor lies', '# its dock', '# the map camera', '# ground floor']) expect(text).toContain(c);
    expect(track).toEqual({ source: 'dreame', entity: 'camera.dusty_map', map: { offset: [5.6, 0.4], rotate: 90, scale: 0.001, signature: told(A).signature, dock: [0, 0] },
      maps: { Upstairs: { offset: [2, 1], scale: 0.001, signature: told(B).signature } }, floors: { Downstairs: 'ground', Upstairs: 'upper' } });
    expect(placedTrack(track, 'ground', told(B), 'upper', fitOf(B))).toBeNull();
    // all else in the file is as it was
    const strip = (s: string) => s.replace(/ {10}map: [\s\S]*?(?= {2}- id: upper)/, '');
    expect(strip(text)).toBe(strip(FILE));
  });
  test('an old file whose robot is upstairs first: the ground floor keeps its `map`', () => {
    const h = lined([B, 'upper']), v = new Heard(robotIn(h));
    expect(h.document.findItem(ID)!.item.track.map).toEqual({ offset: [5.6, 0.4], rotate: 90, scale: 0.001 });
    v.say(cameraOf(A, [2, 3]));
    expect([v.now!.frame, v.now!.doubt]).toEqual(['ground', undefined]);
    near(v.now!.position, [2, 3]);
    v.say(cameraOf(B, [2, 3]));
    expect(v.now!.frame).toBe('upper');
  });
  test('mapped again and lined up again: under the same name in its place, under a new one beside it', () => {
    const same = lined([A, 'ground'], [B, 'upper'], [again, 'ground']).document.findItem(ID)!.item.track;
    expect([same.map.offset, same.map.rotate, Object.keys(same.maps)]).toEqual([[3, 6], 180, ['Upstairs']]);
    const other = lined([A, 'ground'], [{ ...again, name: 'Map 2' }, 'ground']), track = other.document.findItem(ID)!.item.track, v = new Heard(robotIn(other));
    expect([track.map.rotate, track.maps['Map 2'].rotate, track.floors]).toEqual([90, 180, { Downstairs: 'ground', 'Map 2': 'ground' }]);
    for (const m of [{ ...again, name: 'Map 2' }, A]) { v.say(cameraOf(m, [7, 6])); expect(v.now!.doubt).toBeUndefined(); near(v.now!.position, [7, 6]); }
  });
  test('lined up while the robot says less of its map than before: it is still known by its rooms', () => {
    const raw = lined([A, 'ground']).document.findItem(ID)!.item.track;
    const next = (t: object) => (placedTrack(raw, 'ground', { names: ['Downstairs'], ...t }, 'ground', { ...fitOf(A), rotate: 91 }) as any).map;
    expect([next({}).signature, next({}).dock]).toEqual([told(A).signature, [0, 0]]);
    expect([next({ dock: [4000, 0] }).signature, next({ dock: [4000, 0] }).dock]).toEqual([undefined, [4000, 0]]);
  });
  test('a map whose floor was chosen wrong is put right', () => {
    const h = lined([A, 'ground'], [B, 'ground'], [B, 'upper']);
    expect(new Heard(robotIn(h)).say(cameraOf(B, [2, 3]))!.frame).toBe('upper');
    expect(h.document.findItem(ID)!.item.track.floors).toEqual({ Downstairs: 'ground', Upstairs: 'upper' });
  });
  test('a robot that names no maps has one a floor', () => {
    const bare = (m: MadeMap) => ({ ...told(m), names: [] }), a = placedTrack({ source: 'valetudo', entity: 'sensor.m' }, 'ground', bare(A), 'ground', fitOf(A))!;
    const b = placedTrack(a, 'ground', bare(B), 'upper', fitOf(B))!, c = placedTrack(b, 'ground', bare({ ...B, fit: { offset: [4, 4], rotate: 270 } }), 'upper', { scale: 0.001 })!;
    expect([Object.keys(a), b.floors, Object.keys(b.maps as object), Object.keys(c.maps as object)]).toEqual([['source', 'entity', 'map'], { upper: 'upper' }, ['upper'], ['upper']]);
    const spec = trackSpec(b)!;
    expect([mapOn(spec, 'ground', bare(A))!.floor, mapOn(spec, 'ground', bare(B))!.floor]).toEqual(['ground', 'upper']);
    // nothing told yet: nothing is said of it
    expect(mapOn(spec, 'ground', { names: [] })).toBeNull();
  });
  test('a scale is not rounded to a millimetre', () => {
    const h = loadHouse(FILE);
    applyCommands(h.document, [{ op: 'device.set', id: ID, track: { source: 'dreame', entity: 'camera.dusty_map', map: { offset: [1.23456, 2], scale: 0.00102345 } } } as any]);
    expect(h.document.findItem(ID)!.item.track.map).toEqual({ offset: [1.235, 2], scale: 0.00102345 });
  });
  test('what is wrong is told', () => {
    const with_ = (o: object) => trackProblem({ source: 'dreame', entity: 'camera.m', ...o }, 'vacuum');
    expect(with_({ maps: { Up: { offset: [1, 2], rotate: 90, scale: 0.001, mirror: true, signature: 'r1.a', dock: [1, 2], outside: true } }, floors: { Up: 'upper' }, selected: 'select.robot_selected_map' })).toBeUndefined();
    expect(with_({ maps: { Up: { scale: 0 } } })).toMatch(/track\.maps\.Up\.scale/);
    expect(with_({ maps: { Up: 3 } })).toMatch(/track\.maps\.Up/);
    expect(with_({ maps: [] })).toMatch(/track\.maps/);
    expect(with_({ map: { dock: [1] } })).toMatch(/track\.map\.dock/);
    expect(with_({ map: { signature: 3 } })).toMatch(/track\.map\.signature/);
    expect(with_({ selected: 'Upstairs' })).toMatch(/track\.selected/);
    expect(trackProblem({ source: 'gps', entity: 'device_tracker.m', maps: {} }, 'mower')).toMatch(/only for a vacuum/);
    expect(followProblem({ site: {} } as any, { id: 'v', kind: 'vacuum', floor: 'g', track: trackSpec({ source: 'dreame', entity: 'camera.m', maps: { Up: { scale: 0.001 } } })! })).toBeNull();
    expect([...usedEntities({ floors: [{ devices: [{ track: { source: 'roborock', selected: 'select.robot_selected_map' } }] }] }).keys()]).toEqual(['select.robot_selected_map']);
  });
  test('Check the house says what Live heard, once, and can leave it out', () => {
    const { house } = lined([A, 'ground']);
    expect(houseChecks(house).filter((c) => c.code === 'robot-place')).toEqual([]);
    expect(houseChecks(house, (id) => (id === ID ? 'changed' : null)).filter((c) => c.code === 'robot-place')).toMatchObject([{ why: 'doubt', doubt: 'changed', name: 'Dusty', floor: 'ground' }]);
    const r = checkRules(house, [`robot-place:${ID}`], undefined, () => 'dock');
    expect([r.list.filter((v) => v.rule === 'robot-place').length, r.aside.length]).toEqual([0, 1]);
  });
});

test('the guess of #953 lays the new map on the drawn rooms', () => {
  const h = lined([A, 'ground']), r = robotIn(h), m = dreameMap(cameraOf(again, [7, 6]))!, base = nextBase(r, mapNumbers(m));
  expect(base).toEqual({ offset: [0, 0], rotate: 0, scale: 0.001 });
  const t = new Heard({ ...r, rooms: undefined, track: { source: 'dreame', entity: 'camera.dusty_map', map: base } }).say(cameraOf(again, [7, 6]))!;
  const g = guessFit(t, { dock: DOCK, rooms: h.house.floors[0]!.rooms.map((q) => ({ name: q.name!, middle: rectsMiddle(q.rects)! })) }, false)!;
  expect([g.by, g.error < 0.01]).toEqual(['rooms', true]);
  const p = applyFit(composeFits(base, g.fit), own(again.fit, [7, 6]));
  near({ x: p[0], y: p[1] }, [7, 6]);
});

describe('vacuums that only tell where they are', () => {
  const POS = 'roborock.get_vacuum_current_position@vacuum.v', MAPS = 'roborock.get_maps@vacuum.v';
  const two = { maps: [{ flag: 0, name: 'Down', rooms: { 16: 'Hall', 17: 'Kitchen' } }, { flag: 1, name: '', rooms: { 16: 'Loft' } }] };
  const track = { source: 'roborock' as const, selected: 'select.v_selected_map', map: { offset: [0, 0] as P2, rotate: 0, scale: 0.001, signature: mapSignature([{ id: '16' }, { id: '17' }])! }, maps: { 'Map 1': { offset: [1, 1] as P2, rotate: 90, scale: 0.001 } }, floors: { Down: 'ground', 'Map 1': 'upper' } };
  const hear = (w: RobotWatch, x: number, y: number, s: number, maps: unknown, map?: string) => {
    w.hear({ 'vacuum.v': { state: 'cleaning', last_updated: iso(0), last_changed: iso(0) }, ...(map && { 'select.v_selected_map': { state: map } }) }, { [POS]: { at: iso(s), response: { 'vacuum.v': { x, y } } }, ...(maps ? { [MAPS]: { at: iso(0), response: { 'vacuum.v': maps } } } : {}) });
    return w.tracks(T0 + s * 1000)[0];
  };
  const robot = (t: object): RobotDevice => ({ id: 'v', kind: 'vacuum', floor: 'ground', at: DOCK, entity: 'vacuum.v', track: t as any });
  test('Roborock: `track.selected` says which map, and the answers read before that are placed anew', () => {
    const w = new RobotWatch([robot(track)], null);
    expect(hear(w, 2000, 1000, 0, null)).toBeUndefined();                    // nothing told of the map yet, so nothing is shown
    const t = hear(w, 2000, 1000, 0, two, 'Map 1')!;
    expect([t.frame, t.doubt]).toEqual(['upper', undefined]);
    near(t.position, [0, 3]);
    const old = hear(w, 2000, 1000, 0, two, 'Down');                          // the last answer is of the other map
    expect(old).toBeUndefined();
    near(hear(w, 2000, 3000, 30, two, 'Down')!.position, [2, 3]);
    expect(w.tracks(T0 + 30e3)[0]!.frame).toBe('ground');
  });
  test('without it, and with several maps, it says that it cannot tell', () => {
    const { selected: _, ...rest } = track, t = hear(new RobotWatch([robot(rest)], null), 2000, 1000, 0, two)!;
    atDock(t, 'which');
  });
  test('Roborock with other rooms than when it was lined up', () => {
    const { selected: _, maps: _m, ...rest } = track;
    const one = (rooms: object) => hear(new RobotWatch([robot(rest)], null), 2000, 1000, 0, { maps: [{ flag: 0, name: 'Down', rooms }] })!.doubt;
    expect([one({ 17: 'x', 16: 'y' }), one({ 16: 'x', 18: 'y' })]).toEqual([undefined, 'changed']);
  });
  test('Ecovacs tells its dock, and is known by that', () => {
    const at = (x: number, y: number, dx: number, dy: number, s: number) => ({ 'ecovacs.raw_get_positions@vacuum.v': { at: iso(s), response: { 'vacuum.v': { ret: 'ok', resp: { body: { code: 0, data: { deebotPos: { x, y, a: 0, invalid: 0 }, chargePos: { x: dx, y: dy, a: 0, invalid: 0 } } } } } } } });
    const w = new RobotWatch([robot({ source: 'ecovacs', map: { offset: [0, 0], rotate: 0, scale: 0.001, dock: [5600, 400] } })], null), st = { 'vacuum.v': { state: 'cleaning', last_updated: iso(0), last_changed: iso(0) } };
    w.hear(st, at(2000, 2000, 5600, 500, 0));
    expect(w.tracks(T0)[0]!.doubt).toBeUndefined();
    w.hear(st, at(2000, 2000, 100, 100, 30));
    atDock(w.tracks(T0 + 30e3)[0], 'dock');
  });
});

test('the made-up vacuum of Live\'s simulation: carried upstairs, and with a new map', () => {
  const { house } = loadHouse(FILE), of = simRobots(house)[0]!, r = new SimRound(of, robotWay(house, of)), up = { ...of, floor: 'upper', at: [5, 2.5] as P2 };
  r.away = new SimRound(up, robotWay(house, up));
  expect(r.track(T0)).toMatchObject({ frame: 'ground', dock: DOCK, activity: 'working' });
  r.carried = true;
  const t = r.track(T0);
  r.step(4);
  expect([t.frame, t.dock, t.trail.length, r.track(T0).position!.x === t.position!.x && r.track(T0).position!.y === t.position!.y]).toEqual(['upper', undefined, 1, false]);
  r.remapped = true;
  atDock(r.track(T0), 'changed');
});
