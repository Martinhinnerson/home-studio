// #420: the placement guide's skip list over HTTP: same-origin loopback only, houses by name, remembered in the
// project's own state file. No Home Assistant is involved.
import { afterAll, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveEditor } from '../src/app/server.ts';
import { readPlacementState } from '../src/io/placement-state.ts';

const dir = mkdtempSync(join(tmpdir(), 'hs-place-api-'));
copyFileSync(join(import.meta.dir, 'fixtures/place-guide/house.yaml'), join(dir, 'house.yaml'));
const houses = () => new Map([['home', dir]]);
const server = serveEditor(houses, 0, true, undefined, false, { agent: { codex: false, claude: { bin: '/nonexistent/claude' } } });
const prod = serveEditor(houses, 0, false);
afterAll(() => { server.stop(true); prod.stop(true); rmSync(dir, { recursive: true, force: true }); });

const origin = server.url.origin;
const call = (path: string, init: RequestInit = {}) => fetch(new URL(path, server.url), init);
const skip = (body: unknown, headers: Record<string, string> = { origin, 'content-type': 'application/json' }, house = 'home') =>
  call(`/api/place-guide/skip?house=${house}`, { method: 'POST', headers, body: JSON.stringify(body) });

test('skip and bring back are kept for the house', async () => {
  expect(await (await call('/api/place-guide/state?house=home')).json()).toEqual({ skipped: [] });
  expect(await (await skip({ ids: ['d1', 'd4'], skip: true })).json()).toEqual({ skipped: ['d1', 'd4'] });
  expect(await (await skip({ ids: ['d1'], skip: false })).json()).toEqual({ skipped: ['d4'] });
  expect(readPlacementState(dir).skipped).toEqual(['d4']);
});

test('only this page on this computer, only known houses, only well-formed requests', async () => {
  const json = { 'content-type': 'application/json' };
  expect((await skip({ ids: ['x'], skip: true }, json)).status).toBe(403);                                   // no Origin
  expect((await skip({ ids: ['x'], skip: true }, { ...json, origin: 'http://evil.example' })).status).toBe(403);
  expect((await call('/api/place-guide/state?house=home', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
  expect((await call('/api/place-guide/state?house=home', { headers: { host: 'evil.example' } })).status).toBe(403);
  expect((await skip({ ids: ['x'], skip: true }, { origin, 'content-type': 'text/plain' })).status).toBe(415);
  for (const name of ['nope', encodeURIComponent(dir), '../home', '']) expect((await call(`/api/place-guide/state?house=${name}`)).status).toBe(404);
  for (const bad of [{}, { ids: [], skip: true }, { ids: [1], skip: true }, { ids: ['a'] }]) expect((await skip(bad)).status).toBe(400);
  expect((await call('/api/place-guide/skip?house=home')).status).toBe(405);
  expect((await fetch(new URL('/api/place-guide/state?house=home', prod.url))).status).toBe(404);
  expect(readPlacementState(dir).skipped).toEqual(['d4']);
  expect(existsSync(join(dir, 'house.placement.json'))).toBe(true);
});
