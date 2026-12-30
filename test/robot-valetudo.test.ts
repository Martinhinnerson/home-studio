// Valetudo's map (#956): a made-up one of two rooms, shaped as Valetudo's own source says (centimetres from the top left
// corner, y down), as a sensor's attributes and packed into a picture by the test itself.
import { describe, expect, test } from 'bun:test';
import { crc32, deflateSync } from 'node:zlib';
import type { HeardState } from '../src/core/robot-adapters/gps.ts';
import { RobotWatch } from '../src/core/robot-adapters/watch.ts';
import { PATH_CAP } from '../src/core/robot-adapters/vacuum-map.ts';
import { pixelOutline, valetudoMap } from '../src/core/robot-adapters/valetudo.ts';
import { valetudoFromBytes } from '../src/core/robot-adapters/valetudo-picture.ts';
import { trackProblem, type RobotDevice } from '../src/core/robot-track.ts';
import { compactState, followedState } from '../src/ha/live.ts';
import type { P2 } from '../src/core/spec.ts';

const T0 = Date.parse('2030-06-01T10:00:00Z'), iso = (s: number) => new Date(T0 + s * 1000).toISOString();
/** The map's corner lies at [2, 9] in the house, and the map is turned a quarter: its right is the house's north, and its
 *  down the house's east. Worked out by hand: map (x, y) cm is [2 + y / 100, 9 + x / 100]. */
const FIT = { offset: [2, 9] as P2, rotate: 90, scale: 0.01, mirror: true };
const house = (x: number, y: number): P2 => [2 + y / 100, 9 + x / 100];
/** Pixels of 5 cm: a rectangle as runs. */
const box = (x: number, y: number, w: number, h: number) => Array.from({ length: h }, (_, i) => [x, y + i, w]).flat();
const layer = (type: string, compressedPixels: number[], metaData = {}) => ({ __class: 'MapLayer', metaData: { area: 1, ...metaData }, type, pixels: [], dimensions: {}, compressedPixels });
const path = Array.from({ length: 25 }, (_, i): P2 => [100 + (i % 5) * 20, 100 + Math.floor(i / 5) * 20]);
const ahead: P2[] = [[180, 180], [200, 180], [220, 200], [240, 220], [260, 220], [300, 220]];
const map = () => ({
  __class: 'ValetudoMap', metaData: { version: 2, nonce: 'n', totalLayerArea: 1 }, size: { x: 1000, y: 1000 }, pixelSize: 5,
  layers: [layer('floor', box(10, 10, 120, 60)), layer('wall', [9, 9, 122]), layer('segment', box(10, 10, 60, 60), { segmentId: '1', name: 'Hall', active: true }),
    layer('segment', [...box(70, 10, 60, 30), ...box(70, 40, 20, 30)], { segmentId: '2' })],
  entities: [
    { __class: 'PointMapEntity', metaData: { angle: 90 }, points: [180, 180], type: 'robot_position' },
    { __class: 'PointMapEntity', metaData: { angle: 0 }, points: [60, 60], type: 'charger_location' },
    { __class: 'PathMapEntity', metaData: {}, points: path.flat(), type: 'path' },
    { __class: 'PathMapEntity', metaData: {}, points: ahead.flat(), type: 'predicted_path' },
    { __class: 'PolygonMapEntity', metaData: {}, points: [400, 60, 450, 60, 450, 120, 400, 120], type: 'no_go_area' },
    { __class: 'PolygonMapEntity', metaData: {}, points: [0, 0, 9, 0, 9, 9, 0, 9], type: 'no_mop_area' },
    { __class: 'LineMapEntity', metaData: {}, points: [350, 60, 350, 200], type: 'virtual_wall' },
  ],
});
const robot = (): RobotDevice => ({ id: 'v', kind: 'vacuum', floor: 'main', name: 'Vacuum', entity: 'vacuum.v', track: { source: 'valetudo', entity: 'sensor.v', map: FIT } });
const sensor = (attributes: Record<string, unknown>, s = 0): HeardState & { entity_id: string } => ({ entity_id: 'sensor.v', state: 'map', attributes, last_updated: iso(s) });
const near = (a: readonly number[] | undefined, b: readonly number[]) => { expect(Math.abs(a![0]! - b[0]!)).toBeLessThan(0.001); expect(Math.abs(a![1]! - b[1]!)).toBeLessThan(0.001); };
const corners = (o: readonly P2[], want: readonly P2[]) => {
  expect(o).toHaveLength(want.length);
  for (const w of want) expect(o.some((p) => Math.hypot(p[0] - w[0], p[1] - w[1]) < 0.001)).toBe(true);
};

describe('the map in a sensor', () => {
  test('driven and planned path, rooms, dock and zones in their places, through what the server lets by', () => {
    const w = new RobotWatch([robot()], null);
    w.hear({ 'sensor.v': followedState(sensor(map())), 'vacuum.v': { state: 'cleaning', last_updated: iso(0) } });
    const t = w.tracks(T0 + 1000)[0]!;
    near([t.position!.x, t.position!.y], house(180, 180));
    expect(t.position!.heading!).toBeCloseTo(90, 6);          // 90 is right on its map, and that is the house's north
    near(t.dock, house(60, 60));
    expect(t.trail.map((l) => l.length)).toEqual([25]);
    path.forEach((p, i) => near(t.trail[0]![i], house(...p)));
    expect(t.route.map((l) => l.length)).toEqual([6]);
    ahead.forEach((p, i) => near(t.route[0]![i], house(...p)));
    expect(t.areas.map((a) => [a.id, a.kind, a.name])).toEqual([['room:1', 'room', 'Hall'], ['room:2', 'room', undefined], ['no-go:0', 'no-go', undefined], ['wall:0', 'no-go', undefined]]);
    corners(t.areas[0]!.outline, [house(50, 50), house(350, 50), house(350, 350), house(50, 350)]);
    corners(t.areas[1]!.outline, [house(350, 50), house(650, 50), house(650, 200), house(450, 200), house(450, 350), house(350, 350)]);
    corners(t.areas[2]!.outline, [house(400, 60), house(450, 60), house(450, 120), house(400, 120)]);
    expect([t.source, t.activity, t.freshness]).toEqual(['valetudo', 'working', 'ok']);
  });
  test('the angle: 0 is up on its map, and it goes clockwise', () => {
    const turn = (angle: number) => valetudoMap({ pixelSize: 5, entities: [{ type: 'robot_position', points: [1, 1], metaData: { angle } }] })!.position!.heading!;
    const way = (h: number) => [Math.round(Math.cos(h * Math.PI / 180)) + 0, Math.round(Math.sin(h * Math.PI / 180)) + 0];
    expect([0, 90, 180, 270].map((a) => way(turn(a)))).toEqual([[0, -1], [1, 0], [0, 1], [-1, 0]]);
  });
  test('only what is drawn leaves the server: a long path is cut, and the snapshot of all entities has none of it', () => {
    const m = map();
    m.entities[2]!.points = Array.from({ length: 2 * (PATH_CAP + 500) }, (_, i) => i);
    const a = followedState(sensor({ ...m, password: 'x', friendly_name: 'Map' })).attributes as any;
    expect(Object.keys(a).sort()).toEqual(['entities', 'friendly_name', 'layers', 'pixelSize']);
    expect(a.entities.find((e: any) => e.type === 'path').points).toEqual(m.entities[2]!.points.slice(1000));
    expect(a.entities.some((e: any) => e.type === 'no_mop_area')).toBe(false);
    expect(a.layers.map((l: any) => l.metaData.segmentId)).toEqual(['1', '2']);
    expect(compactState(sensor(m)).attributes).toEqual({});
    expect(followedState(sensor({ state_class: 'measurement', entities: ['light.a'] })).attributes).toEqual({ state_class: 'measurement' });
  });
  test('odd values give nothing', () => {
    for (const a of [{}, { pixelSize: 5 }, { pixelSize: 0, entities: [] }, { pixelSize: 5, entities: [] }, { pixelSize: '5', entities: map().entities },
      { pixelSize: 5, entities: [null, 3, { type: 'robot_position' }, { type: 'path', points: 'x' }, { type: 'no_go_area', points: [1, 2] }, { type: 'virtual_wall', points: [1, 2] }], layers: [null, { type: 'segment', compressedPixels: [1, 2] }, { type: 'segment', compressedPixels: [1, 1, 1e9] }] }])
      expect(valetudoMap(a as any)).toBeNull();
  });
  test('it is a sensor in the house file, not the camera', () => {
    expect(trackProblem({ source: 'valetudo', entity: 'sensor.v', map: { scale: 0.01, mirror: true } }, 'vacuum')).toBeUndefined();
    expect(trackProblem({ source: 'valetudo', entity: 'camera.v' }, 'vacuum')).toMatch(/sensor/);
  });
});

describe('the outline of a room', () => {
  test('a hole in it and a loose pixel beside it do not change it', () => {
    const rows = box(0, 0, 20, 20).slice(0);
    rows.splice(10 * 3, 3, 0, 10, 8, 12, 10, 8);               // row 10 has a gap
    corners(pixelOutline([...rows, 20, 20, 1], 5)!, [[0, 0], [100, 0], [100, 100], [0, 100]]);
  });
  test('a ragged edge is made straight', () => {
    const o = pixelOutline(Array.from({ length: 40 }, (_, y) => [y % 2, y, 40]).flat(), 5)!;
    expect(o.length).toBeLessThan(9);
  });
  test('nothing or nonsense: no outline', () => { for (const r of [[], [1, 2], 'x', [0, 0, 0], [0.5, 0, 3], [0, 0, 1, 1e8, 1e8, 1]]) expect(pixelOutline(r, 5)).toBeNull(); });
});

describe('the map in Valetudo\'s picture', () => {
  const part = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4);
    n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(body));
    return Buffer.concat([n, body, c]);
  };
  const png = (...more: Buffer[]) => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])), part('IDAT', deflateSync(Buffer.from([0, 0]))), ...more, part('IEND', Buffer.alloc(0))]));
  const packed = (v: unknown) => deflateSync(JSON.stringify(v)), named = (name: string, data: Uint8Array) => part('zTXt', Buffer.concat([Buffer.from(name + '\0\0'), data]));
  test('the same map comes out, from the picture and from the MQTT topic', async () => {
    const m = JSON.parse(JSON.stringify(map()));
    expect(await valetudoFromBytes(png(named('Comment', deflateSync('x')), named('ValetudoMap', packed(m))))).toEqual({ map: m });
    expect(await valetudoFromBytes(new Uint8Array(packed(m)))).toEqual({ map: m });
  });
  test('without it, or broken, it says so', async () => {
    expect(await valetudoFromBytes(png())).toEqual({ problem: 'no map data in the picture' });
    const whole = png(named('ValetudoMap', packed(map())));
    for (const b of [png(named('ValetudoMap', Buffer.from('nonsense'))), png(named('ValetudoMap', packed(map()).subarray(0, 60))), png(named('ValetudoMap', packed([1]))), new Uint8Array(0), new Uint8Array([1, 2, 3])])
      expect(await valetudoFromBytes(b)).toEqual({ problem: 'the map data cannot be read' });
    expect(await valetudoFromBytes(whole.slice(0, 120))).toEqual({ problem: 'no map data in the picture' });
  });
});
