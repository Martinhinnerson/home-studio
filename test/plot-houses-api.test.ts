// My houses (#748): the files kept in the config folder, and what is refused.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMyHousesFrom } from '../src/app/houses-api.ts';
import { serveEditor } from '../src/app/server.ts';

const temp = mkdtempSync(join(tmpdir(), 'hs-my-houses-'));
const before = process.env.HOME_STUDIO_CONFIG;
process.env.HOME_STUDIO_CONFIG = temp;
const server = serveEditor(() => new Map(), 0, true, undefined, false);
afterAll(() => {
  server.stop(true);
  if (before === undefined) delete process.env.HOME_STUDIO_CONFIG; else process.env.HOME_STUDIO_CONFIG = before;
  rmSync(temp, { recursive: true, force: true });
});

const text = readFileSync(join(import.meta.dir, 'fixtures/plot-houses/house.yaml'), 'utf8');
const call = (path: string, method = 'GET', body?: unknown) => fetch(new URL(`/api/library/houses${path}`, server.url), { method, headers: { origin: server.url.origin }, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: server.url.origin } }) });

test('a house is saved, listed and removed; nothing else gets in', async () => {
  const made = new Date().toISOString();
  expect(await (await call('')).json()).toEqual({ houses: [], warnings: [] });
  expect((await call('/cabin', 'PUT', { name: 'Cabin', made, text })).status).toBe(200);
  expect((await (await call('')).json()).houses.map((h: { id: string; name: string }) => [h.id, h.name])).toEqual([['cabin', 'Cabin']]);
  expect((await call('/bad', 'PUT', { name: 'x', made, text: 'not: a house' })).status).toBe(422);
  expect((await call('/..%2Fx', 'PUT', { name: 'x', made, text })).status).toBe(400);
  writeFileSync(join(temp, 'houses', 'broken.json'), '{');
  expect(loadMyHousesFrom({ dir: join(temp, 'houses') }).warnings.map((w) => w.file)).toEqual(['broken.json']);
  expect(await (await call('/cabin', 'DELETE')).json()).toEqual({ deleted: true });
  expect(readdirSync(join(temp, 'houses'))).toEqual(['broken.json']);
});
