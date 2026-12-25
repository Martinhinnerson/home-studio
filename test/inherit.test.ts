// Inherited and set-here properties (#346): every fallback core/inherit.ts names is held to the normalized
// house (and the builder's own functions), so the panel cannot drift from what is built.
import { describe, expect, test } from 'bun:test';
import YAML from 'yaml';
import { inherited, objectClass, summarize, type Inherited } from '../src/core/inherit.ts';
import { DEFAULTS, ROOF_DEFAULTS, defaultOpeningWidth, normalize } from '../src/core/normalize.ts';
import { lampScene } from '../src/core/lighting.ts';
import { resolveOpening } from '../src/geom/openings.ts';

const house = (defaults: string, floor = '') => YAML.parse(`
house: T
site: {ground: false}
defaults: {${defaults}}
floors:
  - id: main
    z: 0${floor}
    walls:
      - {from: [0, 0], to: [12, 0], outer: true, openings: [{type: window, offset: 1}, {type: door, offset: 4}, {type: open, offset: 7}, {type: open, shape: arch, offset: 9}]}
      - {from: [12, 0], to: [12, 6]}
      - [12, 6, 0, 6]
    rooms: [{key: a, rects: [[0, 0, 12, 6]]}]
    lamps: [{kind: pendant, at: [2, 2], watts: 8}, {kind: spots, points: [[1, 1], [2, 1]]}, {kind: ceiling, at: [1, 1]}]
    furniture: [{type: sofa, at: [3, 3]}, {type: box, at: [3, 4]}, {type: chair, model: 'house:stool', at: [1, 1]}]
models:
  stool: {size: [0.4, 0.45, 0.5], materials: {a: {role: frame, color: '#000000'}}, parts: [{box: [0, 0, 0, 0.4, 0.45, 0.5], material: a}]}
`);
const F = ['floors', 0], W = (i: number) => [...F, 'walls', i], O = (j: number) => [...W(0), 'openings', j];
const get = (raw: any, path: (string | number)[], key: string) => inherited(raw, path, key)!;

const CASES: [string, string][] = [
  ['', ''],
  ['wall: 0.15, outer_wall: 0.4, sill: 0.7, head: 2.2, door_height: 2.1, door_width: 1.0, window_width: 1.4, height: 2.7, cut: 1.1', ''],
  ['wall: 0.15, sill: 0.7, height: 2.7, window_width: 1.4', '\n    wall: 0.2\n    outer_wall: 0.5\n    sill: 0.6\n    head: 2.3\n    door_height: 2.0\n    height: 2.9\n    cut: 1.0\n    door_width: 0.7\n    window_width: 0.8'],
];

describe('the fallbacks are the builder\'s', () => {
  for (const [defaults, floor] of CASES) test(`defaults {${defaults.slice(0, 30)}} floor ${floor ? 'set' : 'bare'}`, () => {
    const raw = house(defaults, floor), h = normalize(raw), f = h.floors[0];
    // a floor's sizes: what it writes, else what the house gives
    for (const k of ['height', 'sill', 'head', 'door_height', 'cut'] as const) expect(get(raw, F, k).value).toBe(f[k]);
    for (const k of ['wall', 'outer_wall'] as const) expect(get(raw, F, k).value).toBe(raw.floors[0][k] ?? (h.defaults as any)[k]);
    // walls
    expect(get(raw, W(0), 'thickness').value).toBe(f.walls[0]!.line![2]);
    expect(get(raw, W(1), 'thickness').value).toBe(f.walls[1]!.line![2]);
    expect(get(raw, W(2), 'thickness').value).toBe(f.walls[2]!.line![2]);
    expect(get(raw, W(1), 'material').value).toBe(f.walls[1]!.material!);
    expect(get(raw, W(0), 'facade').value).toBe(f.facade as string);
    expect(inherited(raw, W(1), 'facade')).toBeNull();                    // an inner wall has none
    // openings, as the builder resolves them
    const ops = f.walls[0]!.ops, r = ops.map((op) => resolveOpening(op, f));
    for (const [j, i] of [[0, 0], [1, 1], [2, 2]]) expect(get(raw, O(j!), 'width').value).toBeCloseTo(ops[i!]!.b - ops[i!]!.a, 6);
    expect(get(raw, O(0), 'sill').value).toBe(r[0]!.sill);
    expect(get(raw, O(0), 'head').value).toBe(r[0]!.head);
    expect(get(raw, O(1), 'head').value).toBe(r[1]!.head);               // a door's hole: its own head, else the floor's
    expect(get(raw, O(1), 'door.height').value).toBe(f.doors[0]!.height);
    expect(inherited(raw, O(2), 'sill')).toBeNull();                     // an open passage runs to the ceiling
    expect(get(raw, O(3), 'sill').value).toBe(ops[3]!.sill!);
    expect(get(raw, O(3), 'head').value).toBe(ops[3]!.head!);
    expect(get(raw, [...F, 'lamps', 0], 'z').value).toBeCloseTo(f.height - 0.85, 6);
  });
});

test('where each comes from, and set here even when equal', () => {
  const raw = house('wall: 0.15', '\n    head: 2.3');
  expect(get(raw, W(1), 'thickness')).toMatchObject({ set: false, value: 0.15, from: 'house', fromRef: { key: 'wall' } });
  expect(get(raw, W(0), 'thickness')).toMatchObject({ set: false, value: 0.3, from: 'built-in' });
  expect(get(raw, O(0), 'head')).toMatchObject({ set: false, value: 2.3, from: 'floor', fromRef: { floor: 0, key: 'head' } });
  raw.floors[0].walls[1].thickness = 0.15;
  expect(get(raw, W(1), 'thickness')).toMatchObject({ set: true, value: 0.15, from: 'here', back: { value: 0.15, from: 'house' } });
  // an opening without a width takes its floor's (#534), then the house's
  expect(get(raw, O(1), 'width')).toMatchObject({ value: DEFAULTS.door_width, from: 'built-in' });
  raw.floors[0].door_width = 0.7;
  expect(get(raw, O(1), 'width')).toMatchObject({ set: false, value: 0.7, from: 'floor', fromRef: { floor: 0, key: 'door_width' } });
  expect(get(raw, O(0), 'width')).toMatchObject({ value: DEFAULTS.window_width, from: 'built-in' });
  expect(get(raw, ['defaults'], 'wall')).toMatchObject({ set: true, value: 0.15, back: { value: 0.12, from: 'built-in' } });
  expect(get(raw, ['defaults'], 'head')).toMatchObject({ set: false, value: 2.1, from: 'built-in' });
});

test('the façade: the floor, the house, brick', () => {
  const raw = house('');
  expect(get(raw, W(0), 'facade')).toMatchObject({ value: 'brick', from: 'built-in' });
  raw.facade = 'render';
  expect(get(raw, W(0), 'facade')).toMatchObject({ value: 'render', from: 'house' });
  raw.floors[0].facade = 'boards';
  expect(get(raw, W(0), 'facade')).toMatchObject({ value: 'boards', from: 'floor' });
  raw.floors[0].facade = false;
  expect(inherited(raw, W(0), 'facade')).toBeNull();
});

test('furniture, lamps and roofs', () => {
  const raw = house('');
  const item = (i: number) => [...F, 'furniture', i];
  expect(get(raw, item(0), 'size')).toMatchObject({ value: [2.2, 0.9, 0.8], from: 'catalogue' });
  expect(get(raw, item(0), 'material')).toMatchObject({ value: 'fabric', from: 'catalogue' });
  expect(inherited(raw, item(1), 'size')).toBeNull();                    // a built-in shape: no one size to name
  expect(get(raw, item(2), 'size')).toMatchObject({ value: [0.4, 0.45, 0.5], from: 'model' });
  expect(inherited(house('furniture: simple'), item(0), 'size')).toBeNull();
  const lamp = (i: number) => [...F, 'lamps', i];
  const floor = normalize(raw).floors[0]!;
  expect(get(raw, lamp(0), 'lumens').value).toBe(lampScene(floor.lamps[0]!, floor)!.lumens);
  expect(get(raw, lamp(0), 'lumens').from).toBe('watts');
  expect(inherited(raw, lamp(1), 'lumens')).toBeNull();                  // no watts: nothing to fall back to
  expect(inherited(raw, lamp(2), 'z')).toBeNull();                       // a ceiling lamp hangs where the ceiling is
  expect(get(raw, lamp(1), 'beam').value).toBe(60);
  expect(get(raw, lamp(0), 'kelvin').value).toBe('warm');
  raw.site.roofs = [{ type: 'gable' }, { type: 'flat', overhang: { gables: 0.2 } }];
  const roofs = normalize(raw).site.roofs!;
  expect(get(raw, ['site', 'roofs', 0], 'pitch').value).toBe(roofs[0]!.pitch);
  expect(get(raw, ['site', 'roofs', 0], 'overhang').value).toBe(roofs[0]!.overhang);
  expect(get(raw, ['site', 'roofs', 1], 'overhang')).toMatchObject({ set: false, value: ROOF_DEFAULTS.overhang });
  expect(inherited(raw, ['site', 'roofs', 1], 'pitch')).toBeNull();
});

test('paths and several objects', () => {
  expect(objectClass(['floors', 0, 'walls', 1, 'openings', 0])).toBe('opening');
  expect(objectClass(['site', 'outdoor', 0])).toBe('item');
  expect(objectClass(['floors', 0, 'devices', 0])).toBeNull();
  const raw = house('', '\n    wall: 0.2');
  raw.floors[0].walls[1].thickness = 0.2;
  const two = () => [get(raw, W(1), 'thickness'), get(raw, W(2), 'thickness')] as Inherited[];
  expect(summarize(two())).toMatchObject({ set: 'some', mixed: false, value: 0.2 });
  raw.floors[0].walls[1].thickness = 0.25;
  expect(summarize(two())).toMatchObject({ set: 'some', mixed: true, back: { value: 0.2, from: 'floor' }, from: { value: 0.2, from: 'floor' } });
  delete raw.floors[0].walls[1].thickness;
  expect(summarize(two())).toMatchObject({ set: 'none', mixed: false, back: null });
  expect(summarize([get(raw, W(0), 'thickness'), get(raw, W(1), 'thickness')])).toMatchObject({ mixed: true, from: null });
});

describe('a door\'s own head and a floor\'s own widths (#533, #534)', () => {
  const small = (floor: string, doorExtra = '') => YAML.parse(`
house: T
site: {ground: false}
defaults: {door_width: 0.9, window_width: 1.2}
floors:
  - id: main
    z: 0${floor}
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: door, offset: 1${doorExtra}}, {type: window, offset: 4}, {type: door, offset: 6, width: 0.8}]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
    rooms: [{key: a, rects: [[0, 0, 8, 5]]}]
`);
  test('a written head on a door is the top of its hole, then the floor\'s', () => {
    const raw = small('\n    head: 2.3', ', head: 2.4');
    const f = normalize(raw).floors[0], ops = f.walls[0]!.ops;
    expect(ops[0]!.head).toBe(2.4);
    expect(ops[2]!.head).toBeUndefined();
    expect(resolveOpening(ops[0]!, f)).toMatchObject({ head: 2.4, height: 2.4, leaf: 2.15 });   // the leaf moves with the head: 2.05 + (2.4 - 2.3)
    expect(resolveOpening(ops[2]!, f)).toMatchObject({ head: 2.3, leaf: 2.05 });
    expect(f.doors[0]!.height).toBeCloseTo(2.15, 6);
    expect(f.doors[1]!.height).toBe(2.05);
    expect(get(raw, O(0), 'head')).toMatchObject({ set: true, value: 2.4, back: { value: 2.3, from: 'floor' } });
    expect(get(raw, O(2), 'head')).toMatchObject({ set: false, value: 2.3, from: 'floor' });
  });
  test('a door\'s head and an explicit leaf height: the leaf stays as written', () => {
    const f = normalize(small('', ', head: 2.4, door: {height: 2.0}')).floors[0];
    expect(f.doors[0]!.height).toBe(2.0);
  });
  test('an opening without a width takes its floor\'s, then the house\'s', () => {
    const f = normalize(small('\n    door_width: 1.0\n    window_width: 1.5')).floors[0], ops = f.walls[0]!.ops;
    expect(ops[0]!.b - ops[0]!.a).toBeCloseTo(1.0, 6);
    expect(ops[1]!.b - ops[1]!.a).toBeCloseTo(1.5, 6);
    expect(ops[2]!.b - ops[2]!.a).toBeCloseTo(0.8, 6);                  // its own wins
    const g = normalize(small('')).floors[0].walls[0]!.ops;
    expect(g[0]!.b - g[0]!.a).toBeCloseTo(0.9, 6);
    expect(g[1]!.b - g[1]!.a).toBeCloseTo(1.2, 6);
    expect(defaultOpeningWidth(small('\n    door_width: 1.0'), small('\n    door_width: 1.0').floors[0], 'door')).toBe(1.0);
  });
});
