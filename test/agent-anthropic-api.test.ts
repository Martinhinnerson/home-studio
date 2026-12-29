// The Anthropic API provider (#274) against a fake fetch and a fake tool host: streaming, a tool call, errors, Stop,
// DELETE, a broken connection, usage and cost, and that the key goes nowhere but the x-api-key header. One test starts
// the real home-studio MCP server (no network). The real API is never called.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { addUsage, createAnthropicApiProvider, DEFAULT_MODEL, echoed, sse, startMcpTools, toolEnv, usageOf, type AnthropicApiOptions, type ToolHost } from '../src/agent/anthropic-api.ts';
import { AgentSessions } from '../src/agent/sessions.ts';
import { createAgentApi } from '../src/app/agent-api.ts';
import type { AgentEvent, ChatRequest } from '../src/agent/protocol.ts';
import type { ProviderEvent } from '../src/agent/provider.ts';

const DRAFT = readFileSync(resolve(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const KEY = 'sk-ant-test-not-a-real-key-0123456789';
let base: string;
const made: AgentSessions[] = [];
beforeAll(async () => { base = await mkdtemp(join(tmpdir(), 'hs-api-')); });
afterAll(async () => {
  await Promise.all(made.map((s) => s.close()));
  await rm(base, { recursive: true, force: true });
});

// --- a fake Messages API ---
type Ev = Record<string, unknown> & { type: string };
const frame = (e: Ev) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
/** An answer as the API streams it: text pieces and tool calls, then the stop reason. */
function answer(parts: ({ text: string } | { tool: string; input: object; id?: string })[], stop = 'end_turn', usage = { input_tokens: 1000, output_tokens: 50 }, model = DEFAULT_MODEL): Ev[] {
  const out: Ev[] = [{ type: 'message_start', message: { id: 'msg_1', model, usage: { input_tokens: usage.input_tokens, output_tokens: 1 } } }];
  parts.forEach((p, index) => {
    if ('text' in p) {
      out.push({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      for (const piece of p.text.match(/.{1,6}/gs) ?? []) out.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
    } else {
      out.push({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: p.id ?? `toolu_${index}`, name: p.tool, input: {} } });
      const json = JSON.stringify(p.input);
      out.push({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: json.slice(0, 5) } });
      out.push({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: json.slice(5) } });
    }
    out.push({ type: 'content_block_stop', index });
  });
  out.push({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: usage.output_tokens } }, { type: 'message_stop' });
  return out;
}
interface Sent { url: string; headers: Record<string, string>; body: any }
/** A fetch that answers each request with the next script; `hang` keeps the stream open until aborted. */
function fakeFetch(scripts: (Ev[] | { status: number; body: string } | { events: Ev[]; hang?: boolean; cut?: boolean })[]) {
  const sent: Sent[] = [];
  const fn = async (url: string, init: RequestInit): Promise<Response> => {
    const signal = init.signal!;
    if (signal.aborted) throw signal.reason;
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const s = scripts.shift();
    if (!s) throw new Error('no more answers');
    if ('status' in s) return new Response(s.body, { status: s.status, headers: { 'content-type': 'application/json' } });
    const { events, hang, cut } = Array.isArray(s) ? { events: s } : s;
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(c) {
        for (const e of events) c.enqueue(enc.encode(frame(e)));
        if (cut) return c.error(new TypeError('socket closed'));
        if (!hang) return c.close();
        signal.addEventListener('abort', () => c.error(signal.reason), { once: true });
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  return { fn, sent };
}
/** A tool host with one tool, `inspect`, that records its calls. */
function fakeTools(log: { name: string; input: object }[] = [], closed = { n: 0 }) {
  return async (): Promise<ToolHost> => ({
    tools: [{ name: 'inspect', description: 'House summary', input_schema: { type: 'object', properties: {} }, eager_input_streaming: true }],
    async call(name, input) { log.push({ name, input }); return { content: [{ type: 'text', text: 'revision abc, 2 floors' }], isError: false }; },
    async close() { closed.n++; },
  });
}
const provider = (o: AnthropicApiOptions) => createAnthropicApiProvider({ apiKey: KEY, tools: fakeTools(), ...o });
async function folder() {
  const f = await mkdtemp(join(base, 'conv-'));
  await mkdir(join(f, 'house'));
  await writeFile(join(f, 'house', 'house.yaml'), DRAFT);
  return f;
}
async function turn(p: ReturnType<typeof provider>, o: { folder?: string; resume?: string; signal?: AbortSignal; prompt?: string } = {}) {
  const events: ProviderEvent[] = [];
  const f = o.folder ?? await folder();
  const result = await p.turn({ folder: f, house: join(f, 'house', 'house.yaml'), revision: 'r1', prompt: o.prompt ?? 'How many floors?', message: 'How many floors?',
    resume: o.resume, signal: o.signal ?? new AbortController().signal }, (e) => events.push(e));
  return { events, result, folder: f };
}
const textOf = (ev: { type: string; delta?: string }[]) => ev.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('');

describe('the Anthropic API provider', () => {
  test('streams text; the request has the model, the system prompt, the tools, the key only in its header', async () => {
    const f = fakeFetch([answer([{ text: 'The house has two floors.' }])]);
    const { events, result } = await turn(provider({ fetch: f.fn }));
    expect(textOf(events)).toBe('The house has two floors.');
    expect(events.filter((e) => e.type === 'text').length).toBeGreaterThan(1);
    const [s] = f.sent;
    expect(s!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(s!.headers['x-api-key']).toBe(KEY);
    expect(s!.headers['anthropic-version']).toBe('2026-10-21');
    expect(s!.body).toMatchObject({ model: 'claude-opus-5-6', stream: true, fallbacks: 'default', output_config: { effort: 'medium' }, cache_control: { type: 'ephemeral' } });
    expect(s!.body.tools.map((t: any) => t.name)).toEqual(['inspect']);
    expect(s!.body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'How many floors?' }] }]);
    expect(JSON.stringify(s!.body)).not.toContain(KEY);
    // 1000 in at $4/M + 50 out at $20/M
    expect(result.usage).toEqual({ inputTokens: 1000, outputTokens: 50, costUsd: 0.005 });
  });

  test('a tool call runs on the tool host and its result goes back; the conversation continues next turn', async () => {
    const calls: { name: string; input: object }[] = [], closed = { n: 0 };
    const f = fakeFetch([
      answer([{ text: 'Let me look. ' }, { tool: 'inspect', input: { kind: 'room' }, id: 'toolu_a' }], 'tool_use'),
      answer([{ text: 'Two floors.' }], 'end_turn', { input_tokens: 1200, output_tokens: 10 }),
      answer([{ text: 'Yes.' }]),
    ]);
    const p = provider({ fetch: f.fn, tools: fakeTools(calls, closed) });
    const first = await turn(p);
    expect(calls).toEqual([{ name: 'inspect', input: { kind: 'room' } }]);
    expect(first.events.map((e) => e.type).filter((t) => t !== 'text')).toEqual(['session', 'tool', 'tool_done', 'session']);
    expect(first.events.find((e) => e.type === 'tool')).toEqual({ type: 'tool', name: 'inspect', summary: 'Listing rooms' });
    expect(textOf(first.events)).toBe('Let me look. Two floors.');
    const second = f.sent[1]!.body.messages;
    expect(second[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Let me look. ' }, { type: 'tool_use', id: 'toolu_a', name: 'inspect', input: { kind: 'room' } }] });
    expect(second[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: [{ type: 'text', text: 'revision abc, 2 floors' }] }] });
    expect(first.result.usage).toEqual({ inputTokens: 2200, outputTokens: 60, costUsd: 0.01 });
    expect(closed.n).toBe(1);
    // the next message continues the same conversation
    await turn(p, { folder: first.folder, resume: first.result.session, prompt: 'Sure?' });
    expect(f.sent[2]!.body.messages.length).toBe(5);
    expect(f.sent[2]!.body.messages[4]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Sure?' }] });
  });

  test('a tool the host does not list is refused, not run', async () => {
    const calls: { name: string; input: object }[] = [];
    const f = fakeFetch([answer([{ tool: 'apply', input: { expect: 'x' } }], 'tool_use'), answer([{ text: 'I cannot.' }])]);
    await turn(provider({ fetch: f.fn, tools: fakeTools(calls) }));
    expect(calls).toEqual([]);
    expect(f.sent[1]!.body.messages[2].content[0]).toMatchObject({ type: 'tool_result', is_error: true, content: [{ type: 'text', text: "There is no tool 'apply'." }] });
  });

  test('API errors: a refused key makes it unavailable; the message never holds the key', async () => {
    const f = fakeFetch([{ status: 401, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` } }) }]);
    const err = await turn(provider({ fetch: f.fn })).catch((e) => e);
    expect(err.code).toBe('unavailable');
    expect(err.message).toContain('401');
    expect(err.message).not.toContain(KEY);
    const g = fakeFetch([{ status: 529, body: JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }) }]);
    expect(await turn(provider({ fetch: g.fn })).catch((e) => [e.code, e.message])).toEqual(['provider_failed', 'the Anthropic API answered 529: Overloaded']);
    const h = fakeFetch([[...answer([{ text: 'Hal' }]).slice(0, 3), { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]]);
    expect(await turn(provider({ fetch: h.fn })).catch((e) => e.message)).toBe('the Anthropic API: Overloaded');
    const r = fakeFetch([answer([], 'refusal')]);
    expect(await turn(provider({ fetch: r.fn })).catch((e) => e.message)).toBe('Claude declined to answer this message');
  });

  test('a broken or unfinished stream fails the turn', async () => {
    const cut = fakeFetch([{ events: answer([{ text: 'Half an answer' }]).slice(0, 3), cut: true }]);
    expect(await turn(provider({ fetch: cut.fn })).catch((e) => [e.code, e.message])).toEqual(['provider_failed', 'the connection to the Anthropic API broke before the answer was complete']);
    const ended = fakeFetch([answer([{ text: 'Half' }]).slice(0, 3)]);
    expect(await turn(provider({ fetch: ended.fn })).catch((e) => e.message)).toBe('the connection to the Anthropic API ended before the answer was complete');
  });

  test('Stop aborts the request and closes the tools; the message is kept for the next turn', async () => {
    const closed = { n: 0 };
    const f = fakeFetch([{ events: answer([{ text: 'Thinking about it' }]).slice(0, 3), hang: true }, answer([{ text: 'Done.' }])]);
    const p = provider({ fetch: f.fn, tools: fakeTools([], closed) });
    const stop = new AbortController();
    const events: ProviderEvent[] = [];
    const f0 = await folder();
    const running = p.turn({ folder: f0, house: join(f0, 'house', 'house.yaml'), revision: 'r1', prompt: 'first', message: 'first', signal: stop.signal }, (e) => {
      events.push(e);
      if (e.type === 'text') stop.abort(new Error('stopped'));
    });
    expect(await running.catch((e) => e.message)).toBe('stopped');
    expect(closed.n).toBe(1);
    const session = events.find((e) => e.type === 'session') as { session: string };
    await turn(p, { folder: f0, resume: session.session, prompt: 'second' });
    expect(f.sent[1]!.body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }] }]);
  });

  test('info: unavailable without a key; the destination names the API and the model, never the key', async () => {
    const off = await createAnthropicApiProvider({ apiKey: '' }).info();
    expect(off.available).toBe(false);
    expect(off.note).toContain('ANTHROPIC_API_KEY');
    const on = await createAnthropicApiProvider({ apiKey: KEY, model: 'claude-sonnet-5-5' }).info();
    expect(on).toMatchObject({ id: 'anthropic-api', available: true, photos: true, tasks: true });
    expect(on.destination).toContain('api.anthropic.com');
    expect(on.destination).toContain('claude-sonnet-5-5');
    expect(JSON.stringify(on)).not.toContain(KEY);
  });

  // Claude Opus 5.6 and Sonnet 5.6 refuse a request whose system, tools or earlier messages changed after a thinking
  // block was made, and Opus 5.6 is the default
  test('the next turn sends the system prompt, tools and earlier messages back unchanged, thinking included', async () => {
    const thought: Ev[] = [
      { type: 'message_start', message: { id: 'msg_0', model: DEFAULT_MODEL, usage: { input_tokens: 10 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-1' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_t', name: 'inspect', input: {} } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }, { type: 'message_stop' },
    ];
    const f = fakeFetch([thought, answer([{ text: 'Two.' }]), answer([{ text: 'Yes.' }])]);
    const p = provider({ fetch: f.fn });
    const first = await turn(p);
    await turn(p, { folder: first.folder, resume: first.result.session, prompt: 'Sure?' });
    const [a, b, c] = f.sent.map((s) => s.body);
    for (const next of [b, c]) { expect(next.system).toEqual(a.system); expect(next.tools).toEqual(a.tools); }
    expect(b.messages[1].content[0]).toEqual({ type: 'thinking', thinking: '', signature: 'sig-1' });
    expect(c.messages.slice(0, b.messages.length)).toEqual(b.messages);
  });

  test('a chosen older model is still used, with its own price', async () => {
    const before = process.env.HOME_STUDIO_ANTHROPIC_MODEL;
    process.env.HOME_STUDIO_ANTHROPIC_MODEL = 'claude-opus-4-8';
    try {
      const f = fakeFetch([answer([{ text: 'Hi.' }], 'end_turn', { input_tokens: 1000, output_tokens: 100 }, 'claude-opus-4-8')]);
      const { result } = await turn(provider({ fetch: f.fn }));
      expect(f.sent[0]!.body.model).toBe('claude-opus-4-8');
      expect(f.sent[0]!.body.fallbacks).toBeUndefined();
      expect(f.sent[0]!.headers['anthropic-beta']).toBeUndefined();
      expect(result.usage?.costUsd).toBe(0.0075);
    } finally {
      if (before === undefined) delete process.env.HOME_STUDIO_ANTHROPIC_MODEL; else process.env.HOME_STUDIO_ANTHROPIC_MODEL = before;
    }
  });

  test('server-side fallbacks are asked for only where the model takes them', async () => {
    for (const [model, takes] of [['claude-opus-5-6', true], ['claude-sonnet-5-6', true], ['claude-opus-5-5', true], ['claude-sonnet-5-5', true], ['claude-haiku-5-5', false]] as const) {
      const f = fakeFetch([answer([{ text: 'Hi.' }], 'end_turn', undefined, model)]);
      await turn(provider({ fetch: f.fn, model }));
      expect([model, f.sent[0]!.body.fallbacks, f.sent[0]!.headers['anthropic-beta']]).toEqual(takes ? [model, 'default', 'server-side-fallback-2026-07-01'] : [model, undefined, undefined]);
    }
  });

  test('a one-shot task has no tools; a tool call ends it', async () => {
    const f = fakeFetch([answer([{ text: '{"name":"Shelf"}' }]), answer([{ tool: 'inspect', input: {} }], 'tool_use')]);
    const p = provider({ fetch: f.fn });
    const f0 = await folder();
    const r = await p.task!({ folder: f0, systemPrompt: 'Answer JSON.', prompt: 'a shelf', signal: new AbortController().signal, kind: 'furniture', input: { text: 'a shelf' } as any });
    expect(r.text).toBe('{"name":"Shelf"}');
    expect(f.sent[0]!.body.tools).toBeUndefined();
    expect(f.sent[0]!.body.system).toEqual([{ type: 'text', text: 'Answer JSON.' }]);
    expect(await p.task!({ folder: f0, systemPrompt: 'x', prompt: 'y', signal: new AbortController().signal, kind: 'furniture', input: { text: 'y' } as any }).catch((e) => e.message))
      .toBe('the model asked for a tool where none is offered');
  });
});

describe('usage and cost', () => {
  test('cache reads and writes count as input at their own price; unknown models have no cost', () => {
    expect(usageOf('claude-opus-5-5', { input_tokens: 100, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 1000, output_tokens: 200 }))
      .toEqual({ inputTokens: 11_100, outputTokens: 200, costUsd: 0.0114 });
    expect(usageOf('claude-some-future-model', { input_tokens: 100, output_tokens: 10 })).toEqual({ inputTokens: 100, outputTokens: 10 });
    expect(addUsage({ inputTokens: 1, outputTokens: 1, costUsd: 1 }, { inputTokens: 1, outputTokens: 1 })).toEqual({ inputTokens: 2, outputTokens: 2 });
  });
  test('the 5.6 models have their own prices', () => {
    const u = { input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000, output_tokens: 1_000_000 };
    expect(DEFAULT_MODEL).toBe('claude-opus-5-6');
    expect(usageOf('claude-opus-5-6', u).costUsd).toBe(29.2);   // 4 + 0.20 + 5 + 20
    expect(usageOf('claude-sonnet-5-6', u).costUsd).toBe(14.6);   // 2 + 0.10 + 2.50 + 10
  });
  test('Haiku 5.5 costs more for a prompt over 100,000 tokens, cache reads and writes counted', () => {
    const cost = (input_tokens: number, cache_read_input_tokens: number, cache_creation_input_tokens: number) =>
      usageOf('claude-haiku-5-5', { input_tokens, cache_read_input_tokens, cache_creation_input_tokens, output_tokens: 10_000 }).costUsd;
    // exactly 100,000 is still short: 0.10, 0.01, 0.125 and 0.50 a million
    expect(cost(20_000, 70_000, 10_000)).toBe(0.00895);
    // one token more, most of it from the cache: every part at 0.50, 0.05, 0.625 and 2.50
    expect(cost(20_001, 70_000, 10_000)).toBe(0.044751);
    expect(cost(0, 0, 200_000)).toBe(0.15);
  });
  test('each request is priced by its own prompt, not by the turn\'s sum', () => {
    const one = usageOf('claude-haiku-5-5', { input_tokens: 60_000, output_tokens: 0 });
    expect(addUsage(one, one)).toEqual({ inputTokens: 120_000, outputTokens: 0, costUsd: 0.012 });
    expect(usageOf('claude-haiku-5-5', { input_tokens: 120_000, output_tokens: 0, iterations: [
      { model: 'claude-haiku-5-5', input_tokens: 60_000, output_tokens: 0 }, { model: 'claude-haiku-5-5', input_tokens: 60_000, output_tokens: 0 }] }).costUsd).toBe(0.012);
  });
  test('after a fallback each attempt is priced by its own model', () => {
    expect(usageOf('claude-opus-4-8', { input_tokens: 1000, output_tokens: 0, iterations: [
      { model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 100 }, { model: 'claude-opus-4-8', input_tokens: 1000, output_tokens: 0 }] }))
      .toEqual({ inputTokens: 2000, outputTokens: 100, costUsd: 0.011 });
  });
  test('after a mid-answer fallback, thinking and tool calls before it are not sent back', () => {
    const c = [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'Part' }, { type: 'tool_use', id: 'a', name: 'x', input: {} },
      { type: 'fallback', from: {}, to: {} }, { type: 'thinking', thinking: '', signature: 't' }, { type: 'text', text: 'Rest' }];
    expect(echoed(c).map((b) => b.type)).toEqual(['text', 'fallback', 'thinking', 'text']);
    expect(echoed(c.slice(0, 3))).toEqual(c.slice(0, 3));
  });
  test('server-sent events split across chunks', async () => {
    const enc = new TextEncoder(), text = 'event: a\ndata: {"x":1}\n\nevent: b\r\ndata: {"y":\r\n\r\n';
    const body = new ReadableStream<Uint8Array>({ start(c) { for (const ch of text) c.enqueue(enc.encode(ch)); c.close(); } });
    const got: { event: string; data: string }[] = [];
    for await (const e of sse(body)) got.push(e);
    expect(got).toEqual([{ event: 'a', data: '{"x":1}' }, { event: 'b', data: '{"y":' }]);
  });
  test('the tool server gets no Anthropic credential', () => {
    const env = toolEnv('/f', true, { PATH: '/bin', ANTHROPIC_API_KEY: KEY, HOME_STUDIO_ANTHROPIC_API_KEY: KEY, ANTHROPIC_AUTH_TOKEN: 'x' });
    expect(env).toEqual({ PATH: '/bin', HOME_STUDIO_CACHE: '/f/cache', HOME_STUDIO_PROPOSAL_RULES: 'photos' });
  });
});

describe('through the chat server', () => {
  const chat = (o: Partial<ChatRequest> = {}): ChatRequest => ({ provider: 'anthropic-api', conversation: 'api-conv-0001', message: 'hello', draft: { text: DRAFT }, ...o });
  test('a turn reports where it went, what was sent and its usage', async () => {
    const f = fakeFetch([answer([{ text: 'Hi.' }])]);
    const s = new AgentSessions({ providers: [provider({ fetch: f.fn })], root: base });
    made.push(s);
    const events: AgentEvent[] = [];
    await (await s.start(chat())).run((e) => events.push(e), new AbortController().signal);
    expect(events[0]).toMatchObject({ type: 'start', sent: { message: 5, draft: DRAFT.length } });
    expect(events.at(-1)).toEqual({ type: 'done', usage: { inputTokens: 1000, outputTokens: 50, costUsd: 0.005 } });
  });

  test('DELETE stops a running turn', async () => {
    const f = fakeFetch([{ events: answer([{ text: 'Working' }]).slice(0, 3), hang: true }]);
    const api = createAgentApi({ host: '127.0.0.1', providers: [provider({ fetch: f.fn })], sessions: { root: base } });
    const peer = { requestIP: () => ({ address: '127.0.0.1' }), port: 4321 };
    const headers = { host: 'localhost:4321', origin: 'http://localhost:4321', 'content-type': 'application/json' };
    try {
      const r = await api.handle(new Request('http://localhost:4321/api/agent/chat', { method: 'POST', headers, body: JSON.stringify(chat({ conversation: 'api-conv-0002' })) }), peer);
      const reader = r.body!.getReader();
      let got = '';
      while (!got.includes('"text"')) got += new TextDecoder().decode((await reader.read()).value);
      const d = await api.handle(new Request('http://localhost:4321/api/agent/chat?conversation=api-conv-0002', { method: 'DELETE', headers }), peer);
      expect(await d.json()).toEqual({ forgotten: true });
      for (let c = await reader.read(); !c.done; c = await reader.read()) got += new TextDecoder().decode(c.value);
      expect(JSON.parse(got.trim().split('\n').at(-1)!)).toEqual({ type: 'error', code: 'provider_failed', message: 'the conversation was closed' });
    } finally { await api.close(); }
  });
});

test('the real home-studio MCP server: read-only tools, a call answered, no write tool', async () => {
  const f = await folder();
  const host = await startMcpTools({ folder: f, houseDir: join(f, 'house'), signal: new AbortController().signal });
  try {
    const names = host.tools.map((t) => t.name);
    expect(names).toContain('inspect');
    expect(names).toContain('proposal');
    expect(names).not.toContain('apply');
    const out = await host.call('inspect', {}, new AbortController().signal);
    expect(out.isError).toBe(false);
    expect(out.content[0]!.type).toBe('text');
    expect(await readFile(join(f, 'house', 'house.yaml'), 'utf8')).toBe(DRAFT);
  } finally { await host.close(); }
}, 60_000);
