// The editor chat's HTTP routes (#274) on the development server, with the fake provider: who may ask, the NDJSON
// stream, Stop, forgetting and server stop. Never the real model.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { serveEditor } from '../src/app/server.ts';
import { createAgentApi, isLoopbackAddress, refuse } from '../src/app/agent-api.ts';
import { createFakeProvider } from '../src/agent/fake.ts';
import type { AgentEvent } from '../src/agent/protocol.ts';

const DRAFT = readFileSync(resolve(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
let server: ReturnType<typeof serveEditor>, url: string, host: string;
beforeAll(() => {
  server = serveEditor(() => new Map(), 0, true, undefined, false, { agent: { fake: true, claude: { bin: '/nonexistent/claude' } } });
  url = server.url.href.replace(/\/$/, '');
  host = server.url.host;
});
afterAll(() => server.stop(true));

const headers = (o: Record<string, string> = {}) => ({ 'content-type': 'application/json', origin: `http://${host}`, ...o });
const body = (o: object = {}) => JSON.stringify({ provider: 'fake', conversation: 'api-conv-1', message: 'hello', draft: { text: DRAFT }, ...o });
const post = (o: object = {}, h: Record<string, string> = {}, signal?: AbortSignal) => fetch(`${url}/api/agent/chat`, { method: 'POST', headers: headers(h), body: body(o), signal });
/** this test process's conversation folders */
const mine = () => readdirSync(tmpdir()).filter((n) => n.startsWith(`home-studio-chat-${process.pid}-`));
const events = async (r: Response): Promise<AgentEvent[]> => (await r.text()).trim().split('\n').map((l) => JSON.parse(l));

describe('who may ask', () => {
  test('GET lists the providers', async () => {
    const r = await fetch(`${url}/api/agent`);
    expect(r.status).toBe(200);
    const info = await r.json();
    expect(info.providers.map((p: any) => [p.id, p.available])).toEqual([['claude', false], ['fake', true]]);
    expect((await (await fetch(`${url}/api/features`)).json()).agent).toBe(true);
  });
  test('cross-site, rebinding, other content types and other methods are refused', async () => {
    expect((await post({}, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post({}, { origin: '' })).status).toBe(403);
    const noOrigin = await fetch(`${url}/api/agent/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body() });
    expect(noOrigin.status).toBe(403);
    expect((await post({}, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({}, { host: 'evil.example', origin: 'http://evil.example' })).status).toBe(403);   // DNS rebinding
    expect((await fetch(`${url}/api/agent`, { headers: { host: 'evil.example' } })).status).toBe(403);
    expect((await post({}, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await fetch(`${url}/api/agent/chat`, { method: 'PUT', headers: headers(), body: body() })).status).toBe(405);
    const bad = await post({ message: '' });
    expect(bad.status).toBe(400);
    expect((await events(bad))[0]).toMatchObject({ type: 'error', code: 'invalid_input' });
    expect((await post({ provider: 'claude' })).status).toBe(200);   // known, but not installed: said in the stream
  });
  test('refuse: peer address, host and origin', () => {
    const peer = (address: string) => ({ requestIP: () => ({ address }), port: 5173 });
    const r = (h: Record<string, string>, method = 'POST') => new Request('http://127.0.0.1:5173/api/agent/chat', { method, headers: h });
    const same = { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' };
    expect(refuse(r(same), peer('127.0.0.1'))).toBeNull();
    expect(refuse(r({ host: 'localhost:5173', origin: 'http://localhost:5173' }), peer('::1'))).toBeNull();
    expect(refuse(r(same), peer('192.168.1.20'))).not.toBeNull();
    expect(refuse(r(same), undefined)).not.toBeNull();
    expect(refuse(r({ host: '127.0.0.1:9999', origin: 'http://127.0.0.1:9999' }), peer('127.0.0.1'))).not.toBeNull();
    expect(refuse(r({ host: 'attacker.example:5173', origin: 'http://attacker.example:5173' }), peer('127.0.0.1'))).not.toBeNull();
    expect(refuse(r({ host: '127.0.0.1:5173' }, 'GET'), peer('127.0.0.1'))).toBeNull();
    expect(refuse(r({ host: '127.0.0.1:5173' }, 'DELETE'), peer('127.0.0.1'))).not.toBeNull();
    expect(['127.0.0.1', '127.8.0.1', '::1', '::ffff:127.0.0.1', '[::1]'].every(isLoopbackAddress)).toBe(true);
    expect(['0.0.0.0', '10.0.0.1', '::', 'localhost.evil', ''].some(isLoopbackAddress)).toBe(false);
  });
  test('off when the server listens beyond this computer', async () => {
    const api = createAgentApi({ host: '0.0.0.0', providers: [createFakeProvider()] });
    const peer = { requestIP: () => ({ address: '127.0.0.1' }), port: 5173 };
    const h = { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' };
    const info = await (await api.handle(new Request('http://127.0.0.1:5173/api/agent', { headers: h }), peer)).json();
    expect(info.providers[0].available).toBe(false);
    expect((await api.handle(new Request('http://127.0.0.1:5173/api/agent/chat', { method: 'POST', headers: h, body: body() }), peer)).status).toBe(403);
    await api.close();
  });
});

describe('turns', () => {
  test('a turn streams NDJSON events; DELETE forgets the conversation and its folder', async () => {
    const r = await post({ message: 'propose a change' });
    expect(r.headers.get('content-type')).toStartWith('application/x-ndjson');
    const ev = await events(r);
    expect(ev.map((e) => e.type)).toEqual(['start', 'text', 'tool', 'text', 'text', 'tool', 'proposal', 'text', 'done']);
    expect(mine().length).toBe(1);
    const del = await fetch(`${url}/api/agent/chat?conversation=api-conv-1`, { method: 'DELETE', headers: { origin: `http://${host}` } });
    expect(await del.json()).toEqual({ forgotten: true });
    expect(mine()).toEqual([]);
    expect((await fetch(`${url}/api/agent/chat?conversation=../x`, { method: 'DELETE', headers: { origin: `http://${host}` } })).status).toBe(400);
  });

  test('Stop: aborting the request ends the turn and frees the conversation', async () => {
    const stop = new AbortController();
    const r = await post({ conversation: 'api-conv-slow', message: 'slow' }, {}, stop.signal);
    const reader = r.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(JSON.parse(first.split('\n')[0]!).type).toBe('start');
    stop.abort();
    await reader.cancel().catch(() => {});
    let next: Response | undefined;
    for (let i = 0; i < 100; i++) {
      next = await post({ conversation: 'api-conv-slow', message: 'hello' });
      if (next.status !== 409) break;
      await next.text();
      await Bun.sleep(50);
    }
    expect(next!.status).toBe(200);
    expect((await events(next!)).at(-1)?.type).toBe('done');
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('stopping the server removes the conversations\' folders', async () => {
    const s2 = serveEditor(() => new Map(), 0, true, undefined, false, { agent: { fake: true, claude: { bin: '/nonexistent/claude' } } });
    const h = { 'content-type': 'application/json', origin: `http://${s2.url.host}` };
    const ev = await events(await fetch(`${s2.url.href}api/agent/chat`, { method: 'POST', headers: h, body: body({ conversation: 'api-conv-stop' }) }));
    expect(ev.at(-1)?.type).toBe('done');
    expect(mine().length).toBeGreaterThan(0);
    await s2.stop(true);
    await server.stop(true);
    expect(mine()).toEqual([]);
    server = serveEditor(() => new Map(), 0, true, undefined, false, { agent: { fake: true, claude: { bin: '/nonexistent/claude' } } });
  });
});
