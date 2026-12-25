// #396: the editor's Wishes list shows the open items of one Home Assistant to-do list, read only: the server calls
// todo.get_items for the chosen list and nothing else, the choice is kept with the settings and not in the house, the
// token stays on the server, and a missing, unreachable or emptied Home Assistant is an ordinary answer.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { FAKE_TOKEN, startFakeHa } from './ha-fake.ts';

const config = mkdtempSync(join(tmpdir(), 'hs-todo-config-')), house = mkdtempSync(join(tmpdir(), 'hs-todo-house-'));
writeFileSync(join(house, 'house.yaml'), 'house: Demo\nfloors: []\n');
const item = (uid: string, summary: string, more: object = {}) => ({ uid, summary, status: 'needs_action', ...more });
const fake = startFakeHa(FAKE_TOKEN, { todo: {
  'todo.house': { name: 'House wishes', items: [
    item('u1', 'A black front door', { description: 'el=door:front floor=ground at=1,2,1 cam=secret-view\nAgent: with glass?', due: '2026-12-31' }),
    item('u2', 'Added in the list'), item('u3', 'Already done', { status: 'completed' }),
  ] },
  'todo.shopping': { name: 'Shopping', items: [item('s1', 'Milk')] },
} });
afterAll(() => { fake.stop(); rmSync(config, { recursive: true, force: true }); rmSync(house, { recursive: true, force: true }); });

const env = { HA_URL: fake.url, HA_TOKEN: FAKE_TOKEN };
const make = (e: Record<string, string> = env) => createHaApi({ dir: config, env: e, timeoutMs: 1000, houseDir: (n) => (n === 'demo' ? house : undefined) });
const texts: string[] = [];
async function ask(api: ReturnType<typeof make>, list?: string, headers: Record<string, string> = {}, name = 'demo') {
  const own = { host: 'localhost:1', origin: 'http://localhost:1' };
  const r = await api.handle(new Request(`http://localhost:1/api/ha/wishes?house=${name}`, list === undefined ? { headers: { ...own, ...headers } }
    : { method: 'POST', headers: { ...own, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ house: name, list }) }));
  const text = await r.text();
  texts.push(text);
  return { status: r.status, cache: r.headers.get('cache-control'), data: JSON.parse(text) };
}

test('the chosen list is read with todo.get_items and nothing else is called', async () => {
  const api = make();
  const first = await ask(api);
  expect(first.data).toEqual({ lists: [{ id: 'todo.house', name: 'House wishes' }, { id: 'todo.shopping', name: 'Shopping' }], list: null, notes: [] });
  expect(first.cache).toBe('no-store');
  expect(fake.rest).toEqual([]);                        // nothing chosen: no service at all

  const chosen = await ask(api, 'todo.house');
  expect(chosen.data.list).toBe('todo.house');
  expect(chosen.data.notes).toEqual([
    { uid: 'u1', summary: 'A black front door', replies: ['Agent: with glass?'], meta: { el: 'door:front', floor: 'ground', at: '1,2,1' } },
    { uid: 'u2', summary: 'Added in the list', replies: [], meta: {} },
  ]);
  await ask(api);
  expect(fake.rest).toEqual(Array(2).fill({ path: '/api/services/todo/get_items?return_response', authorized: true,
    body: { entity_id: 'todo.house', status: ['needs_action'] } }));
  expect([...new Set(fake.received.map((m) => m.type))].sort()).toEqual(['auth', 'get_states']);
  expect(fake.calls).toEqual([]);
  expect(texts.join('')).not.toContain(FAKE_TOKEN);

  // remembered with the Home Assistant settings, readable by this user only; nothing in the house's folder
  const [file] = readdirSync(join(config, 'wish-lists'));
  expect(JSON.parse(readFileSync(join(config, 'wish-lists', file!), 'utf8'))).toEqual({ version: 1, list: 'todo.house' });
  expect(statSync(join(config, 'wish-lists', file!)).mode & 0o777).toBe(0o600);
  expect(readdirSync(house)).toEqual(['house.yaml']);
  expect((await ask(make(), undefined)).data.list).toBe('todo.house');
  api.close();
});

test('only a to-do list, only this computer\'s editor, only a served house', async () => {
  const api = make(), before = fake.rest.length;
  expect((await ask(api, 'light.hall')).status).toBe(400);
  expect((await ask(api, 'todo.house', { origin: 'http://elsewhere.example' })).status).toBe(403);
  expect((await ask(api, undefined, { host: 'elsewhere.example' })).status).toBe(403);
  expect((await ask(api, undefined, {}, 'other')).status).toBe(404);
  expect((await api.handle(new Request('http://localhost:1/api/ha/wishes?house=demo', { method: 'DELETE', headers: { host: 'localhost:1', origin: 'http://localhost:1', 'content-type': 'application/json' } }))).status).toBe(405);
  expect(fake.rest.length).toBe(before);
  api.close();
});

test('a list that is gone, no lists, no Home Assistant, a refused token: ordinary answers, without the token', async () => {
  const api = make();
  await ask(api, 'todo.house');
  const list = fake.todo['todo.house']!, before = fake.rest.length;
  delete fake.todo['todo.house'];
  expect((await ask(api)).data).toEqual({ lists: [{ id: 'todo.shopping', name: 'Shopping' }], list: null, gone: 'todo.house', notes: [] });
  const shopping = fake.todo['todo.shopping']!;
  delete fake.todo['todo.shopping'];
  expect((await ask(api)).data).toEqual({ lists: [], list: null, gone: 'todo.house', notes: [] });
  expect(fake.rest.length).toBe(before);
  fake.todo['todo.house'] = list; fake.todo['todo.shopping'] = shopping;
  expect((await ask(api, '')).data.list).toBeNull();      // "None" forgets the choice
  expect(readdirSync(join(config, 'wish-lists'))).toEqual([]);

  expect(await ask(make({}))).toMatchObject({ status: 200, data: { problem: 'not-configured' } });
  expect(await ask(make({ HA_URL: fake.url, HA_TOKEN: 'wrong-token-value' }))).toMatchObject({ status: 200, data: { problem: 'auth' } });
  expect(await ask(make({ HA_URL: 'http://127.0.0.1:1', HA_TOKEN: FAKE_TOKEN }))).toMatchObject({ status: 200, data: { problem: 'unreachable' } });
  expect(texts.join('')).not.toContain(FAKE_TOKEN);
  expect(texts.join('')).not.toContain('wrong-token-value');
  api.close();
});
