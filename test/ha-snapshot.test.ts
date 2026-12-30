// K1 (task #278): the full Home Assistant snapshot against the stock fake HA — no App, no custom integration.
// Initial snapshot, live change, a rename, reduced permissions, an older HA, expired credentials, reconnect,
// offline, history and statistics. Every test uses a fresh temp config folder; nothing reads ~/.config.

import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { READ_ONLY } from '../src/ha/client.ts';
import { saveConfig } from '../src/ha/config.ts';
import { buildSnapshot, CAPABILITIES, emptyCapabilities, SNAPSHOT_SCHEMA, validateSnapshot, type HaSnapshotV1 } from '../src/ha/snapshot.ts';
import { explain, instanceId } from '../src/ha/snapshot-source.ts';
import { HaError } from '../src/ha/client.ts';
import { FAKE_TOKEN, FULL_AREAS, FULL_DEVICES, FULL_REGISTRY, FULL_STATES, FLOORS, LABELS, STATES, startFakeHa, type FakeHa } from './ha-fake.ts';

const BASE = 'http://localhost:5173';
const get = (path: string) => new Request(BASE + path, { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin' } });
const post = (path: string, body: unknown) => new Request(BASE + path, {
  method: 'POST', body: JSON.stringify(body), headers: { host: 'localhost:5173', origin: BASE, 'content-type': 'application/json' },
});
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

/** A fake HA and an API whose config lives in a fresh temp folder (HOME_STUDIO_CONFIG). */
function setup(o: Parameters<typeof startFakeHa>[1] = { full: true }, configure = true, timing: Record<string, unknown> = {}) {
  const ha = startFakeHa(FAKE_TOKEN, o);
  const dir = mkdtempSync(join(tmpdir(), 'ha-snap-'));
  const env = { HOME_STUDIO_CONFIG: dir, HOME: '/nonexistent' };
  if (configure) saveConfig({ url: ha.url, token: FAKE_TOKEN }, { env });
  const api = createHaApi({ env, timeoutMs: 2000, snapshot: { heartbeatMs: 40, staleMs: 120, deadMs: 400, reconnectMs: [60], registryDebounceMs: 20, ...timing } });
  cleanups.push(() => { api.close(); ha.stop(); });
  return { ha, api, env };
}
async function body(r: Response): Promise<any> {
  const text = await r.text();
  expect(text).not.toContain(FAKE_TOKEN);
  expect(text).not.toContain('camera-secret-should-not-leak');
  return JSON.parse(text);
}
const snap = async (api: ReturnType<typeof createHaApi>, q = ''): Promise<HaSnapshotV1> => body(await api.handle(get('/api/ha/snapshot' + q)));
async function until<T>(f: () => Promise<T>, ok: (v: T) => boolean, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (ok(v)) return v; if (Date.now() > end) throw new Error('condition not met in time: ' + JSON.stringify(v).slice(0, 300)); await Bun.sleep(20); }
}
const onlyReads = (ha: FakeHa) => {
  expect(ha.received.every((m) => READ_ONLY.has(m.type))).toBe(true);
  expect(ha.received.some((m) => m.type === 'call_service')).toBe(false);
  expect(ha.calls).toHaveLength(0);
};

describe('K1 full snapshot', () => {
  test('initial snapshot: versioned, validated, every capability, registries joined', async () => {
    const { ha, api } = setup();
    const s = await snap(api);
    expect(validateSnapshot(s)).toEqual([]);
    expect(s).toMatchObject({ schema: SNAPSHOT_SCHEMA, version: 1, stale: false, connection: { status: 'connected' } });
    expect(s.instance).toEqual({ id: instanceId(ha.url), url: ha.url, haVersion: '2026.12.0', name: 'Example home', timeZone: 'UTC' });
    for (const c of CAPABILITIES) expect([c, s.capabilities[c].status]).toEqual([c, 'available']);
    expect(s.floors.map((f) => f.floor_id)).toEqual(['ground', 'upstairs']);
    expect(s.areas.find((a) => a.area_id === 'hall')).toEqual({ area_id: 'hall', name: 'Hall', floor_id: 'ground', labels: ['security'], aliases: [] });
    expect(s.labels).toEqual([{ label_id: 'security', name: 'Security', color: 'red', icon: 'mdi:shield' }]);
    expect(s.devices.find((d) => d.id === 'd2')).toMatchObject({ name: 'Front door contact', manufacturer: 'Acme', area_id: 'hall', labels: ['security'] });
    // the area comes from the device; registry id, integration, labels
    expect(s.entities.find((e) => e.entity_id === 'binary_sensor.front_door')).toMatchObject({
      id: 'r2', platform: 'zha', device_id: 'd2', area_id: 'hall', area_source: 'device', labels: ['security'], device_class: 'door', has_state: true,
    });
    expect(s.entities.find((e) => e.entity_id === 'light.kitchen_spots')).toMatchObject({ area_id: 'kitchen', area_source: 'entity' });
    expect(s.entities.find((e) => e.entity_id === 'light.hidden_helper')).toMatchObject({ hidden: true });
    expect(s.entities.find((e) => e.entity_id === 'light.bedroom_old')).toMatchObject({ disabled: true, has_state: false });
    expect(s.entities.find((e) => e.entity_id === 'switch.kitchen_fan')).toMatchObject({ id: null, platform: null });   // no registry entry
    expect(s.automations).toEqual([{ entity_id: 'automation.hall_motion_light', id: '1700000000001', name: 'Hall motion light', state: 'on', mode: 'single', last_triggered: '2026-12-21T09:00:00+00:00', area_id: 'hall', labels: [] }]);
    expect(s.cameras.map((c) => [c.entity_id, c.available, c.area_id])).toEqual([['camera.front', true, 'hall'], ['camera.garden', false, null]]);
    expect(s.services.find((x) => x.domain === 'light')!.services).toEqual(['toggle', 'turn_off', 'turn_on']);
    expect(s.writes).toEqual({ path: 'opt-in-session', actions: expect.arrayContaining([{ kind: 'light.turn_on', domain: 'light', service: 'turn_on', data: ['brightness', 'rgb_color', 'color_temp_kelvin', 'effect', 'transition'] }]) });
    expect(s.capabilities.integrations.count).toBe(5);       // hue, zha, template, automation, onvif
    expect(s.states.find((x) => x.entity_id === 'sensor.kitchen_temperature')).toMatchObject({ state: '21.5', attributes: { unit_of_measurement: '°C' } });
    const caps = await body(await api.handle(get('/api/ha/capabilities')));
    expect(caps).toMatchObject({ instance: { id: s.instance.id }, connection: { status: 'connected' }, capabilities: { floors: { status: 'available', count: 2 } } });
    onlyReads(ha);
  });

  test('live change and a rename raise the revision; reads stay reads', async () => {
    const { ha, api } = setup();
    const first = await snap(api);
    ha.push('light.kitchen_spots', 'on', { brightness: 120 });
    const after = await until(() => snap(api), (s) => s.states.find((x) => x.entity_id === 'light.kitchen_spots')?.state === 'on');
    expect(after.revision).toBeGreaterThan(first.revision);
    expect(after.states.find((x) => x.entity_id === 'light.kitchen_spots')!.attributes.brightness).toBe(120);
    const before = ha.received.filter((m) => m.type === 'config/entity_registry/list').length;
    ha.rename('binary_sensor.front_door', 'Entrance door');
    const renamed = await until(() => snap(api), (s) => s.entities.find((e) => e.entity_id === 'binary_sensor.front_door')?.name === 'Entrance door'
      && ha.received.filter((m) => m.type === 'config/entity_registry/list').length > before);
    expect(renamed.revision).toBeGreaterThan(after.revision);
    expect(renamed.entities.find((e) => e.entity_id === 'binary_sensor.front_door')!.id).toBe('r2');   // the registry id holds
    expect(ha.received.filter((m) => m.type === 'subscribe_events').map((m) => m.event_type).sort()).toEqual(
      ['area_registry_updated', 'device_registry_updated', 'entity_registry_updated', 'floor_registry_updated', 'label_registry_updated', 'state_changed']);
    onlyReads(ha);
  });

  test('reduced permissions: denied parts say why, the rest still works', async () => {
    const { ha, api } = setup({ full: true, deny: ['config/device_registry/list', 'history/history_during_period', 'subscribe_events:entity_registry_updated'] });
    const s = await snap(api);
    expect(validateSnapshot(s)).toEqual([]);
    expect(s.capabilities.devices).toMatchObject({ status: 'denied', via: 'config/device_registry/list', reason: expect.stringContaining('administrator') });
    expect(s.devices).toEqual([]);
    expect(s.capabilities.history).toMatchObject({ status: 'denied', reason: expect.stringContaining('unauthorized') });
    expect(s.capabilities.entities.status).toBe('available');
    expect(s.capabilities.live).toMatchObject({ status: 'available', reason: expect.stringContaining('entity_registry_updated') });
    // an entity whose area only comes from a now-unknown device has no area: unknown, not "none"
    expect(s.entities.find((e) => e.entity_id === 'binary_sensor.front_door')).toMatchObject({ device_id: 'd2', area_id: null });
    const h = await api.handle(get('/api/ha/history?entities=light.kitchen_spots'));
    expect(h.status).toBe(501);
    expect(await body(h)).toMatchObject({ code: 'denied', error: expect.stringContaining('history is not available') });
    onlyReads(ha);
  });

  test('an older HA without floors, labels, services or the recorder: unsupported with reasons', async () => {
    const { ha, api } = setup({});
    const s = await snap(api);
    expect(validateSnapshot(s)).toEqual([]);
    for (const c of ['floors', 'labels', 'services', 'history', 'statistics'] as const) {
      expect([c, s.capabilities[c].status]).toEqual([c, 'unsupported']);
      expect(s.capabilities[c].reason).toMatch(/does not offer/);
    }
    for (const c of ['states', 'areas', 'devices', 'entities', 'live', 'automations', 'cameras'] as const) expect([c, s.capabilities[c].status]).toEqual([c, 'available']);
    expect(s.instance.name).toBeNull();
    expect(s.entities.length).toBeGreaterThanOrEqual(STATES.length - 1);
    onlyReads(ha);
  });

  test('expired credentials: last data kept and marked stale, a new token recovers', async () => {
    const { ha, api } = setup();
    const first = await snap(api);
    ha.revoke('a-new-token-abcdef0123456789');
    const failed = await until(() => snap(api), (s) => s.connection.status === 'auth-failed');
    expect(failed.stale).toBe(true);
    expect(failed.connection.reason).toMatch(/refused the token.*expired or been revoked/);
    expect(failed.entities.length).toBe(first.entities.length);
    expect(failed.capabilities.live.status).toBe('unavailable');
    await Bun.sleep(200);
    const tries = ha.received.filter((m) => m.type === 'auth').length;
    await Bun.sleep(200);
    expect(ha.received.filter((m) => m.type === 'auth').length).toBe(tries);   // a refused token is not retried by itself
    const r = await api.handle(post('/api/ha/settings', { url: ha.url, token: 'a-new-token-abcdef0123456789' }));
    expect((await r.text())).not.toContain('a-new-token');
    const back = await snap(api);
    expect(back).toMatchObject({ stale: false, connection: { status: 'connected', reason: 'resynced' } });
    expect(back.revision).toBeGreaterThan(failed.revision);
    expect(back.instance.id).toBe(first.instance.id);
    onlyReads(ha);
  });

  test('reconnect: a dropped socket marks stale data, then resyncs what changed meanwhile', async () => {
    const { ha, api } = setup({ full: true }, true, { reconnectMs: [300] });
    await snap(api);
    ha.dropClients();
    ha.set('light.hall', 'on');                        // changed while disconnected, no event
    const down = await until(() => snap(api), (s) => s.connection.status === 'disconnected');
    expect(down.stale).toBe(true);
    expect(down.states.find((x) => x.entity_id === 'light.hall')!.state).toBe('off');   // the last known
    const back = await until(() => snap(api), (s) => s.connection.status === 'connected');
    expect(back.connection.reason).toBe('resynced');
    expect(back.states.find((x) => x.entity_id === 'light.hall')!.state).toBe('on');
    expect(back.revision).toBeGreaterThan(down.revision);
    // a hung connection goes stale, then is given up and reconnected
    ha.mute(true);
    await until(() => snap(api), (s) => s.connection.status === 'stale');
    ha.mute(false);
    await until(() => snap(api), (s) => s.connection.status === 'connected');
    expect(ha.openSockets).toBe(1);
    onlyReads(ha);
  });

  test('offline: not configured or unreachable gives a clear error and touches nothing', async () => {
    const { ha, api } = setup({ full: true }, false);
    const r = await api.handle(get('/api/ha/snapshot'));
    expect(r.status).toBe(503);
    expect(await body(r)).toMatchObject({ code: 'not-configured', error: expect.stringContaining('works offline') });
    expect(ha.sockets).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'ha-snap-'));
    const env = { HOME_STUDIO_CONFIG: dir, HOME: '/nonexistent' };
    saveConfig({ url: 'http://127.0.0.1:9', token: FAKE_TOKEN }, { env });
    const down = createHaApi({ env, timeoutMs: 1000, snapshot: { reconnectMs: [5000] } });
    cleanups.push(() => down.close());
    const d = await down.handle(get('/api/ha/snapshot'));
    expect(d.status).toBe(502);
    expect(await body(d)).toMatchObject({ code: 'connect' });
  });

  test('history and statistics on demand, bounded', async () => {
    const { ha, api } = setup();
    const end = '2026-12-21T12:00:00.000Z', start = '2026-12-21T10:00:00.000Z';
    const h = await body(await api.handle(get(`/api/ha/history?entities=light.living_room_ceiling&start=${start}&end=${end}`)));
    expect(h).toMatchObject({ start, end });
    expect(h.history['light.living_room_ceiling']).toEqual([{ state: 'off', at: start }, { state: 'on', at: '2026-12-21T11:59:59.000Z' }]);
    const st = await body(await api.handle(get(`/api/ha/statistics?ids=sensor.kitchen_temperature&start=${start}&end=${end}&period=hour`)));
    expect(st.statistics['sensor.kitchen_temperature']).toEqual([{ start, mean: 21, min: 20, max: 22 }]);
    for (const [q, msg] of [
      ['/api/ha/history', 'name the entities'], ['/api/ha/history?entities=nope', 'not an entity id'],
      [`/api/ha/history?entities=light.a&start=${end}&end=${start}`, 'before end'],
      ['/api/ha/history?entities=light.a&start=2026-01-01T00:00:00Z&end=2026-02-01T00:00:00Z', 'at most 7 days'],
      ['/api/ha/statistics?ids=sensor.a&period=year', 'period must be'],
      [`/api/ha/history?entities=${Array.from({ length: 25 }, (_, i) => `light.l${i}`).join(',')}`, 'at most 24'],
    ] as const) {
      const r = await api.handle(get(q));
      expect([q, r.status]).toEqual([q, 400]);
      expect((await body(r)).error).toContain(msg);
    }
    onlyReads(ha);
  });

  test('two instances get distinct ids; the snapshot never carries the token', async () => {
    const a = setup(), b = setup();
    const [sa, sb] = [await snap(a.api), await snap(b.api)];
    expect(sa.instance.id).not.toBe(sb.instance.id);
    expect(JSON.stringify(sa)).not.toContain(FAKE_TOKEN);
  });
});

describe('K1 snapshot builder (pure)', () => {
  const meta = (revision = 1) => ({
    instance: { id: 'ha:test', url: 'http://ha.test', haVersion: null, name: null, timeZone: null }, revision,
    fetchedAt: '2026-12-22T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z',
    connection: { status: 'connected' as const, since: '2026-12-22T00:00:00.000Z', reason: null },
    capabilities: Object.fromEntries(Object.keys(emptyCapabilities()).map((c) => [c, { status: 'available' }])) as any,
  });
  const at = '2026-12-21T10:00:00+00:00';
  const raw = { states: [...STATES, ...FULL_STATES].map((x) => ({ ...x, last_changed: at, last_updated: at })), areas: FULL_AREAS, floors: FLOORS, labels: LABELS, devices: FULL_DEVICES, entities: FULL_REGISTRY, services: {} };

  test('deterministic whatever the input order', () => {
    const a = buildSnapshot(raw, meta()), b = buildSnapshot({ ...raw, states: [...raw.states].reverse(), entities: [...raw.entities].reverse(), areas: [...raw.areas].reverse() }, meta());
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(validateSnapshot(a)).toEqual([]);
  });

  test('the validator finds broken references and missing reasons', () => {
    const s = buildSnapshot(raw, meta()) as any;
    s.entities.push({ ...s.entities[0] });
    s.areas[0].floor_id = 'cellar';
    s.capabilities.floors = { status: 'denied' };
    s.revision = -1;
    const p = validateSnapshot(s);
    expect(p).toContain('revision must be a whole number');
    expect(p).toContain('capabilities.floors needs a reason');
    expect(validateSnapshot({ ...buildSnapshot(raw, meta()), schema: 'x' })).toContain(`schema must be '${SNAPSHOT_SCHEMA}'`);
    const t = buildSnapshot(raw, meta()) as any;
    t.entities.push({ ...t.entities[0] });
    t.areas[0].floor_id = 'cellar';
    expect(validateSnapshot(t)).toEqual(expect.arrayContaining([expect.stringContaining('appears twice'), expect.stringContaining("unknown floor 'cellar'")]));
    expect(validateSnapshot(null)).toEqual(['not an object']);
  });

  test('explain maps HA refusals to reasons', () => {
    expect(explain('floors', 'config/floor_registry/list', new HaError('x', 'protocol', 'unknown_command')).status).toBe('unsupported');
    expect(explain('devices', 'config/device_registry/list', new HaError('x', 'protocol', 'unauthorized')).status).toBe('denied');
    expect(explain('services', 'get_services', new HaError('x', 'timeout')).status).toBe('unavailable');
  });
});
