// #323: what a thing worked by hand could be, from what Home Assistant said changed. A made-up house and entities.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { listenTo, SETTLE_MS, TIMEOUT_MS, walkOp, WalkRound, walkTargets, type WalkTarget } from '../src/core/walk-match.ts';
import { applyCommands } from '../src/app/commands.ts';
import type { HaEntity } from '../src/ha/match.ts';

const HOUSE = `house: Walk
site: {ground: false}
floors:
  - id: up
    z: 2.7
    rooms:
      - {key: bed, name: Bedroom, rects: [[0, 0, 5, 5]]}
    lamps:
      - {id: bedlamp, kind: table, at: [1, 1]}
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2}, {type: window, offset: 5.5, width: 1, ha: none}]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5], openings: [{type: door, offset: 4.5, width: 0.9, door: {name: Front door}}]}
      - {from: [0, 5], to: [0, 0]}
    rooms:
      - {key: living, name: Living room, area: living, rects: [[0, 0, 5, 5]]}
      - {key: kitchen, name: Kitchen, area: kitchen, rects: [[5, 0, 8, 5]]}
    lamps:
      - {id: spots, kind: spots, points: [[6.5, 2.5]], name: Spots}
      - {id: ceiling, kind: ceiling, at: [2.5, 2.5], name: Ceiling lamp}
      - {id: done, entity: light.done, kind: ceiling, at: [1, 1]}
    devices:
      - {id: tv, kind: screen, type: tv, at: [2, 4.5], rot: 0}
      - {id: charger, kind: charger, type: ev_charger, at: [4, 4.5], rot: 0}
    motion:
      - {at: [1, 1], room: living}
`;
const e = (entity_id: string, name: string, area_id: string | null = null, device_class: string | null = null): HaEntity =>
  ({ entity_id, name, domain: entity_id.split('.')[0]!, device_class, area_id, area: area_id, device: null, state: 'off' });
const ALL = [e('light.a', 'Ceiling lamp', 'living'), e('light.b', 'Spots', 'kitchen'), e('light.done', 'Done', 'living'), e('switch.plug', 'Plug'), e('sensor.watt', 'Watt'),
  e('binary_sensor.door', 'Door', null, 'door'), e('binary_sensor.move', 'Move', 'living', 'motion'), e('binary_sensor.x', 'X'), e('media_player.tv', 'TV', 'living')];
const doc = () => { const l = loadHouse(HOUSE, { dir: '.', lenient: true }); expect(l.problems).toEqual([]); return l; };
const targets = () => {
  const l = doc(), raw = l.document.raw() as any;
  return walkTargets(modelFromHouse(l.house, raw, '').nodes, ['ground', 'up'], (src) => {
    const m = /^([^.]+)\.(\w+)\[(\d+)\](?:\.openings\[(\d+)\])?/.exec(src)!, x = raw.floors.find((f: any) => f.id === m[1])[m[2]!][+m[3]!];
    return m[4] === undefined ? x : x.openings[+m[4]];
  });
};
const find = (f: (t: WalkTarget) => boolean) => targets().find(f)!;
const start = () => new WalkRound(Object.fromEntries(ALL.map((x) => [x.entity_id, 'off'])), 0);

test('the things to work: unlinked, not marked, floor by floor and room by room', () => {
  expect(targets().map((t) => `${t.floor}/${t.roomName}: ${t.kind} ${t.name ?? ''} ${t.do}`.replace(/  /, ' '))).toEqual([
    'ground/Living room: window open', 'ground/Living room: motion motion', 'ground/Living room: lamp Ceiling lamp light', 'ground/Living room: device play', 'ground/Living room: door Front door open',
    'ground/Kitchen: lamp Spots light', 'up/Bedroom: lamp light'].map((x) => expect.stringContaining(x.split(':')[0]!) as any));
  const ids = targets().map((t) => t.id).join();
  expect(ids).not.toContain('done');
  expect(ids).not.toContain('charger');
  expect(targets().filter((t) => t.kind === 'window')).toHaveLength(1);
});

test('listens to what could be the thing, its own room first; never a meter or, for a door, a motion sensor', () => {
  expect(listenTo(find((t) => t.name === 'Spots'), ALL)).toEqual(['light.b', 'light.a', 'light.done', 'switch.plug']);
  expect(listenTo(find((t) => t.kind === 'door'), ALL)).toEqual(['binary_sensor.door', 'binary_sensor.x']);
  expect(listenTo(find((t) => t.kind === 'motion'), ALL)[0]).toBe('binary_sensor.move');
});

test('one change is one suggestion, after a moment', () => {
  const r = start(), t = find((x) => x.name === 'Ceiling lamp');
  expect(r.phase(1000)).toBe('listening');
  r.hear('light.a', 'on', 1000);
  expect(r.phase(1001)).toBe('settling');
  expect(r.phase(1000 + SETTLE_MS)).toBe('heard');
  expect(r.offers(t, ALL, new Set())).toMatchObject([{ entity: { entity_id: 'light.a' }, from: 'off', to: 'on', sameArea: true, used: false }]);
  r.hear('light.b', 'on', 1000 + SETTLE_MS + 1);       // later than that is something else
  expect(r.offers(t, ALL, new Set())).toHaveLength(1);
});

test('several at once are all offered, its own room and name first; working it again keeps what changed both times', () => {
  const r = start(), t = find((x) => x.name === 'Ceiling lamp');
  for (const [i, id] of ['switch.plug', 'light.b', 'light.a', 'light.done'].entries()) r.hear(id, 'on', 100 + i);
  expect(r.phase(100 + SETTLE_MS)).toBe('heard');
  const offers = r.offers(t, ALL, new Set(['light.done']), new Map([['light.b', 2]]));
  expect(offers.map((o) => o.entity.entity_id)).toEqual(['light.a', 'switch.plug', 'light.b', 'light.done']);
  expect(offers.at(-1)!.used).toBe(true);
  r.again(10_000);
  expect(r.phase(10_000)).toBe('listening');
  r.hear('light.b', 'off', 11_000);
  r.hear('binary_sensor.move', 'on', 11_000);
  r.hear('switch.plug', 'unavailable', 11_000);
  expect(r.offers(t, ALL, new Set()).map((o) => o.entity.entity_id)).toEqual(['light.b']);
});

test('no: what was heard is not offered for this thing again', () => {
  const r = start(), t = find((x) => x.name === 'Ceiling lamp');
  r.hear('light.b', 'on', 100);
  expect(r.phase(5000)).toBe('heard');
  r.reject(5000);
  r.hear('light.b', 'off', 5100);
  expect(r.phase(5200)).toBe('listening');
  r.hear('light.a', 'on', 6000);
  expect(r.offers(t, ALL, new Set()).map((o) => o.entity.entity_id)).toEqual(['light.a']);
});

test('nothing in time is a timeout, and a late change does not undo it', () => {
  const r = start();
  expect(r.phase(TIMEOUT_MS - 1)).toBe('listening');
  expect(r.phase(TIMEOUT_MS)).toBe('timeout');
  r.hear('light.a', 'on', TIMEOUT_MS + 5);
  expect(r.phase(TIMEOUT_MS + 6)).toBe('timeout');
  r.again(TIMEOUT_MS + 10);
  expect(r.phase(TIMEOUT_MS + 11)).toBe('listening');
});

test('the same state again, a device that goes or comes back, and what changed during a break are not heard', () => {
  const r = start();
  r.hear('light.a', 'off', 10);
  r.hear('light.a', 'unavailable', 20);
  r.hear('light.a', 'on', 30);
  r.hear('light.new', 'on', 40);
  r.rebase({ 'light.a': 'on', 'light.b': 'on' }, 50);
  r.hear('light.b', 'on', 60);
  expect(r.phase(70)).toBe('listening');
  r.hear('light.b', 'off', 80);
  expect([...r.heard().keys()]).toEqual(['light.b']);
});

test('each kind of thing is linked by one ordinary edit, and nothing else in the file changes', () => {
  const d = doc().document;
  for (const [kind, entity] of [['window', 'binary_sensor.w'], ['door', 'binary_sensor.d'], ['motion', 'binary_sensor.m'], ['device', 'media_player.tv']] as const)
    applyCommands(d as any, [walkOp(find((t) => t.kind === kind), entity)] as any);
  applyCommands(d as any, [walkOp(find((t) => t.name === 'Spots'), 'light.b')] as any);
  const text = d.toString();
  for (const s of ['{type: window, offset: 1, width: 1.2, entity: binary_sensor.w', 'door: {name: Front door, entity: binary_sensor.d}', 'room: living, entity: binary_sensor.m', 'entity: media_player.tv', 'entity: light.b']) expect(text).toContain(s);
  expect(text.split('\n')).toHaveLength(HOUSE.split('\n').length);
});
