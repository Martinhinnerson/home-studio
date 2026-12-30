// Pictures of cameras (#969): the dev server's one narrow read, when a still is asked for, where the card gets it, and
// what a camera sees. Only the fake Home Assistant and a made-up picture.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { applyCommands } from '../src/app/commands.ts';
import { devServerPictures } from '../src/app/camera-pictures.ts';
import { createHaApi } from '../src/app/ha-api.ts';
import { boundCameras, withoutCameraAddress } from '../src/app/ha-camera-api.ts';
import { detectList, detectProblem, detectValue, houseCameras } from '../src/core/camera-view.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { isCameraId, MAX_STILL, readPicture } from '../src/core/still.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { validate } from '../src/core/validate.ts';
import { cameraStill } from '../src/ha/camera-still.ts';
import { hassPictures, pictureAddress, StillLoop, type LoopTimers } from '../src/viewer/camera-picture.ts';
import { FAKE_TOKEN, startFakeHa, tinyPicture, type FakeHa } from './ha-fake.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/cameras/house.yaml'), 'utf8');
let ha: FakeHa;
beforeAll(() => { ha = startFakeHa(FAKE_TOKEN, { full: true }); });
afterAll(() => ha.stop());
beforeEach(() => { ha.camera.asked.length = 0; ha.camera.answer = 'picture'; });

const BASE = 'http://localhost:5173';
const req = (query: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(`${BASE}/api/ha/camera?${query}`, { method, headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin', ...headers } });
const server = (env: Record<string, string> = { HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN }) =>
  createHaApi({ dir: mkdtempSync(join(tmpdir(), 'ha-camera-')), env, timeoutMs: 3000, houseRaw: (h) => (h === 'cams' ? parse(TEXT) as any : null) });
const asks = (entity: string) => `house=cams&entity=${encodeURIComponent(entity)}`;
async function refused(r: Response, status: number, code: string): Promise<void> {
  const text = await r.text();
  expect([r.status, JSON.parse(text).code]).toEqual([status, code]);
  expect(text).not.toContain(FAKE_TOKEN);
  expect(text).not.toContain(ha.url);
  expect(r.headers.get('cache-control')).toBe('no-store');
}

test('a bound camera: its picture, one request with the token, nothing that lets it be kept', async () => {
  const r = await server().handle(req(asks('camera.front')));
  expect(r.status).toBe(200);
  expect(new Uint8Array(await r.arrayBuffer())).toEqual(tinyPicture());
  expect([...r.headers].map(([k]) => k).sort()).toEqual(['cache-control', 'content-security-policy', 'content-type', 'cross-origin-resource-policy', 'x-content-type-options']);
  expect([r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('x-content-type-options')]).toEqual(['image/png', 'no-store', 'nosniff']);
  expect(ha.camera.asked).toEqual([{ path: '/api/camera_proxy/camera.front', authorized: true }]);
  expect(ha.received.length).toBe(0);                    // no socket for it
});

test('everything else is refused before Home Assistant is asked', async () => {
  const api = server();
  for (const id of ['camera.garden_other', 'camera.back']) await refused(await api.handle(req(asks(id))), 403, 'not-bound');
  for (const id of ['light.kitchen_spots', 'binary_sensor.front_person', 'camera.front/../../states', 'camera.front/', '/camera.front', 'camera..front', 'camera.front.jpg', '../camera.front',
    'camera.', 'camera', '', 'Camera.front', 'camera.front?token=x', 'camera.front%2f..', 'camera.front ', 'camera.front\n', 'http://ha.test/camera.front', 'camera_proxy_stream/camera.front']) {
    await refused(await api.handle(req(asks(id))), 400, 'invalid');
  }
  await refused(await api.handle(req('house=cams&entity=camera.front&entity=camera.back')), 400, 'invalid');
  await refused(await api.handle(req('house=other&entity=camera.front')), 404, 'no-house');
  await refused(await api.handle(req('entity=camera.front')), 404, 'no-house');
  await refused(await api.handle(req(asks('camera.front'), { origin: BASE, 'content-type': 'application/json' }, 'POST')), 405, 'invalid');
  await refused(await server({ HOME: '/nonexistent' }).handle(req(asks('camera.front'))), 503, 'not-configured');
  // another site, another host: the same checks as every Home Assistant route
  for (const h of [{ origin: 'http://evil.test' }, { host: 'evil.test' }, { 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) {
    expect((await api.handle(req(asks('camera.front'), h))).status).toBe(403);
  }
  expect(ha.camera.asked).toEqual([]);
});

test('an answer that is a redirect, no picture or too large is refused, and says nothing of where it came from', async () => {
  const api = server();
  for (const [answer, code] of [['redirect', 'redirect'], ['text', 'not-picture'], ['liar', 'not-picture'], ['large', 'too-large'], ['gone', 'no-picture']] as const) {
    ha.camera.answer = answer;
    await refused(await api.handle(req(asks('camera.front'))), 502, code);
  }
  expect(ha.camera.asked.map((a) => a.path)).toEqual(Array(5).fill('/api/camera_proxy/camera.front'));   // the redirect was not followed
  ha.camera.answer = 'picture';
  await refused(await server({ HA_URL: ha.url, HA_TOKEN: 'wrong' }).handle(req(asks('camera.front'))), 401, 'auth');
  await expect(readPicture(new Response(tinyPicture(), { headers: { 'content-type': 'image/png' } }), 20)).rejects.toThrow('too large');
  await expect(readPicture(new Response('x', { headers: { 'content-type': 'image/png', 'content-length': String(MAX_STILL + 1) } }))).rejects.toThrow('too large');
  await expect(cameraStill({ url: ha.url, token: FAKE_TOKEN }, 'camera.a/b')).rejects.toThrow('name one camera');
});

test('a page that stops asking ends the request to Home Assistant', async () => {
  ha.camera.answer = 'slow';
  const ctl = new AbortController(), going = cameraStill({ url: ha.url, token: FAKE_TOKEN }, 'camera.front', { signal: ctl.signal });
  while (!ha.camera.asked.length) await Bun.sleep(5);
  ctl.abort();
  await expect(going).rejects.toThrow('did not answer');
});

test('only a camera that is a thing\'s own entity counts as bound', () => {
  expect([...boundCameras(parse(TEXT))].sort()).toEqual(['camera.front', 'camera.garden', 'camera.living']);
  expect([...boundCameras({ note: 'camera.x', floors: [{ devices: [{ entity: 'camera.a', detect: { 'camera.b': 'x' }, alert: 'camera.c' }] }], views: [{ entity: 'camera.d' }] })]).toEqual(['camera.a']);
  expect(boundCameras(null).size).toBe(0);
  expect(isCameraId(['camera.a'])).toBe(false);
});

test('the live stream to the page has no camera\'s address in it', () => {
  const cam = { entity_id: 'camera.front', state: 'idle', attributes: { friendly_name: 'Front', entity_picture: '/api/camera_proxy/camera.front?token=abc' } };
  const tv = { entity_id: 'media_player.tv', state: 'on', attributes: { entity_picture: '/x.png' } };
  expect(JSON.stringify(withoutCameraAddress({ event: 'snapshot', data: { entities: [cam, tv], missing: [] } }))).not.toContain('abc');
  expect(withoutCameraAddress({ event: 'snapshot', data: { entities: [cam, tv] } }).data.entities[1]).toBe(tv);
  expect(withoutCameraAddress({ event: 'state', data: cam }).data.attributes as object).toEqual({ friendly_name: 'Front' });
  expect(cam.attributes.entity_picture).toContain('abc');       // the original is left as it is
});

/** Made-up time: nothing waits. */
function clock() {
  let now = 0, n = 0;
  const due = new Map<number, { at: number; f: () => void }>();
  const timers: LoopTimers = { now: () => now, set: (f, ms) => { due.set(++n, { at: now + ms, f }); return n; }, clear: (h) => { due.delete(h as number); } };
  return { timers, due, async pass(ms: number) {
    const end = now + ms;
    for (;;) {
      await Bun.sleep(0);
      const next = [...due].filter(([, d]) => d.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      due.delete(next[0]); now = next[1].at; next[1].f();
    }
    now = end;
  } };
}

test('a still at once, then every 10 s, and none after the box closed', async () => {
  const c = clock(), shown: unknown[] = [], signals: AbortSignal[] = [], pic = new Blob(['x']);
  const loop = new StillLoop({ ask: async (s) => { signals.push(s); return pic; }, show: (p) => shown.push(p), timers: c.timers });
  loop.start(); loop.start();
  await c.pass(9_999);
  expect(signals.length).toBe(1);
  await c.pass(1);
  expect(signals.length).toBe(2);
  await c.pass(30_000);
  expect([signals.length, shown.length]).toEqual([5, 5]);
  loop.stop();
  await c.pass(100_000);
  expect([signals.length, shown.length, c.due.size, loop.running]).toEqual([5, 5, 0, false]);
});

test('closing ends the request under way and drops its answer; one that never answers is given up; may() ends it', async () => {
  const c = clock(), shown: unknown[] = [];
  let answer!: (b: Blob) => void, signal!: AbortSignal, n = 0;
  const loop = new StillLoop({ ask: (s) => { n++; signal = s; return new Promise((r, no) => { answer = r; s.addEventListener('abort', () => no(new Error('aborted'))); }); }, show: (p) => shown.push(p), timers: c.timers });
  loop.start();
  await c.pass(10_000);
  expect([shown, n]).toEqual([[null], 2]);                      // given up after 10 s, then asked again
  loop.stop();
  expect(signal.aborted).toBe(true);
  answer(new Blob(['late']));
  await c.pass(50_000);
  expect([shown.length, n]).toEqual([1, 2]);
  let may = true, m = 0;
  const seen = new StillLoop({ ask: async () => { m++; return null; }, show: () => {}, may: () => may, timers: c.timers });
  seen.start();
  await c.pass(0);
  may = false;
  await c.pass(50_000);
  expect([m, seen.running]).toEqual([1, false]);
});

test('in Home Assistant: only the entity\'s own picture, on its own origin', async () => {
  const page = 'http://ha.test:8123/lovelace/0', hass = (pic: unknown, state = 'idle') => ({ states: { 'camera.a': { state, attributes: { entity_picture: pic } }, 'person.b': { state: 'home', attributes: { entity_picture: '/b.png' } } } });
  expect(pictureAddress(hass('/api/camera_proxy/camera.a?token=t'), 'camera.a', page)).toBe('http://ha.test:8123/api/camera_proxy/camera.a?token=t');
  for (const bad of ['http://evil.test/x.png', '//evil.test/x.png', 'data:image/png;base64,AA', 'javascript:1', 'http://u:p@ha.test:8123/x', '', null, 7]) expect(pictureAddress(hass(bad), 'camera.a', page)).toBeNull();
  expect(pictureAddress(hass('/x', 'unavailable'), 'camera.a', page)).toBeNull();
  expect(pictureAddress(hass('/x'), 'person.b', page)).toBeNull();
  expect(pictureAddress(null, 'camera.a', page)).toBeNull();
  const asked: [string, RequestInit][] = [];
  const doFetch = (async (u: string, i: RequestInit) => { asked.push([u, i]); return new Response(tinyPicture(), { headers: { 'content-type': 'image/png' } }); }) as unknown as typeof fetch;
  const p = hassPictures(() => hass('/api/camera_proxy/camera.a?token=t'), { fetch: doFetch, page: () => page }), signal = new AbortController().signal;
  expect((await p.still('camera.a', signal))?.type).toBe('image/png');
  expect(asked[0]![1]).toMatchObject({ cache: 'no-store', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'no-referrer' });
  expect(await p.still('camera.zz', signal)).toBeNull();
  expect(asked.length).toBe(1);
  // Studio's page names the house and the entity, and never an address
  const own: string[] = [];
  const s = devServerPictures('my house', async (u) => { own.push(u); return new Response(tinyPicture(), { headers: { 'content-type': 'image/png' } }); });
  await s.still('camera.a', signal);
  expect(await s.still('light.a', signal)).toBeNull();
  expect(own).toEqual(['/api/ha/camera?house=my+house&entity=camera.a']);
});

test('what cameras see: the planner\'s outline, inside, outside and in the garden', () => {
  const { house } = loadHouse(TEXT), list = houseCameras(house, 'ground'), by = Object.fromEntries(list.map((c) => [c.name, c]));
  expect(list.map((c) => [c.name, c.entity ?? null, !!c.outside])).toEqual([['Doorbell', 'camera.front', true], ['Living room camera', 'camera.living', false], ['Dummy', null, false], ['Garden camera', 'camera.garden', true]]);
  expect(by.Doorbell!.detect).toEqual([['binary_sensor.front_person', 'person'], ['binary_sensor.front_motion', '']]);
  expect(by.Doorbell!.at).toEqual([5, -0.2, 1.3]);
  expect(by.Doorbell!.fan!.every(([, y]: number[]) => y <= -0.19)).toBe(true);            // it looks south, away from the house
  expect(Math.min(...by.Doorbell!.fan!.map(([, y]: number[]) => y))).toBeCloseTo(-5.2, 1);
  expect(by['Living room camera']!.fan!.every(([x, y]: number[]) => x > -0.2 && x < 8.2 && y > -0.2 && y < 5.2)).toBe(true);   // walls end it
  expect(by['Garden camera']!.fan!.length).toBeGreaterThan(3);
});

test('detect: one entity or several with a text; the schema, the strict check and the edits agree', () => {
  expect(detectList('binary_sensor.a')).toEqual([['binary_sensor.a', '']]);
  expect(detectList({ 'binary_sensor.a': 'person', nonsense: 'x' })).toEqual([['binary_sensor.a', 'person']]);
  expect([detectValue([]), detectValue([['binary_sensor.a', '']]), detectValue([['binary_sensor.a', 'person']])]).toEqual([null, 'binary_sensor.a', { 'binary_sensor.a': 'person' }]);
  for (const bad of ['front door', 7, [], {}, { 'binary_sensor.a': 3 }]) expect(detectProblem(bad)).not.toBeNull();
  expect(validate(parse(TEXT))).toEqual([]);
  expect(validate(parse(TEXT.replace('detect: binary_sensor.living_motion', 'detect: front door'))).length).toBeGreaterThan(0);
  expect(unrecognized(parse(TEXT)).filter((m) => m.includes('detect'))).toEqual([]);
  expect(unrecognized(parse(TEXT.replace("kind: camera, name: Living room camera", 'name: Living room camera'))).join('\n')).toContain('only read on a camera');
  const doc = HouseDocument.parse(TEXT), uid = loadHouse(TEXT).house.floors[0].devices[2].uid;
  const set = (id: string, detect: unknown) => applyCommands(doc, [{ op: 'device.set', id, detect } as any]);
  set(uid, { 'binary_sensor.x': 'cat' });
  expect(doc.toString()).toContain('binary_sensor.x: cat');
  expect(() => set(uid, 'no entity')).toThrow('detect is an entity id');
});
