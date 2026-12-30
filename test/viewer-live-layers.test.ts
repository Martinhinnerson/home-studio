// The live layers of #970, read straight from states: what each says with a good reading, one that is unavailable, one
// without a unit and one seven hours old; and that the viewer's own rules (nothing spread between rooms) hold.
import { describe, expect, test } from 'bun:test';
import { judge } from '../src/core/air-limits.ts';
import { airQuality } from '../src/viewer/air-quality.ts';
import { freshness, STALE_AFTER_MS, type States } from '../src/viewer/layers.ts';
import { doorReading, lockSays, security } from '../src/viewer/security.ts';
import { occupancy } from '../src/viewer/occupancy.ts';
import { water } from '../src/viewer/water.ts';
import { cuts, frameLine } from '../src/viewer/live-layers.ts';
import { liveHouse, TONES, type LiveInput, type LivePicture } from '../src/viewer/live-picture.ts';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60e3).toISOString();
const st = (state: string, attributes: Record<string, unknown> = {}, min = 5) => ({ state, attributes, last_changed: ago(min), last_updated: ago(min) });
const words = {
  t: (s: string, v: Record<string, unknown> = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])),
  num: (v: number, d = 0) => String(+v.toFixed(d)),
  ago: (iso: string | null) => { if (!iso) return ''; const m = Math.round((NOW - Date.parse(iso)) / 60e3); return m >= 60 ? `${Math.floor(m / 60)} h ago` : `${m} min ago`; },
};
const input = (twin: Record<string, unknown>, states: States, o: Partial<LiveInput> = {}): LiveInput =>
  ({ house: liveHouse(twin, Object.keys(states)), states, registry: {}, fresh: { now: NOW, staleAfterMs: STALE_AFTER_MS }, words, ...o });
const tag = (p: LivePicture, key: string) => { const x = p.tags.find((y) => y.key === key); return x && [x.tone, x.title, x.text, x.small]; };
const room = (key: string, more: Record<string, unknown> = {}) => ({ key, floor: 'ground', label: key[0]!.toUpperCase() + key.slice(1), center: [0, 0, 0], area: null, temperature: null, humidity: null, ...more });

test('white on every tone is readable, and every tone has a sign of its own', () => {
  const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  for (const { color } of Object.values(TONES)) expect(1.05 / (lum(color) + 0.05)).toBeGreaterThan(4.5);
  expect(new Set(Object.values(TONES).map((x) => x.sign)).size).toBe(Object.keys(TONES).length);
});

describe('air quality', () => {
  const ppm = { unit_of_measurement: 'ppm', device_class: 'carbon_dioxide' };
  test('the limits, at and just over them, with units converted', () => {
    expect([800, 1000, 1001, 2000, 2001].map((v) => judge('co2', v, 'ppm'))).toEqual(['good', 'good', 'raised', 'raised', 'poor']);
    expect([9, 9.1, 35.4, 35.5].map((v) => judge('pm25', v, 'µg/m³'))).toEqual(['good', 'raised', 'raised', 'poor']);
    expect(judge('pm25', 20, '\u03bcg/m³')).toBe('raised');           // the other sign for micro
    expect(judge('pm25', 0.02, 'mg/m³')).toBe('raised');
    expect([judge('voc', 900, 'µg/m³'), judge('voc', 1.2, 'mg/m³'), judge('voc', 3200, 'ug/m3')]).toEqual(['good', 'raised', 'poor']);
    expect([29, 30, 60, 61, 95].map((v) => judge('humidity', v, '%'))).toEqual(['raised', 'good', 'good', 'raised', 'raised']);
    expect(judge('voc', 220, 'ppb')).toBeNull();
    expect(judge('co2', 900, '')).toBeNull();
    expect(judge('co2', 900, 'constructor')).toBeNull();
  });
  test('a room by its worst sensor; unavailable, no unit and seven hours old are said and not coloured; no sensor, nothing', () => {
    const twin = { rooms: [room('living', { co2: 'sensor.a', humidity: 'sensor.b' }), room('bed', { co2: 'sensor.c' }), room('study', { co2: 'sensor.d' }), room('attic', { co2: 'sensor.e' }), room('hall'), room('bath', { humidity: 'sensor.gone' })] };
    const p = airQuality.read(input(twin, { 'sensor.a': st('1240', ppm), 'sensor.b': st('44', { unit_of_measurement: '%' }), 'sensor.c': st('unavailable', ppm, 50), 'sensor.d': st('2400', {}), 'sensor.e': st('2400', ppm, 7 * 60) }));
    expect(tag(p, 'ground/living')).toEqual(['raised', 'Living', 'CO₂ 1240 ppm · Elevated', '5 min ago · Humidity 44 %']);
    expect(tag(p, 'ground/bed')).toEqual(['none', 'Bed', 'CO₂ · unavailable', '50 min ago']);
    expect(tag(p, 'ground/study')).toEqual(['none', 'Study', 'CO₂ 2400 · no unit', '5 min ago']);
    expect(tag(p, 'ground/attic')).toEqual(['none', 'Attic', 'CO₂ 2400 ppm · old reading', '7 h ago']);
    expect(tag(p, 'ground/hall')).toBeUndefined();
    expect(tag(p, 'ground/bath')).toEqual(['none', 'Bath', 'Humidity · unknown', '']);
    expect(p.tints).toEqual([{ room: 'living', floor: 'ground', tone: 'raised' }]);
  });
  test('a lost connection makes every reading old; an old one beside a fresh one keeps its own time', () => {
    const twin = { rooms: [room('living', { co2: 'sensor.a', humidity: 'sensor.b' })] }, states = { 'sensor.a': st('900', ppm), 'sensor.b': st('70', { unit_of_measurement: '%' }, 8 * 60) };
    expect(airQuality.read(input(twin, states, { fresh: { connectionStale: true } })).tints).toEqual([]);
    expect(tag(airQuality.read(input(twin, states)), 'ground/living')).toEqual(['good', 'Living', 'CO₂ 900 ppm · Good', '5 min ago · Humidity 70 % old reading (8 h ago)']);
  });
  test('sensors of the room\'s area in Home Assistant, by class; hidden and diagnostic ones not', () => {
    const states = { 'sensor.x_co2': st('700', ppm), 'sensor.y_co2': st('5000', ppm), 'sensor.pm': st('12', { unit_of_measurement: 'µg/m³', device_class: 'pm25' }) };
    const registry = { entities: { 'sensor.y_co2': { area_id: 'l', hidden_by: 'user' }, 'sensor.x_co2': { device_id: 'd' }, 'sensor.pm': { area_id: 'other' } }, devices: { d: { area_id: 'l' } } };
    const i = input({ rooms: [room('living', { area: 'l' })] }, states, { registry });
    expect(airQuality.has(i)).toBe(true);
    expect(tag(airQuality.read(i), 'ground/living')).toEqual(['good', 'Living', 'CO₂ 700 ppm · Good', '5 min ago']);
  });
  test('no room with a sensor: the house has no such layer', () => {
    expect(airQuality.has(input({ rooms: [room('hall')] }, {}))).toBe(false);
    expect(airQuality.has(input({}, {}))).toBe(false);
  });
});

describe('security', () => {
  const twin = { elements: [{ entity: 'binary_sensor.front', name: 'Front door' }],
    devices: [{ entity: 'binary_sensor.front', kind: 'door', object: 'Door front' }, { entity: 'binary_sensor.front', kind: 'door', object: 'Door front.001' }, { entity: 'binary_sensor.win', kind: 'window', object: 'Window 1' }, { entity: 'cover.garage', kind: 'lift', object: 'Garage' }],
    locks: [{ entity: 'lock.front', name: 'Front door', contact: 'binary_sensor.front', element: 'door:front' }, { entity: 'lock.shed', name: 'Shed', element: 'door:shed' }] };
  const doorOf = (door: string, lock: string) => tag(security.read(input(twin, { 'binary_sensor.front': st(door, {}, 90), 'lock.front': st(lock, {}, 12) })), 'binary_sensor.front');
  test('a door with a contact and a lock: the four combinations, with the time of the later change', () => {
    expect(doorOf('off', 'locked')).toEqual(['good', 'Front door', 'closed · locked', '12 min ago']);
    expect(doorOf('off', 'unlocked')).toEqual(['raised', 'Front door', 'closed · unlocked', '12 min ago']);
    expect(doorOf('on', 'unlocked')).toEqual(['raised', 'Front door', 'open · unlocked', '12 min ago']);
    expect(doorOf('on', 'locked')).toEqual(['poor', 'Front door', 'open, but the lock says locked', '12 min ago']);
  });
  test('jammed, turning, unavailable, unknown: never shown as good', () => {
    expect(doorOf('off', 'jammed')![0]).toBe('poor');
    expect(doorOf('off', 'locking')![0]).toBe('raised');
    expect(doorOf('off', 'unavailable')).toEqual(['none', 'Front door', 'closed · lock unavailable', '12 min ago']);
    expect(doorOf('unknown', 'locked')).toEqual(['none', 'Front door', 'unknown · locked', '12 min ago']);
    expect(doorOf('off', 'something new')![0]).toBe('none');
    expect(doorOf('on', 'unavailable')![0]).toBe('raised');
    expect(doorReading(undefined, { known: 'stale', says: 'locked' })).toMatchObject({ tone: 'none', words: ['lock old reading'] });
    expect(['open', 'opening', 'unlocking'].map((s) => lockSays({ state: s }))).toEqual(['unlocked', 'moving', 'moving']);
  });
  test('a contact seven hours old still holds; one from a lost connection does not', () => {
    const states = { 'binary_sensor.front': st('off', {}, 7 * 60), 'lock.front': st('locked', {}, 7 * 60) };
    expect(tag(security.read(input(twin, states)), 'binary_sensor.front')).toEqual(['good', 'Front door', 'closed · locked', '7 h ago']);
    expect(tag(security.read(input(twin, states, { fresh: { connectionStale: true } })), 'binary_sensor.front')).toEqual(['none', 'Front door', 'old reading · lock old reading', '7 h ago']);
  });
  test('two leaves are one door; a shut window says little; a garage door by its cover; a lock without a contact; one that stands alone', () => {
    const p = security.read(input(twin, { 'binary_sensor.front': st('off'), 'lock.front': st('locked'), 'binary_sensor.win': st('off'), 'cover.garage': st('open'), 'lock.shed': st('locked'), 'lock.box': st('unlocked', { friendly_name: 'Box' }) }));
    expect(p.tags.map((x) => x.key)).toEqual(['binary_sensor.front', 'binary_sensor.win', 'cover.garage', 'lock.shed', 'lock.box']);
    expect(tag(p, 'binary_sensor.win')).toEqual(['good', 'closed', undefined, undefined]);
    expect(tag(p, 'cover.garage')!.slice(0, 3)).toEqual(['raised', 'Garage', 'open']);
    expect(tag(p, 'lock.shed')!.slice(0, 3)).toEqual(['good', 'Shed', 'locked']);
    expect(tag(p, 'lock.box')!.slice(0, 3)).toEqual(['raised', 'Box', 'unlocked']);
  });
  test('the alarm: the frame and its words; dashed on the way and when not known; its code never', () => {
    const at = (state: string, h: Record<string, unknown> = { alarm: 'alarm_control_panel.home' }) => { const p = security.read(input(h, { 'alarm_control_panel.home': st(state, { code: '4711', changed_by: 'Someone' }) })); return { ...p.frame, said: p.legend[0]!.text, all: JSON.stringify(p) }; };
    expect(at('armed_away')).toMatchObject({ tone: 'good', dashed: false, said: 'Alarm on, away' });
    expect(at('disarmed')).toMatchObject({ tone: 'none', dashed: false, said: 'Alarm off' });
    expect(at('arming')).toMatchObject({ tone: 'raised', dashed: true });
    expect(at('triggered')).toMatchObject({ tone: 'poor', dashed: false });
    expect(at('unavailable')).toMatchObject({ tone: 'none', dashed: true, said: 'Alarm: unavailable' });
    expect(at('constructor')).toMatchObject({ tone: 'none', dashed: true, said: 'Alarm: unknown' });
    expect(at('armed_home', {}).said).toBe('Alarm on, at home');            // the only one Home Assistant has
    expect(at('triggered').all).not.toMatch(/4711|Someone/);
  });
  test('two alarms and none named: neither is guessed; nothing to show, no layer', () => {
    expect(security.has(input({}, { 'alarm_control_panel.a': st('disarmed'), 'alarm_control_panel.b': st('disarmed') }))).toBe(false);
    expect(security.has(input({}, {}))).toBe(false);
  });
});

describe('water', () => {
  const twin = { leaks: [{ entity: 'binary_sensor.leak' }, { entity: 'binary_sensor.leak' }], devices: [{ entity: 'switch.sprinkler', kind: 'water' }], water: { valve: 'valve.main', flow: 'sensor.meter' } };
  const named = (friendly_name: string, more = {}) => ({ friendly_name, ...more });
  const flow = { device_class: 'volume_flow_rate', unit_of_measurement: 'L/min' };
  test('leaks, taps, valves and flow, each where it stands; what stands nowhere in the legend', () => {
    const states = { 'binary_sensor.leak': st('on', named('Under the sink'), 3), 'switch.sprinkler': st('on', named('Sprinkler')), 'valve.main': st('open', named('Main'), 600), 'sensor.meter': st('4.25', flow), 'valve.bath': st('closed', named('Bath')), 'valve.gas': st('open', { device_class: 'gas' }), 'sensor.bath': st('0', named('Bath flow', flow)) };
    const i = input(twin, states);
    i.house.placed = ['valve.bath', 'valve.gas', 'sensor.bath'];
    const p = water.read(i);
    expect(tag(p, 'binary_sensor.leak')).toEqual(['poor', 'Under the sink', 'Wet!', '3 min ago']);
    expect(tag(p, 'switch.sprinkler')).toEqual(['active', 'Sprinkler', 'water runs', '5 min ago']);
    expect(tag(p, 'valve.bath')!.slice(0, 3)).toEqual(['none', 'Bath', 'closed']);
    expect(tag(p, 'sensor.bath')!.slice(0, 3)).toEqual(['none', 'Bath flow', '0 L/min']);
    expect(p.tags.length).toBe(4);
    expect(p.legend.slice(0, 2)).toEqual([{ tone: 'active', sign: undefined, text: 'Main valve: open', small: '10 h ago' }, { tone: 'active', sign: undefined, text: 'Water flow: 4.3 L/min', small: '5 min ago' }]);
  });
  test('unavailable, no unit, and seven hours old: a flow grows old, a dry sensor does not', () => {
    const say = (leak: any, meter: any) => { const i = input(twin, { 'binary_sensor.leak': leak, 'sensor.meter': meter }); i.house.placed = []; const p = water.read(i); return [p.tags[0]!.tone, p.tags[0]!.text ?? p.tags[0]!.title, p.legend[1]!.tone, p.legend[1]!.text]; };
    expect(say(st('unavailable'), st('unavailable'))).toEqual(['none', 'unavailable', 'none', 'Water flow: unavailable']);
    expect(say(st('off', {}, 7 * 60), st('4', flow, 7 * 60))).toEqual(['good', 'dry', 'none', 'Water flow: 4 L/min · old reading']);
    expect(say(st('on', {}, 7 * 60), st('4', {}))).toEqual(['poor', 'Wet!', 'none', 'Water flow: 4 · no unit']);
  });
  test('no water thing, no layer', () => {
    expect(water.has(input({ devices: [{ entity: 'light.a', kind: 'light' }] }, {}))).toBe(false);
    expect(water.has(input({ water: { flow: 'sensor.meter' } }, {}))).toBe(true);
  });
});

describe('occupancy', () => {
  const twin = { rooms: [room('living'), room('hall'), room('attic')], motion: [{ entity: 'binary_sensor.a', room: 'living', floor: 'ground' }, { entity: 'binary_sensor.b', room: 'living', floor: 'ground' }, { entity: 'binary_sensor.c', room: 'hall', floor: 'ground' }] };
  const at = (a: any, b: any, c: any = st('off')) => occupancy.read(input(twin, { 'binary_sensor.a': a, 'binary_sensor.b': b, 'binary_sensor.c': c }));
  test('a room with somebody, since the first of its sensors saw them; the others are left as they are', () => {
    const p = at(st('on', {}, 12), st('on', {}, 40));
    expect(p.tags.map((x) => [x.key, x.tone, x.text, x.small])).toEqual([['ground/living', 'active', 'Somebody is here', 'for 40 min']]);
    expect(p.tints).toEqual([{ room: 'living', floor: 'ground', tone: 'active' }]);
  });
  test('unavailable is said when no sensor of the room is well; on for seven hours is old and does not colour', () => {
    expect(at(st('unavailable'), st('off')).tags).toEqual([]);
    expect(at(st('unavailable'), st('unavailable')).tags.map((x) => [x.tone, x.text])).toEqual([['none', 'unavailable']]);
    const old = at(st('on', {}, 7 * 60), st('off'));
    expect([old.tints, old.tags[0]!.text, old.tags[0]!.small]).toEqual([[], 'old reading', '7 h ago']);
    expect(at(st('off', {}, 9 * 60), st('off', {}, 9 * 60)).tags).toEqual([]);            // nobody for nine hours is no fault
  });
  test('a sensor in no room of the house does not make the layer', () => {
    expect(occupancy.has(input({ ...twin, motion: [{ entity: 'binary_sensor.x', room: 'gone', floor: 'ground' }] }, {}))).toBe(false);
    expect(occupancy.has(input(twin, {}))).toBe(true);
  });
});

test('the frame follows a wall a little outside it, also at an angle, whole or in dashes', () => {
  expect(frameLine({ rect: [0, 0, 6, 0.2] }, 1)).toEqual({ at: [3, 0.1], turn: 0, length: 6.16, depth: 0.36, z: 1 } as never);
  const l = frameLine({ rect: [0, 0, 3, 3], line: [[0, 0], [3, 3], 0.2] as never }, 0);
  expect([l.turn, l.length, l.depth].map((x) => +x.toFixed(3))).toEqual([0.785, 4.403, 0.36]);
  expect(cuts(5, false)).toEqual([[0, 5]]);
  const c = cuts(5, true);
  expect(c.length).toBe(5);
  expect([c[0]![0], +c.at(-1)![1].toFixed(6)]).toEqual([0, 5]);
  expect(freshness(undefined)).toBe('unknown');
});
