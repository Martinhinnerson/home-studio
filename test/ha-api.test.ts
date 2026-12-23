import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { serveEditor } from '../src/app/server.ts';
import { HaConnection, READ_ONLY } from '../src/ha/client.ts';
import { loadConfig } from '../src/ha/config.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

let ha: FakeHa;
beforeAll(() => { ha = startFakeHa(); });
afterAll(() => ha.stop());

const BASE = 'http://localhost:5173';
const get = (path: string, headers: Record<string, string> = {}) => new Request(BASE + path, { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin', ...headers } });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new Request(BASE + path, {
  method: 'POST', body: JSON.stringify(body),
  headers: { host: 'localhost:5173', origin: BASE, 'content-type': 'application/json', ...headers },
});
const noEnv = { HOME: '/nonexistent' };
const fresh = (env: Record<string, string> = noEnv) => {
  const dir = mkdtempSync(join(tmpdir(), 'ha-config-'));
  return { dir, api: createHaApi({ dir, env, timeoutMs: 3000 }) };
};
/** Every byte the browser could see must be free of the token. */
async function body(r: Response): Promise<any> {
  const text = await r.text();
  expect(text).not.toContain(FAKE_TOKEN);
  return JSON.parse(text);
}

describe('Home Assistant API', () => {
  test('not configured: a clear error', async () => {
    const { api } = fresh();
    const r = await api.handle(get('/api/ha/entities'));
    expect(r.status).toBe(503);
    expect(await body(r)).toMatchObject({ code: 'not-configured', error: expect.stringContaining('HA_URL and HA_TOKEN') });
    expect(await body(await api.handle(get('/api/ha/status')))).toMatchObject({ configured: false, tokenSaved: false });
  });

  test('from the environment: the trimmed list, never the token', async () => {
    const { api } = fresh({ HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN });
    const r = await api.handle(get('/api/ha/entities'));
    expect(r.status).toBe(200);
    const s = await body(r);
    expect(s.entities.map((e: any) => e.entity_id)).toContain('light.kitchen_spots');
    expect(s.entities.find((e: any) => e.entity_id === 'binary_sensor.front_door')).toEqual({
      entity_id: 'binary_sensor.front_door', name: 'Front door', domain: 'binary_sensor', device_class: 'door',
      area_id: 'hall', area: 'Hall', device: 'Front door contact', state: 'off', unit: null,
    });
    expect(s.areas).toHaveLength(3);
    const st = await body(await api.handle(get('/api/ha/status')));
    expect(st).toMatchObject({ configured: true, source: 'env', url: ha.url, tokenSaved: true, connected: true, haVersion: '2026.12.0' });
    // follows state_changed
    ha.push('light.kitchen_spots', 'on');
    await Bun.sleep(50);
    const again = await body(await api.handle(get('/api/ha/entities')));
    expect(again.entities.find((e: any) => e.entity_id === 'light.kitchen_spots').state).toBe('on');
    ha.push('light.kitchen_spots', 'off');
    // refresh re-reads
    const before = ha.received.filter((m) => m.type === 'get_states').length;
    await body(await api.handle(post('/api/ha/refresh', {})));
    expect(ha.received.filter((m) => m.type === 'get_states').length).toBe(before + 1);
    api.close();
  });

  test('read only: nothing but auth, the lists and state_changed is ever sent', async () => {
    expect([...new Set(ha.received.map((m) => m.type))].every((t) => READ_ONLY.has(t))).toBe(true);
    expect(ha.received.filter((m) => m.type === 'subscribe_events').every((m) => m.event_type === 'state_changed')).toBe(true);
    const c = new HaConnection(ha.url, FAKE_TOKEN);
    await c.connect();
    expect(() => (c as any).send({ id: 99, type: 'call_service', domain: 'light', service: 'turn_on' })).toThrow(/read-only/);
    expect(() => (c as any).send({ id: 98, type: 'subscribe_events', event_type: 'call_service' })).toThrow(/read-only/);
    c.close();
    expect(ha.received.some((m) => m.type === 'call_service')).toBe(false);
  });

  test('a bad token gives a clear error', async () => {
    const { api } = fresh({ HA_URL: ha.url, HA_TOKEN: 'wrong-token' });
    const r = await api.handle(get('/api/ha/entities'));
    expect(r.status).toBe(401);
    const b = await r.json();
    expect(b.code).toBe('auth');
    expect(b.error).toMatch(/refused the token/);
    expect(JSON.stringify(b)).not.toContain('wrong-token');
    expect((await (await api.handle(get('/api/ha/status'))).json()).error).toMatch(/refused the token/);
  });

  test('an unreachable instance gives a clear error', async () => {
    const { api } = fresh({ HA_URL: 'http://127.0.0.1:9', HA_TOKEN: FAKE_TOKEN });
    const r = await api.handle(get('/api/ha/entities'));
    expect(r.status).toBe(502);
    expect((await body(r)).error).toMatch(/cannot connect|closed the connection/);
  });

  test('settings: test, save to a 0600 file, the token write-only', async () => {
    const { dir, api } = fresh();
    expect((await api.handle(post('/api/ha/test', { url: ha.url, token: 'nope' }))).status).toBe(401);
    const t = await body(await api.handle(post('/api/ha/test', { url: ha.url + '/', token: FAKE_TOKEN })));
    expect(t).toMatchObject({ ok: true, url: ha.url, entities: 9, areas: 3 });
    expect(existsSync(join(dir, 'ha.json'))).toBe(false);          // a test saves nothing
    expect((await api.handle(post('/api/ha/settings', { url: 'ftp://x', token: FAKE_TOKEN }))).status).toBe(400);
    expect((await api.handle(post('/api/ha/settings', { url: ha.url }))).status).toBe(400);   // no token yet
    const s = await body(await api.handle(post('/api/ha/settings', { url: ha.url, token: FAKE_TOKEN })));
    expect(s).toMatchObject({ configured: true, source: 'file', tokenSaved: true });
    const f = join(dir, 'ha.json');
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ url: ha.url, token: FAKE_TOKEN });
    // a save without a token keeps the saved one; the test uses it too
    await body(await api.handle(post('/api/ha/settings', { url: ha.url, token: '' })));
    expect(loadConfig({ dir, env: noEnv })!.token).toBe(FAKE_TOKEN);
    expect((await body(await api.handle(post('/api/ha/test', { url: ha.url })))).ok).toBe(true);
    expect((await body(await api.handle(get('/api/ha/entities')))).entities.length).toBe(9);
    api.close();
  });

  test('refused off localhost and cross-origin', async () => {
    const { api } = fresh({ HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN });
    expect((await api.handle(get('/api/ha/entities', { host: 'example.com' }))).status).toBe(403);
    expect((await api.handle(get('/api/ha/entities', { origin: 'http://evil.test' }))).status).toBe(403);
    expect((await api.handle(get('/api/ha/entities', { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await api.handle(post('/api/ha/settings', { url: 'http://evil.test', token: 'x' }, { origin: 'http://evil.test' }))).status).toBe(403);
    const noOrigin = new Request(BASE + '/api/ha/settings', { method: 'POST', body: '{}', headers: { host: 'localhost:5173', 'content-type': 'application/json' } });
    expect((await api.handle(noOrigin)).status).toBe(403);
    expect((await api.handle(post('/api/ha/settings', {}, { 'content-type': 'text/plain' }))).status).toBe(415);
    expect((await api.handle(get('/api/ha/nothing'))).status).toBe(404);
    api.close();
  });

  test('the editor serves the routes in development only', async () => {
    const prod = serveEditor(() => new Map(), 0, false);
    const dev = serveEditor(() => new Map(), 0, true, undefined, false);
    try {
      expect((await fetch(new URL('/api/ha/status', prod.url))).status).toBe(404);
      expect((await fetch(new URL('/dev/ha', prod.url))).status).toBe(404);
      expect(await (await fetch(new URL('/api/features', prod.url))).json()).toMatchObject({ ha: false });
      const r = await fetch(new URL('/api/ha/status', dev.url));
      expect(r.status).toBe(200);
      expect(await (await fetch(new URL('/api/features', dev.url))).json()).toMatchObject({ ha: true });
    } finally { prod.stop(true); dev.stop(true); }
  });
});

describe('GET /api/ha/location (#406)', () => {
  test('reads HA\'s configured position, read only; refuses other origins and no connection', async () => {
    const full = startFakeHa(FAKE_TOKEN, { full: true });
    const { api } = fresh({ HA_URL: full.url, HA_TOKEN: FAKE_TOKEN });
    try {
      expect(await body(await api.handle(get('/api/ha/location')))).toEqual({ latitude: 1, longitude: 2 });
      expect(full.received.every((m) => READ_ONLY.has(m.type))).toBe(true);
      expect((await api.handle(get('/api/ha/location', { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
      expect((await fresh().api.handle(get('/api/ha/location'))).status).toBe(503);
    } finally { api.close(); full.stop(); }
  });
});
