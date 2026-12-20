import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveEditor } from '../src/app/server.ts';

const dir = mkdtempSync(join(tmpdir(), 'tasks-api-'));
writeFileSync(join(dir, 'secret.txt'), 'x');
const server = serveEditor(() => new Map(), 0, true, join(dir, 'tasks'));
const prod = serveEditor(() => new Map(), 0, false, join(dir, 'tasks'));
afterAll(() => { server.stop(true); prod.stop(true); rmSync(dir, { recursive: true, force: true }); });

const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]).toString('base64');
const origin = `http://${server.hostname}:${server.port}`;
const post = (path: string, body: unknown, headers: Record<string, string> = { origin }, method = 'POST') =>
  fetch(origin + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('create with screenshot, list, get, patch', async () => {
  const r = await post('/api/tasks', { title: 'Wall bug', body: 'text', labels: ['bug'], context: { house: 'h', view: 'plan' }, screenshot: PNG });
  expect(r.status).toBe(201);
  const t = await r.json() as any;
  expect(t.id).toBe(1);
  expect(t.attachments).toEqual(['files/1-1.png']);
  expect(existsSync(join(dir, 'tasks/files/1-1.png'))).toBe(true);
  expect((await fetch(`${origin}/api/tasks/files/1-1.png`)).headers.get('content-type')).toBe('image/png');
  expect(((await (await fetch(`${origin}/api/tasks?status=open&label=bug`)).json()) as any[]).length).toBe(1);
  expect(((await (await fetch(`${origin}/api/tasks?status=done`)).json()) as any[]).length).toBe(0);
  const p = await (await post('/api/tasks/1', { status: 'done', note: 'ok' }, { origin }, 'PATCH')).json() as any;
  expect(p.status).toBe('done');
  expect(p.log.at(-1).text).toBe('ok');
  expect((await fetch(`${origin}/api/tasks/1`)).status).toBe(200);
  expect((await fetch(`${origin}/api/tasks/9`)).status).toBe(404);
});

test('validation', async () => {
  expect((await post('/api/tasks', { title: '' })).status).toBe(400);
  expect((await post('/api/tasks', { title: 'x', screenshot: 'data:image/png;base64,AAAA' })).status).toBe(400);
  expect((await post('/api/tasks', { title: 'x', screenshot: 'http://evil/x.png' })).status).toBe(400);
  expect((await post('/api/tasks', { title: 'x'.repeat(500) })).status).toBe(400);
  expect((await post('/api/tasks/1', { status: 'nope' }, { origin }, 'PATCH')).status).toBe(400);
  expect((await post('/api/tasks/1', { file: 'x' }, { origin }, 'PATCH')).status).toBe(400);
  expect((await fetch(`${origin}/api/tasks`, { method: 'POST', headers: { origin, 'content-type': 'text/plain' }, body: '{}' })).status).toBe(415);
});

test('same-origin localhost only', async () => {
  expect((await post('/api/tasks', { title: 'x' }, { origin: 'http://evil.example' })).status).toBe(403);
  expect((await post('/api/tasks', { title: 'x' }, {})).status).toBe(403);                                  // no Origin
  expect((await post('/api/tasks', { title: 'x' }, { origin, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  expect((await fetch(`${origin}/api/tasks`, { headers: { origin: 'http://evil.example' } })).status).toBe(403);
  expect((await fetch(`${origin}/api/tasks`, { headers: { host: 'evil.example' } })).status).toBe(403);   // DNS rebinding
});

test('paths cannot escape tasks/', async () => {
  for (const p of ['/api/tasks/files/../../secret.txt', '/api/tasks/files/%2e%2e%2fsecret.txt', '/api/tasks/files/1-1.png/../../x', '/api/tasks/..%2fsecret.txt', '/api/tasks/files/secret.txt', '/api/tasks/1.5', '/api/tasks/-1'])
    expect([404, 400]).toContain((await fetch(origin + p)).status);
  expect(readdirSync(join(dir, 'tasks')).every((n) => !n.includes('secret'))).toBe(true);
});

test('no task routes in a production run', async () => {
  const r = await fetch(`http://${prod.hostname}:${prod.port}/api/tasks`);
  expect(r.status).toBe(404);
});
