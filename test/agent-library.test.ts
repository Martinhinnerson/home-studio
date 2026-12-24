// The person's own library of pieces (#418): saving, listing and removing entries in the config folder, and who may.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveEditor } from '../src/app/server.ts';
import { EXAMPLE } from '../src/agent/tasks/furniture.ts';

let dir: string, server: ReturnType<typeof serveEditor>, url: string, host: string, before: string | undefined;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hs-library-'));
  before = process.env.HOME_STUDIO_CONFIG;
  process.env.HOME_STUDIO_CONFIG = dir;
  // no AI at all: the library works without one
  server = serveEditor(() => new Map(), 0, true, undefined, false, { agent: { providers: [] } });
  url = server.url.href.replace(/\/$/, ''); host = server.url.host;
});
afterAll(async () => {
  server.stop(true);
  if (before === undefined) delete process.env.HOME_STUDIO_CONFIG; else process.env.HOME_STUDIO_CONFIG = before;
  await rm(dir, { recursive: true, force: true });
});

const entry = { spec: EXAMPLE, made: '2026-12-24T10:00:00Z', by: 'ai' as const };
const headers = () => ({ 'content-type': 'application/json', origin: `http://${host}` });
const put = (id: string, body: unknown = entry, h: Record<string, string> = {}) =>
  fetch(`${url}/api/library/models/${id}`, { method: 'PUT', headers: { ...headers(), ...h }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const list = async () => (await fetch(`${url}/api/library/models`)).json();

describe('the library', () => {
  test('put, list, delete; written whole, under its id', async () => {
    expect((await (await fetch(`${url}/api/features`)).json()).library).toBe(true);
    expect(await list()).toEqual({ models: [], warnings: [] });
    const r = await put('oak-chair');
    expect([r.status, await r.json()]).toEqual([200, { id: 'oak-chair', ...entry }]);
    expect(readdirSync(join(dir, 'library'))).toEqual(['oak-chair.json']);
    expect(JSON.parse(readFileSync(join(dir, 'library', 'oak-chair.json'), 'utf8'))).toEqual(entry);
    expect((await list()).models).toEqual([{ id: 'oak-chair', ...entry }]);
    const del = () => fetch(`${url}/api/library/models/oak-chair`, { method: 'DELETE', headers: headers() });
    expect(await (await del()).json()).toEqual({ deleted: true });
    expect(await (await del()).json()).toEqual({ deleted: false });
    expect((await list()).models).toEqual([]);
  });
  test('bad entries, ids and requests are refused and write nothing', async () => {
    for (const [body, status] of [[{ ...entry, spec: { name: 'x' } }, 422], [{ ...entry, made: 'soon' }, 422], [{ ...entry, id: 'x' }, 422], [{ spec: EXAMPLE }, 422], ['{', 400], ['x'.repeat(300_000), 413]] as const) {
      expect((await put('a', body)).status).toBe(status);
    }
    for (const id of ['A', '-a', 'a.json', '..%2Fa', 'a%00', 'x'.repeat(49), 'a/b']) expect((await put(id)).status).toBe(400);
    expect((await put('a', entry, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await put('a', entry, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await put('a', entry, { host: 'evil.example', origin: 'http://evil.example' })).status).toBe(403);
    expect((await fetch(`${url}/api/library/models`, { headers: { host: 'evil.example' } })).status).toBe(403);
    expect((await fetch(`${url}/api/library/models/a`, { method: 'DELETE' })).status).toBe(403);
    expect(existsSync(join(dir, 'library', 'a.json'))).toBe(false);
  });
  test('a broken file is skipped and named', async () => {
    await put('good');
    await writeFile(join(dir, 'library', 'broken.json'), '{nope');
    await writeFile(join(dir, 'library', 'wrong.json'), '{"spec":{}}');
    await writeFile(join(dir, 'secret'), JSON.stringify(entry));
    await symlink(join(dir, 'secret'), join(dir, 'library', 'linked.json'));
    const got = await list();
    expect(got.models.map((m: any) => m.id)).toEqual(['good']);
    expect(got.warnings.map((w: any) => w.file)).toEqual(['broken.json', 'linked.json', 'wrong.json']);
  });
});
