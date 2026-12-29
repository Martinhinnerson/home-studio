// The Anthropic API provider (#274): the Messages API over fetch with an API key, for people without Claude Code or
// Codex. The key stays in this server: it is read from the environment (HOME_STUDIO_ANTHROPIC_API_KEY, else
// ANTHROPIC_API_KEY), sent only in the x-api-key header to the API, never to the page, a log, the MCP server's
// environment or an error message.
//
// Its tools are the same as the other providers': the home-studio MCP server for the conversation's draft, read-only
// (no --write), started for each turn as `bun src/cli/main.ts mcp <folder>/house` and spoken to over stdio. The model is
// offered exactly the tools that server lists, and a call to any other name is answered with an error, never run. One-shot
// tasks get no tools at all. The loop (stream an answer, run its tool calls, send the results, until the model ends its
// turn) is ours; the conversation is kept in <folder>/anthropic-api.json, removed with the folder.
//
// Usage per turn: tokens in (with cache reads and writes) and out, summed over the turn's requests, and the cost from the
// price table below (PRICES); a model not in it has no cost ("not known").
//
// A request the service could not take (rate limit, overload, a passing server error, no connection) is sent again a few
// times (service-retry.ts), but only while nothing of its answer has arrived: no text is shown twice and, as tools run
// only after a whole answer, no tool runs twice. A limit per answer is checked before each request (Allowance).
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { SYSTEM_PROMPT } from './claude.ts';
import { AgentFailure, PHOTO_RULES_ENV, toolSummary, type Provider, type ProviderEvent, type TaskTurnRequest, type TaskTurnResult, type TurnRequest, type TurnResult } from './provider.ts';
import type { ChatModel, ProviderInfo, TurnLimit } from './protocol.ts';
import { asked, Passing, passingResponse, troubleOf, type RetryOptions, type Waiting } from './service-retry.ts';

const MAIN = resolve(import.meta.dir, '../cli/main.ts');
export const API_VERSION = '2026-10-21';
export const DEFAULT_MODEL = 'claude-opus-5-6';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
/** Models that take server-side refusal fallbacks (`fallbacks: "default"`, the API picks the model to retry on). Haiku
 *  5.5 has none. https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/server-side-fallback */
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-mythos-5-2', 'claude-fable-5-1', 'claude-mythos-5-1', 'claude-fable-5',
  'claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5']);
const HISTORY = 'anthropic-api.json';

/** US dollars per million tokens: input, output, cache read, cache write (5 minutes). */
export interface Price { input: number; output: number; cacheRead: number; cacheWrite: number }
/** The Claude API's list prices, 2026-12; check https://platform.claude.com/docs/en/about-claude/pricing when adding a
 *  model. `long` is the price of a request whose whole prompt (cache reads and writes included) is over `over` tokens
 *  (Haiku 5.5 only). Older models stay listed, so a saved choice of one keeps its cost. */
export const PRICES: Record<string, Price & { long?: Price & { over: number } }> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-mythos-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-mythos-5': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125,
    long: { over: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 } },
};

/** The models offered in the dock: the latest of each kind, as
 *  https://platform.claude.com/docs/en/models/overview lists them (2026-12). */
const OFFERED: Pick<ChatModel, 'id' | 'label' | 'use'>[] = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', use: 'most' },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', use: 'quick' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', use: 'simple' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', use: 'hardest' },
];
/** What the dock offers: those, and the model the server is set to when it is another one, which is the default. */
export function chatModels(preset: string): ChatModel[] {
  const list = OFFERED.some((m) => m.id === preset) ? OFFERED : [{ id: preset, label: preset }, ...OFFERED];
  return list.map((m) => {
    const p = PRICES[m.id];
    return { ...m, ...(p ? { price: { input: p.input, output: p.output, ...(p.long ? { from: true } : {}) } } : {}), ...(m.id === preset ? { default: true } : {}) };
  });
}

/** The Messages API's usage object, as far as we read it. */
export interface ApiUsage { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; iterations?: (ApiUsage & { model?: string })[] }
type Usage = NonNullable<TurnResult['usage']>;

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** One request's tokens and cost. With server-side fallbacks `iterations` has each attempt, priced by its own model
 *  and its own prompt length. */
export function usageOf(model: string, u: ApiUsage): Usage {
  const parts = Array.isArray(u.iterations) && u.iterations.some((i) => i && typeof i === 'object' && 'input_tokens' in i) ? u.iterations : [u];
  let inputTokens = 0, outputTokens = 0, cost: number | undefined = 0;
  for (const p of parts) {
    const read = n(p.cache_read_input_tokens), write = n(p.cache_creation_input_tokens), plain = n(p.input_tokens), out = n(p.output_tokens);
    inputTokens += plain + read + write;
    outputTokens += out;
    const listed = PRICES[(p as { model?: string }).model ?? model];
    const price = listed?.long && plain + read + write > listed.long.over ? listed.long : listed;
    cost = price && cost !== undefined ? cost + (plain * price.input + read * price.cacheRead + write * price.cacheWrite + out * price.output) / 1e6 : undefined;
  }
  return { inputTokens, outputTokens, ...(cost !== undefined ? { costUsd: Math.round(cost * 1e6) / 1e6 } : {}) };
}
export function addUsage(a: Usage | undefined, b: Usage): Usage {
  if (!a) return b;
  const costUsd = a.costUsd !== undefined && b.costUsd !== undefined ? Math.round((a.costUsd + b.costUsd) * 1e6) / 1e6 : undefined;
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, ...(costUsd !== undefined ? { costUsd } : {}) };
}

/** Fewer tokens than this are no use to the model: it thinks before it writes. */
const LEAST_ANSWER = 1_000;
/** What the person's limit leaves for the next request. An estimate: a prompt's size is known only once it is answered,
 *  so an answer can end somewhat above the limit, never by more than one step. */
export class Allowance {
  private spentUsd = 0;
  private spentTokens = 0;
  private prompt = 0;   // tokens the service has already read: the last prompt and its answer
  constructor(private limit: TurnLimit | undefined, private model: string) {}

  add(u: Usage): void {
    this.spentTokens += u.inputTokens + u.outputTokens;
    // a fallback model without a listed price counts at the chosen model's
    this.spentUsd += u.costUsd ?? usageOf(this.model, { input_tokens: u.inputTokens, output_tokens: u.outputTokens }).costUsd ?? 0;
    this.prompt = u.inputTokens + u.outputTokens;
  }
  /** max_tokens for the next request, whose new part is `chars` long; 0 = the limit is reached. The first request of a
   *  turn always goes. */
  next(chars: number, most: number): number {
    if (!this.limit) return most;
    const fresh = Math.ceil(chars / 2.5);   // the current tokenizer: about 2.5 characters a token
    let left: number;
    if ('tokens' in this.limit) left = this.limit.tokens - this.spentTokens - this.prompt - fresh;
    else {
      const listed = PRICES[this.model];
      if (!listed) return most;
      const price = listed.long && this.prompt + fresh > listed.long.over ? listed.long : listed;
      left = ((this.limit.usd - this.spentUsd) * 1e6 - this.prompt * price.cacheRead - fresh * price.cacheWrite) / price.output;
    }
    if (left < LEAST_ANSWER) return this.prompt ? 0 : Math.min(LEAST_ANSWER, most);
    return Math.min(most, Math.floor(left));
  }
}

/** Server-sent events, one {event, data} per event. */
export async function* sse(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: string }> {
  const decoder = new TextDecoder(); let buffer = '';
  const take = function* (block: string) {
    let event = 'message'; const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length) yield { event, data: data.join('\n') };
  };
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let at; while ((at = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, at); buffer = buffer.slice(at).replace(/^\r?\n\r?\n/, '');
      yield* take(block);
    }
  }
  if (buffer.trim()) yield* take(buffer);
}

// --- tools: the home-studio MCP server --------------------------------------------------------------------------------

export interface ApiTool { name: string; description: string; input_schema: object; eager_input_streaming?: boolean }
export interface ToolOutput { content: ({ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } })[]; isError: boolean }
/** The tools of one turn. */
export interface ToolHost {
  tools: ApiTool[];
  call(name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<ToolOutput>;
  close(): Promise<void>;
}
export interface ToolHostOptions { folder: string; houseDir: string; photoRules?: boolean; signal: AbortSignal }

/** The MCP server's environment: ours without any Anthropic credential, with its cache in the conversation's folder. */
export function toolEnv(folder: string, photoRules = false, env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !/^(HOME_STUDIO_)?ANTHROPIC_/.test(k) && k !== 'CLAUDECODE' && k !== 'CLAUDE_CODE_ENTRYPOINT') out[k] = v;
  out.HOME_STUDIO_CACHE = join(folder, 'cache');
  if (photoRules) Object.assign(out, PHOTO_RULES_ENV);
  return out;
}

/** Starts `home-studio mcp <houseDir>` (read-only) and lists its tools. */
export async function startMcpTools(o: ToolHostOptions, main = MAIN): Promise<ToolHost> {
  const proc = Bun.spawn([process.execPath, main, 'mcp', o.houseDir], { cwd: o.folder, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: toolEnv(o.folder, o.photoRules) });
  const waiting = new Map<number, { done: (v: any) => void; fail: (e: Error) => void }>();
  let next = 1, ended = false;
  const send = (m: object) => { if (!ended) try { proc.stdin.write(JSON.stringify(m) + '\n'); proc.stdin.flush(); } catch { /* it ended; reading says so */ } };
  const gone = () => { ended = true; for (const w of waiting.values()) w.fail(new AgentFailure('provider_failed', 'the home-studio tool server ended')); waiting.clear(); };
  void (async () => {
    const decoder = new TextDecoder(); let buffer = '';
    try {
      for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let at; while ((at = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
          let m: any; try { m = JSON.parse(line); } catch { continue; }
          const w = typeof m?.id === 'number' ? waiting.get(m.id) : undefined;
          if (!w) continue;
          waiting.delete(m.id);
          if (m.error) w.fail(new AgentFailure('provider_failed', `home-studio tools: ${String(m.error.message ?? 'failed').slice(0, 200)}`)); else w.done(m.result);
        }
      }
    } catch { /* ended */ }
    gone();
  })();
  const rpc = (method: string, params: object, signal?: AbortSignal) => new Promise<any>((done, fail) => {
    if (ended) return fail(new AgentFailure('provider_failed', 'the home-studio tool server ended'));
    const id = next++;
    const abort = () => { if (waiting.delete(id)) { send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } }); fail(signal!.reason ?? new AgentFailure('provider_failed', 'stopped')); } };
    if (signal?.aborted) return fail(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    waiting.set(id, { done: (v) => { signal?.removeEventListener('abort', abort); done(v); }, fail: (e) => { signal?.removeEventListener('abort', abort); fail(e); } });
    send({ jsonrpc: '2.0', id, method, params });
  });
  const close = async () => {
    try { proc.stdin.end(); } catch { /* ended */ }
    const killer = setTimeout(() => proc.kill('SIGKILL'), 3_000);
    await proc.exited;
    clearTimeout(killer);
  };
  try {
    await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'home-studio-chat', version: '1' } }, o.signal);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const listed = await rpc('tools/list', {}, o.signal);
    const tools: ApiTool[] = (listed?.tools ?? []).map((t: any) => ({ name: String(t.name), description: String(t.description ?? ''), input_schema: t.inputSchema ?? { type: 'object' }, eager_input_streaming: true }));
    return {
      tools,
      async call(name, input, signal) {
        const r = await rpc('tools/call', { name, arguments: input }, signal);
        const content: ToolOutput['content'] = [];
        for (const c of r?.content ?? []) {
          if (c?.type === 'text') content.push({ type: 'text', text: String(c.text) });
          else if (c?.type === 'image' && typeof c.data === 'string') content.push({ type: 'image', source: { type: 'base64', media_type: String(c.mimeType ?? 'image/png'), data: c.data } });
        }
        return { content, isError: !!r?.isError };
      },
      close,
    };
  } catch (e) { proc.kill('SIGKILL'); await close(); throw e; }
}

// --- the provider -----------------------------------------------------------------------------------------------------

export interface AnthropicApiOptions {
  /** default HOME_STUDIO_ANTHROPIC_API_KEY, else ANTHROPIC_API_KEY */
  apiKey?: string;
  /** default HOME_STUDIO_ANTHROPIC_MODEL, else claude-opus-5-6 */
  model?: string;
  /** default HOME_STUDIO_ANTHROPIC_EFFORT, else medium; "none" sends no effort */
  effort?: string;
  /** default https://api.anthropic.com */
  baseUrl?: string;
  maxTokens?: number;
  /** model requests in one turn at most (default 40) */
  maxRounds?: number;
  /** server-side refusal fallbacks (default on for the models that take them) */
  fallbacks?: boolean;
  /** how a request that did not get through is sent again (tests: no real waiting) */
  retry?: RetryOptions;
  /** replaces fetch (tests) */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** replaces the MCP server (tests) */
  tools?: (o: ToolHostOptions) => Promise<ToolHost>;
}

type Block = Record<string, any> & { type: string };
interface Message { role: 'user' | 'assistant'; content: Block[] }
interface Answer { content: Block[]; stop: string | null; usage: Usage; model: string }

/** What of an answer goes back into the conversation. After a server-side fallback in the middle of an answer, the
 *  thinking, tool calls and unknown blocks before the last `fallback` block are left out; the `fallback` block stays. */
export function echoed(content: Block[]): Block[] {
  const at = content.findLastIndex((b) => b.type === 'fallback');
  return at < 0 ? content : content.filter((b, i) => i >= at || b.type === 'text');
}

/** A stream that ended before any of the answer, with what it had read. */
class Broken extends Passing {
  constructor(why: Waiting['why'], failure: AgentFailure, readonly usage: Usage) { super(why, failure); }
}

export function createAnthropicApiProvider(opt: AnthropicApiOptions = {}): Provider {
  const key = () => opt.apiKey ?? process.env.HOME_STUDIO_ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_API_KEY ?? '';
  const model = () => opt.model ?? process.env.HOME_STUDIO_ANTHROPIC_MODEL ?? DEFAULT_MODEL;
  const effort = () => opt.effort ?? process.env.HOME_STUDIO_ANTHROPIC_EFFORT ?? 'medium';
  const base = () => (opt.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '');
  const doFetch = opt.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const host = () => { try { return new URL(base()).host; } catch { return base(); } };
  /** an error text with the key taken out, whatever sent it */
  const clean = (s: string) => { const k = key(); return (k ? s.split(k).join('[key]') : s).slice(0, 300); };

  /** One answer, asking again while the service cannot take the request (service-retry.ts). */
  async function ask(body: object, signal: AbortSignal, onText?: (s: string) => void, onWait?: (w: Waiting) => void): Promise<Answer> {
    let lost: Usage | undefined;   // what tries that broke off had read: perhaps billed, so counted
    const a = await asked(() => once(body, signal, onText).catch((e) => { if (e instanceof Broken) lost = addUsage(lost, e.usage); throw e; }), signal, onWait, opt.retry);
    return lost ? { ...a, usage: addUsage(lost, a.usage) } : a;
  }
  /** One streamed request: text deltas to `onText`, the finished answer back. */
  async function once(body: object, signal: AbortSignal, onText?: (s: string) => void): Promise<Answer> {
    const m = (body as { model: string }).model;
    const fallbacks = (opt.fallbacks ?? true) && FALLBACK_MODELS.has(m);
    // a `fallback` block from an earlier answer is accepted only with the beta, also by a model without fallbacks
    const beta = fallbacks || (body as { messages: Message[] }).messages.some((x) => x.content.some((b) => b.type === 'fallback'));
    let res: Response;
    try {
      res = await doFetch(`${base()}/v1/messages`, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', 'x-api-key': key(), 'anthropic-version': API_VERSION, ...(beta ? { 'anthropic-beta': FALLBACK_BETA } : {}) },
        body: JSON.stringify({ ...body, stream: true, ...(fallbacks ? { fallbacks: 'default' } : {}) }),
      });
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      throw new Passing('connection', new AgentFailure('provider_failed', clean(`could not reach ${host()}: ${(e as Error)?.message ?? e}`)));
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      if (signal.aborted) throw signal.reason;
      let why = '', error: { details?: { error_code?: unknown } } | undefined;
      try { error = JSON.parse(text)?.error; why = String((error as any)?.message ?? (error as any)?.type ?? ''); } catch { /* not JSON */ }
      const said = clean(`the Anthropic API answered ${res.status}${why ? `: ${why}` : ''}`);
      throw passingResponse(res.status, res.headers, error?.details?.error_code, said)
        ?? new AgentFailure(res.status === 401 || res.status === 403 ? 'unavailable' : 'provider_failed', said);
    }
    const blocks: Block[] = [], partial = new Map<number, string>();
    let stop: string | null = null, usage: ApiUsage = {}, served = m, finished = false;
    // while no block of the answer has begun, the same request can be sent again
    const broke = (why: Waiting['why'], message: string) => {
      const failure = new AgentFailure('provider_failed', message);
      return blocks.length ? failure : new Broken(why, failure, usageOf(served, usage));
    };
    try {
      for await (const { data } of sse(res.body)) {
        let e: any; try { e = JSON.parse(data); } catch { continue; }
        switch (e?.type) {
          case 'message_start':
            served = String(e.message?.model ?? served);
            usage = { ...(e.message?.usage ?? {}) };
            break;
          case 'content_block_start':
            blocks[e.index] = { ...e.content_block };
            if (e.content_block?.type === 'tool_use') partial.set(e.index, '');
            break;
          case 'content_block_delta': {
            const b = blocks[e.index], d = e.delta ?? {};
            if (!b) break;
            if (d.type === 'text_delta') { b.text = (b.text ?? '') + d.text; if (d.text) onText?.(d.text); }
            else if (d.type === 'input_json_delta') partial.set(e.index, (partial.get(e.index) ?? '') + (d.partial_json ?? ''));
            else if (d.type === 'thinking_delta') b.thinking = (b.thinking ?? '') + d.thinking;
            else if (d.type === 'signature_delta') b.signature = d.signature;
            else if (d.type === 'citations_delta') b.citations = [...(b.citations ?? []), d.citation];
            break;
          }
          case 'content_block_stop': {
            const b = blocks[e.index];
            if (b?.type === 'tool_use') {
              const raw = partial.get(e.index) ?? '';
              try { b.input = raw.trim() ? JSON.parse(raw) : {}; } catch { b.input = {}; b._badInput = true; }
            }
            break;
          }
          case 'message_delta':
            if (e.delta && 'stop_reason' in e.delta) stop = e.delta.stop_reason;
            usage = { ...usage, ...(e.usage ?? {}) };
            break;
          case 'message_stop': finished = true; break;
          case 'error': {
            const why = troubleOf(e.error?.type), said = clean(`the Anthropic API: ${String(e.error?.message ?? e.error?.type ?? 'error')}`);
            throw why ? broke(why, said) : new AgentFailure('provider_failed', said);
          }
        }
      }
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      if (e instanceof AgentFailure || e instanceof Passing) throw e;
      throw broke('connection', 'the connection to the Anthropic API broke before the answer was complete');
    }
    if (signal.aborted) throw signal.reason;
    if (!finished) throw broke('connection', 'the connection to the Anthropic API ended before the answer was complete');
    return { content: blocks.filter(Boolean), stop, usage: usageOf(served, usage), model: served };
  }

  const most = opt.maxTokens ?? 16_000;
  const request = (system: string, messages: Message[], tools?: ApiTool[], chosen = model(), maxTokens = most) => {
    const e = effort();
    return {
      model: chosen, max_tokens: maxTokens,
      system: [{ type: 'text', text: system }],
      messages,
      ...(tools?.length ? { tools } : {}),
      ...(e && e !== 'none' ? { output_config: { effort: e } } : {}),
      cache_control: { type: 'ephemeral' },
    };
  };
  const refusal = () => new AgentFailure('provider_failed', 'Claude declined to answer this message');

  async function load(folder: string, resume?: string): Promise<Message[]> {
    if (!resume) return [];
    try {
      const h = JSON.parse(await readFile(join(folder, HISTORY), 'utf8'));
      return Array.isArray(h?.messages) ? h.messages : [];
    } catch { return []; }
  }
  let saves = 0;
  async function save(folder: string, messages: Message[]): Promise<string> {
    await writeFile(join(folder, HISTORY), JSON.stringify({ messages }), { mode: 0o600 });
    return `anthropic-api-${messages.length}-${++saves}`;
  }
  /** The person's message, added to the last user message if the conversation ends with one (a stopped turn). */
  function withUser(messages: Message[], content: Block[]): Message[] {
    const last = messages.at(-1);
    // the same message sent again after a failure is already there
    if (last?.role === 'user' && JSON.stringify(last.content.slice(-content.length)) === JSON.stringify(content)) return messages;
    if (last?.role === 'user') return [...messages.slice(0, -1), { role: 'user', content: [...last.content, ...content] }];
    return [...messages, { role: 'user', content }];
  }
  const imageBlocks = (images: { type: string; data: string }[] = []) => images.map((p) => ({ type: 'image', source: { type: 'base64', media_type: p.type, data: p.data } }));

  return {
    id: 'anthropic-api',
    async info(): Promise<ProviderInfo> {
      const where = `the Anthropic API (${host()}), with the API key set on this server`;
      const about = { id: 'anthropic-api' as const, label: 'Anthropic API', destination: `${where}: your message, the context and what the agent reads of the draft go to Anthropic, billed to that key's account` };
      if (!key()) return { ...about, available: false, note: 'Set HOME_STUDIO_ANTHROPIC_API_KEY (or ANTHROPIC_API_KEY) where the server starts, then restart it.' };
      return { ...about, available: true, photos: true, tasks: true, models: chatModels(model()), limits: true, taskDestination: `the Anthropic API (${host()}), model ${model()}, with the API key set on this server: it goes to Anthropic, billed to that key's account`,
        note: 'It can read the draft and propose changes for you to review; it cannot save, publish or reach Home Assistant. Each answer shows its tokens and cost.' };
    },

    async turn(req: TurnRequest, emit: (e: ProviderEvent) => void): Promise<TurnResult> {
      if (!key()) throw new AgentFailure('unavailable', 'no Anthropic API key is set on this server');
      const tools = await (opt.tools ?? startMcpTools)({ folder: req.folder, houseDir: join(req.folder, 'house'), photoRules: req.photoRules, signal: req.signal });
      try {
        const allowed = new Set(tools.tools.map((t) => t.name));
        let messages = withUser(await load(req.folder, req.resume), [...imageBlocks(req.images), { type: 'text', text: req.prompt }]);
        emit({ type: 'session', session: await save(req.folder, messages) });
        const chosen = req.model ?? model(), allowance = new Allowance(req.limit, chosen);
        const length = (blocks: Block[]) => JSON.stringify(blocks.filter((b) => b.type !== 'image')).length;
        let fresh = SYSTEM_PROMPT.length + JSON.stringify(tools.tools).length + messages.reduce((n, m) => n + length(m.content), 0);
        let usage: Usage | undefined;
        for (let round = 0; ; round++) {
          if (round >= (opt.maxRounds ?? 40)) throw new AgentFailure('provider_failed', `the agent used more than ${opt.maxRounds ?? 40} steps for one answer`);
          const room = allowance.next(fresh, most);
          // between two steps: the tools have run and their results are saved, so the next message goes on from here
          if (!room) return { session: await save(req.folder, messages), usage, limited: true };
          const a = await ask(request(SYSTEM_PROMPT, messages, tools.tools, chosen, room), req.signal, (delta) => emit({ type: 'text', delta }), (w) => emit({ type: 'waiting', ...w }));
          usage = addUsage(usage, a.usage);
          allowance.add(a.usage);
          if (a.stop === 'refusal') throw refusal();
          const kept = echoed(a.content);
          const calls = a.stop === 'tool_use' ? kept.filter((b) => b.type === 'tool_use') : [];
          if (!calls.length) {
            const cut = a.stop === 'max_tokens', limited = cut && room < most;
            if (cut && !limited) emit({ type: 'text', delta: '\n\n(The answer was cut off at its length limit.)' });
            // a call that was cut off never ran and gets no result, and an empty text is refused: neither can be sent back
            const said = kept.filter((b) => b.type !== 'tool_use' && !(b.type === 'text' && !b.text));
            if (said.length) messages = [...messages, { role: 'assistant', content: said }];
            return { session: await save(req.folder, messages), usage, ...(limited ? { limited } : {}) };
          }
          const results: Block[] = [];
          for (const c of calls) {
            const name = String(c.name);
            emit({ type: 'tool', name, summary: toolSummary(name, c.input ?? {}) });
            let out: ToolOutput;
            if (c._badInput) out = { content: [{ type: 'text', text: 'The arguments were not valid JSON. Send them again.' }], isError: true };
            else if (!allowed.has(name)) out = { content: [{ type: 'text', text: `There is no tool '${name.slice(0, 60)}'.` }], isError: true };
            else out = await tools.call(name, c.input ?? {}, req.signal);
            emit({ type: 'tool_done' });
            results.push({ type: 'tool_result', tool_use_id: c.id, content: out.content, ...(out.isError ? { is_error: true } : {}) });
          }
          messages = [...messages, { role: 'assistant', content: kept.map(({ _badInput, ...b }) => b as Block) }, { role: 'user', content: results }];
          fresh = length(results);
          emit({ type: 'session', session: await save(req.folder, messages) });
        }
      } finally { await tools.close(); }
    },

    async task(req: TaskTurnRequest): Promise<TaskTurnResult> {
      if (!key()) throw new AgentFailure('unavailable', 'no Anthropic API key is set on this server');
      const messages = withUser(await load(req.folder, req.resume), [...imageBlocks(req.images), { type: 'text', text: req.prompt }]);
      // no tools are offered; should the model still answer with a tool call, the question ends
      const a = await ask(request(req.systemPrompt, messages), req.signal);
      if (a.stop === 'refusal') throw refusal();
      if (a.content.some((b) => b.type === 'tool_use')) throw new AgentFailure('provider_failed', 'the model asked for a tool where none is offered');
      const kept = echoed(a.content);
      const session = await save(req.folder, [...messages, { role: 'assistant', content: kept }]);
      return { text: kept.filter((b) => b.type === 'text').map((b) => String(b.text)).join(''), session, usage: a.usage };
    },
  };
}
