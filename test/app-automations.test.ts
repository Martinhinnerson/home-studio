// #286: the dev server's automation drafts: the CLI's own files, the access checks, stale writes, nothing served, and
// no service call to a (fake) Home Assistant from making, trying and saving a draft.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveEditor } from '../src/app/server.ts';
import { listDrafts, loadFor, saveDraft } from '../src/cli/automation.ts';
import { FAKE_TOKEN, startFakeHa } from './ha-fake.ts';

const dir = mkdtempSync(join(tmpdir(), 'hs-automations-')), house = join(dir, 'villa');
const saved = { url: process.env.HA_URL, token: process.env.HA_TOKEN };
let server: ReturnType<typeof serveEditor>, url: string, ha: ReturnType<typeof startFakeHa>;

beforeAll(() => {
  mkdirSync(house);
  copyFileSync(join(import.meta.dir, 'fixtures/automation-try/house.yaml'), join(house, 'house.yaml'));
  ha = startFakeHa();
  process.env.HA_URL = ha.url; process.env.HA_TOKEN = FAKE_TOKEN;
  server = serveEditor(() => new Map([['villa', house]]), 0, true, undefined, false);
  url = server.url.origin;
});
afterAll(async () => {
  await server.stop(true); ha.stop(); rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of [['HA_URL', saved.url], ['HA_TOKEN', saved.token]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
const send = (method: string, body: unknown, headers: Record<string, string> = {}, name = 'villa') =>
  fetch(`${url}/api/automations?house=${name}`, { method, headers: { origin: url, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const draft = (name = 'hall', extra = {}) => ({ format: 'home-studio-automation', version: 1, name, title: 'Hall light', trigger: [{ motion: 'ground/hall' }], conditions: [], actions: [{ turn_on: 'hall_lamp' }], names: { 'ground/hall': 'Hall', hall_lamp: 'Ceiling lamp' }, ...extra });

describe('automation draft routes', () => {
  test('a saved draft is the file the CLI reads, and the CLI’s is listed; the house file is untouched and nothing is served', async () => {
    const before = readFileSync(join(house, 'house.yaml'), 'utf8');
    const r = await send('PUT', { draft: draft(), base: null });
    expect(r.status).toBe(200);
    expect((await r.json()).drafts.map((d: any) => d.name)).toEqual(['hall']);
    const l = loadFor(join(house, 'house.yaml'));
    expect(listDrafts(l)).toEqual([expect.objectContaining({ name: 'hall', title: 'Hall light', ok: true })]);
    saveDraft(l, { trigger: [{ motion: 'Hall' }], actions: [{ turn_off: 'Kitchen' }] }, 'from-cli');
    const list = (await (await fetch(`${url}/api/automations?house=villa`)).json()).drafts;
    expect(list.map((d: any) => d.name)).toEqual(['from-cli', 'hall']);
    expect(list[1].text).toBe(readFileSync(join(house, 'house.automations/hall.yaml'), 'utf8'));
    expect(readFileSync(join(house, 'house.yaml'), 'utf8')).toBe(before);
    expect((await fetch(`${url}/examples/villa/house.automations/hall.yaml`)).status).toBe(404);
  });

  test('a write over something else, a bad draft and a bad name are refused', async () => {
    const text = readFileSync(join(house, 'house.automations/hall.yaml'), 'utf8');
    expect((await send('PUT', { draft: draft(), base: null })).status).toBe(409);
    expect((await send('PUT', { draft: draft(), base: 'older' })).status).toBe(409);
    expect((await send('DELETE', { name: 'hall', base: 'older' })).status).toBe(409);
    expect((await send('PUT', { draft: draft('hall', { actions: [{ notify: 'x' }] }), base: text })).status).toBe(422);
    expect((await send('PUT', { draft: draft('../out'), base: null })).status).toBe(422);
    expect((await send('DELETE', { name: '../house', base: '' })).status).toBe(400);
    expect(readFileSync(join(house, 'house.automations/hall.yaml'), 'utf8')).toBe(text);
    expect((await send('PUT', { draft: draft('hall', { title: 'New' }), base: text })).status).toBe(200);
    const now = readFileSync(join(house, 'house.automations/hall.yaml'), 'utf8');
    expect(now).toContain('title: New');
    expect((await send('DELETE', { name: 'hall', base: now })).status).toBe(200);
    expect(existsSync(join(house, 'house.automations/hall.yaml'))).toBe(false);
  });

  test('only the editor on this computer, only houses served, only in development, never through a link', async () => {
    expect((await send('PUT', { draft: draft(), base: null }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await send('PUT', { draft: draft(), base: null }, {}, 'other')).status).toBe(404);
    expect((await send('POST', {})).status).toBe(405);
    const linked = join(dir, 'linked'), out = join(dir, 'outside');
    mkdirSync(linked); mkdirSync(out); writeFileSync(join(linked, 'house.yaml'), readFileSync(join(house, 'house.yaml')));
    symlinkSync(out, join(linked, 'house.automations'));
    const s = serveEditor(() => new Map([['linked', linked]]), 0, true, undefined, false), prod = serveEditor(() => new Map([['villa', house]]), 0, false);
    try {
      const o = s.url.origin;
      expect((await fetch(`${o}/api/automations?house=linked`)).status).toBe(403);
      expect((await fetch(`${o}/api/automations?house=linked`, { method: 'PUT', headers: { origin: o, 'content-type': 'application/json' }, body: JSON.stringify({ draft: draft(), base: null }) })).status).toBe(403);
      expect((await fetch(`${prod.url.origin}/api/automations?house=villa`)).status).toBe(404);
    } finally { await s.stop(true); await prod.stop(true); }
  });

  test('Home Assistant is configured, and none of this reached it', () => {
    expect(ha.sockets).toBe(0);
    expect(ha.calls).toEqual([]);
  });
});
