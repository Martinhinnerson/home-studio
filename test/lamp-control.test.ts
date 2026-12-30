// A lamp's colour, warmth and effect, and a room's scenes, sent to Home Assistant (#965). The fake Home Assistant only.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { createHaActions } from '../src/app/ha-actions.ts';
import { hueSat, rgbOf } from '../src/app/render-live-lamp.ts';
import { controllableEntities, createControl } from '../src/ha/control.ts';
import { checkedData, LIGHT_DATA, lightOffers } from '../src/ha/light-control.ts';
import { houseScenes } from '../src/ha/scenes.ts';
import { actionAllowed } from '../src/viewer/contract.ts';
import { actionDetail, dryRunNote } from '../src/viewer/dry-run.ts';
import { mayFlash } from '../src/viewer/lamp-light.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const BASE = 'http://localhost:5173', COLOUR = 'light.living_room_ceiling', PLAIN = 'light.kitchen_spots';
const CAN = { supported_color_modes: ['color_temp', 'rgb'], min_color_temp_kelvin: 2202, max_color_temp_kelvin: 6535, effect_list: ['colorloop', 'strobe', '{{ states("lock.front") }}'] };
const HOUSE = { floors: [{ id: 'ground', rooms: [{ key: 'kitchen', name: 'Kitchen', area: 'kitchen' }, { key: 'hall', name: 'Hall' }], lamps: [{ entity: COLOUR }, { entity: PLAIN }], devices: [{ entity: 'scene.hall', kind: 'running' }] }] };
const SCENES = {
  registry: [{ entity_id: 'scene.kitchen', area_id: 'kitchen' }, { entity_id: 'scene.by_device', device_id: 'd3', area_id: null }, { entity_id: 'scene.hall', area_id: 'hall' }, { entity_id: 'scene.nowhere', area_id: null },
    { entity_id: 'scene.hidden', area_id: 'kitchen', hidden_by: 'user' }, { entity_id: 'scene.off', area_id: 'kitchen', disabled_by: 'user' }],
  states: ['kitchen', 'by_device', 'hall', 'nowhere', 'hidden'].map((n) => ({ entity_id: `scene.${n}`, state: 'unknown', attributes: { friendly_name: `Scene ${n}` } })),
};

let ha: FakeHa, api: ReturnType<typeof createHaApi>, stop: AbortController, grant: string;
const call = (path: string, body?: unknown) => api.handle(new Request(BASE + path, body === undefined ? { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin' }, signal: stop.signal }
  : { method: 'POST', body: JSON.stringify(body), headers: { host: 'localhost:5173', origin: BASE, 'content-type': 'application/json' } }));
const perform = async (action: unknown, id: string = crypto.randomUUID(), g: unknown = grant) => (await call('/api/ha/control/perform', { grant: g, action, id })).json();
const on = (data: Record<string, unknown>, entity_id: unknown = COLOUR) => ({ kind: 'light.turn_on', entity_id, ...data });

beforeEach(async () => {
  ha = startFakeHa(FAKE_TOKEN, { live: true, ...SCENES });
  ha.push(COLOUR, 'on', CAN);
  ha.push(PLAIN, 'on', { supported_color_modes: ['brightness'], brightness: 9 });
  stop = new AbortController();
  api = createHaApi({ dir: mkdtempSync(join(tmpdir(), 'hs-lamp-')), env: { HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN }, timeoutMs: 2000, houseRaw: (h) => (h === 'villa' ? HOUSE : null), control: { timeoutMs: 1000 } });
  const r = (await call(`/api/ha/live?house=villa&entities=${COLOUR},${PLAIN}`)).body!.getReader();
  void (async () => { try { while (!(await r.read()).done); } catch { /* ended */ } })();
  for (let i = 0; i < 400 && !api.hub.liveFor('villa'); i++) await Bun.sleep(5);
  grant = (await (await call('/api/ha/control/enable', { house: 'villa', confirm: ha.url })).json()).grant;
});
afterEach(async () => { stop.abort(); api.close(); await Bun.sleep(5); ha.stop(); });

test('a colour, a warmth and an effect are sent once each, with nothing else', async () => {
  const id = 'same';
  expect(await perform(on({ rgb_color: [255, 0, 64] }), id)).toMatchObject({ outcome: 'done' });
  expect(await perform(on({ rgb_color: [255, 0, 64] }), id)).toMatchObject({ outcome: 'done' });
  expect(await perform(on({ color_temp_kelvin: 2202, brightness: 40, transition: 0.5 }))).toMatchObject({ outcome: 'done' });
  expect(await perform(on({ effect: 'strobe' }))).toMatchObject({ outcome: 'done' });
  expect(ha.calls.map((c) => c.data)).toEqual([{ entity_id: COLOUR, rgb_color: [255, 0, 64] }, { entity_id: COLOUR, color_temp_kelvin: 2202, brightness: 40, transition: 0.5 }, { entity_id: COLOUR, effect: 'strobe' }]);
});

test('odd input is refused and nothing is sent', async () => {
  const bad: unknown[] = [
    ...[[255, 0], [255, 0, 64, 1], [256, 0, 0], [-1, 0, 0], [1.5, 0, 0], ['255', 0, 0], [null, 0, 0], [[255], 0, 0], '255,0,64', '#ff0040', { 0: 1, 1: 2, 2: 3, length: 3 }, '{{ [255, 0, 0] }}', null].map((rgb_color) => on({ rgb_color })),
    ...[2201, 6536, 3000.5, '3000', [3000], null, true, 1e9].map((color_temp_kelvin) => on({ color_temp_kelvin })),
    ...['Colorloop', 'rainbow', '', ' ', 7, ['strobe'], null, '{{ states("lock.front") }}', 'x'.repeat(200), 'a\nb'].map((effect) => on({ effect })),
    ...[-1, 11, '1', null].map((transition) => on({ transition, rgb_color: [1, 2, 3] })),
    on({ rgb_color: [1, 2, 3], color_temp_kelvin: 3000 }), on({ rgb_color: [1, 2, 3], effect: 'strobe' }), on({ color_temp_kelvin: 3000, effect: 'strobe' }),
    ...['hs_color', 'xy_color', 'color_name', 'profile', 'flash', 'white', 'area_id', 'device_id', 'label_id', 'floor_id', 'target', 'service_data', '__proto__', 'constructor'].map((k) => JSON.parse(`{"kind":"light.turn_on","entity_id":"${COLOUR}","${k}":"kitchen"}`)),
    ...['toggle', 'turn_off'].map((s) => ({ kind: `light.${s}`, entity_id: COLOUR, rgb_color: [1, 2, 3] })),
    on({ rgb_color: [1, 2, 3] }, [COLOUR]), on({ rgb_color: [1, 2, 3] }, 'all'), on({ rgb_color: [1, 2, 3] }, `${COLOUR},light.hall`), on({ rgb_color: [1, 2, 3] }, 'light.hall'),
    on({ rgb_color: [1, 2, 3] }, PLAIN), on({ color_temp_kelvin: 3000 }, PLAIN), on({ effect: 'colorloop' }, PLAIN),
  ];
  for (const a of bad) expect([a, (await perform(a)).outcome]).toEqual([a, 'denied']);
  expect((await perform(on({ rgb_color: [1, 2, 3] }), 'x', 'no-grant')).outcome).toBe('denied');
  expect(ha.received.some((m) => m.type === 'call_service')).toBe(false);
});

test('the lamp is asked as it is now', async () => {
  ha.push(COLOUR, 'on', { ...CAN, effect_list: ['candle'], supported_color_modes: ['color_temp'] });
  for (let i = 0; i < 200 && api.hub.lamp(COLOUR)?.attributes?.effect_list !== undefined && (api.hub.lamp(COLOUR)!.attributes!.effect_list as string[])[0] !== 'candle'; i++) await Bun.sleep(5);
  expect((await perform(on({ effect: 'strobe' }))).outcome).toBe('denied');
  expect((await perform(on({ rgb_color: [1, 2, 3] }))).outcome).toBe('denied');
  expect((await perform(on({ effect: 'candle' }))).outcome).toBe('done');
  expect(ha.calls).toHaveLength(1);
});

test('only the scenes of the house\'s rooms, without data', async () => {
  const list = await (await call('/api/ha/scenes?house=villa')).json();
  expect(list.scenes.map((s: any) => [s.entity, s.name, s.rooms[0].name])).toEqual([['scene.by_device', 'Scene by_device', 'Kitchen'], ['scene.kitchen', 'Scene kitchen', 'Kitchen']]);
  expect((await (await call('/api/ha/scenes?house=other')).json()).scenes).toEqual([]);
  const run = (entity_id: unknown, more = {}) => perform({ kind: 'scene.turn_on', entity_id, ...more });
  expect((await run('scene.kitchen')).outcome).toBe('done');
  // of another area (also when a device in the house names it), of none, hidden, disabled, unknown, or with anything more
  for (const id of ['scene.hall', 'scene.nowhere', 'scene.hidden', 'scene.off', 'scene.gone', 'scene.kitchen,scene.hall', ['scene.kitchen'], 'all', COLOUR]) expect([id, (await run(id)).outcome]).toEqual([id, 'denied']);
  for (const more of [{ transition: 1 }, { brightness: 1 }, { area_id: 'kitchen' }, { entities: { 'lock.front': 'unlocked' } }]) expect((await run('scene.kitchen', more)).outcome).toBe('denied');
  for (const service of ['apply', 'create', 'delete', 'reload', 'toggle']) expect((await perform({ kind: `scene.${service}`, entity_id: 'scene.kitchen' })).outcome).toBe('denied');
  expect((await perform({ kind: 'scene.turn_on', entity_id: 'scene.kitchen' }, 'n', 'no-grant')).outcome).toBe('denied');
  expect(ha.calls).toEqual([{ domain: 'scene', service: 'turn_on', data: { entity_id: 'scene.kitchen' } }]);
  expect(controllableEntities(HOUSE)).not.toContain('scene.hall');
});

test('a scene is not sent when the areas come too late, not at all, or control ended meanwhile', async () => {
  let answer: (ids: string[]) => void = () => {}, live = true;
  const sent: string[] = [];
  const c = createControl({ houseEntities: () => [], live: () => live, deviceClass: () => '', timeoutMs: 60, send: async (d, s) => { sent.push(`${d}.${s}`); },
    scenes: (h) => (h === 'broken' ? Promise.reject(new Error('no')) : new Promise((ok) => { answer = ok; })) });
  const run = (g: string) => c.perform(g, { kind: 'scene.turn_on', entity_id: 'scene.a' }, crypto.randomUUID());
  expect((await run(c.enable('broken')!.grant)).outcome).toBe('denied');
  const g = c.enable('a')!.grant;
  expect((await run(g)).outcome).toBe('denied');                 // no answer in time
  answer(['scene.a']);
  await Bun.sleep(5);
  let p = run(g); live = false; answer(['scene.a']);
  expect((await p).outcome).toBe('denied');
  live = true; p = run(g); c.disable(g); answer(['scene.a']);
  expect((await p).outcome).toBe('denied');
  expect(sent).toEqual([]);
  p = run(c.enable('a')!.grant); answer(['scene.a']);
  expect((await p).outcome).toBe('done');
  expect(sent).toEqual(['scene.turn_on']);
});

test('the browser\'s adapter leaves nothing out quietly', async () => {
  const a = createHaActions({ fetch: ((u: any, i: any) => api.handle(new Request(BASE + u, { ...i, headers: { host: 'localhost:5173', origin: BASE, ...i?.headers } }))) as typeof fetch });
  const act = (data: Record<string, unknown>) => a.perform({ domain: 'light', service: 'turn_on', data: { entity_id: COLOUR, ...data } });
  expect(await act({ rgb_color: [1, 2, 3] })).toBe('denied');
  expect((await a.enable('villa', ha.url)).ok).toBe(true);
  expect(await act({ rgb_color: [1, 2, 3] })).toBe('done');
  expect(await act({ rgb_color: [1, 2, 3], area_id: 'kitchen' })).toBe('denied');
  expect(await act({ kind: 'light.toggle', brightness: 3 })).toBe('done');       // a key named kind changes nothing
  expect(ha.calls.map((c) => c.service)).toEqual(['turn_on', 'turn_on']);
  expect(a.allowed.find((s) => s.service === 'turn_on')!.data).toEqual([...LIGHT_DATA]);
});

test('the data is new, and what a lamp offers comes from the lamp', () => {
  const rgb = Object.assign([1, 2, 3], { more: 'x' }), out = checkedData('light.turn_on', LIGHT_DATA, { rgb_color: rgb }) as any;
  expect(out.rgb_color).not.toBe(rgb);
  expect(Object.keys(out.rgb_color)).toEqual(['0', '1', '2']);
  expect(lightOffers(CAN)).toEqual({ colour: true, kelvin: [2202, 6535], effects: ['colorloop', 'strobe'] });
  for (const a of [undefined, {}, { supported_color_modes: ['brightness'] }, { supported_color_modes: 'rgb', effect_list: 'strobe' }, { supported_color_modes: ['color_temp'] }]) expect(lightOffers(a as any)).toEqual({ colour: false, kelvin: null, effects: [] });
  expect(houseScenes({}, [{ entity_id: 'scene.a', name: 'A', area_id: 'x' }])).toEqual([]);
  expect(controllableEntities({ floors: [{ lamps: [{ entity: 'light.s', segments: ['light.a', 'light.b'] }] }] })).toEqual(['light.a', 'light.b', 'light.s']);
});

test('the ring\'s colours, the warning before a strobe, and what a dry run says', () => {
  expect([rgbOf(0, 1), rgbOf(120, 1), rgbOf(240, 0.5), rgbOf(77, 0)]).toEqual([[255, 0, 0], [0, 255, 0], [128, 128, 255], [255, 255, 255]]);
  for (const [hue, sat] of [[0, 1], [200, 0.6], [340, 0.3]] as const) { const b = hueSat(rgbOf(hue, sat)); expect(Math.abs(b.hue - hue)).toBeLessThan(1); expect(b.sat).toBeCloseTo(sat, 1); }
  expect(['Strobe', 'Multi Strobe', 'Police', 'Chase Flash', 'effect_blink', 'Lightning'].every(mayFlash)).toBe(true);
  expect(['colorloop', 'candle', 'Rainbow', 'None'].some(mayFlash)).toBe(false);
  const act = { domain: 'light', service: 'turn_on', data: { entity_id: 'light.x', rgb_color: [255, 0, 64] } };
  expect(actionDetail(act.data)).toBe('rgb_color 255, 0, 64');
  expect(dryRunNote(act)).toBe('Dry run: no command sent (light.turn_on light.x: rgb_color 255, 0, 64)');
  const spec = { domain: 'light', service: 'turn_on', data: ['brightness'] };
  expect([actionAllowed([spec], act), actionAllowed([{ ...spec, data: undefined }], act), actionAllowed([{ ...spec, data: ['rgb_color'] }], act)]).toEqual([false, true, true]);
});
