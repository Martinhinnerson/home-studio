// The editor chat's routes (#274), development server only; docs/agent-chat.md.
//   GET    /api/agent                          providers, whether each is available and where a message goes
//   POST   /api/agent/chat                     one turn (application/json ChatRequest), answered as NDJSON AgentEvents
//   DELETE /api/agent/chat?conversation=ID     forgets a conversation and its folder
//   POST   /api/agent/task                     one request for one thing (TaskRequest), answered as NDJSON TaskEvents;
//                                              docs/agent-tasks.md
// Only this computer may ask: the peer is a loopback address, Host names a loopback host (no DNS rebinding), Origin is
// this server (no cross-site requests) and a POST is JSON (so a plain form cannot send one). When HOME_STUDIO_HOST is
// not a loopback address the chat is off. Bodies, messages and drafts are never logged.
import { createAnthropicApiProvider, type AnthropicApiOptions } from '../agent/anthropic-api.ts';
import { createClaudeProvider, type ClaudeOptions } from '../agent/claude.ts';
import { createCodexProvider, type CodexOptions } from '../agent/codex.ts';
import { createFakeProvider } from '../agent/fake.ts';
import { AgentFailure, type Provider } from '../agent/provider.ts';
import { AgentSessions, CONVERSATION, parseChatRequest, type SessionsOptions } from '../agent/sessions.ts';
import { LIMITS, type AgentErrorCode, type AgentEvent, type AgentInfo } from '../agent/protocol.ts';
import { parseTaskRequest, type TaskDeps } from '../agent/tasks/index.ts';
import { runTask } from '../agent/tasks/run.ts';
import { TASK_LIMITS, type TaskEvent } from '../agent/task-protocol.ts';

export interface AgentApiOptions {
  /** the address the server listens on (default HOME_STUDIO_HOST or 127.0.0.1) */
  host?: string;
  /** offer the fake provider (default: HOME_STUDIO_AGENT_FAKE=1) */
  fake?: boolean;
  claude?: ClaudeOptions;
  /** the Codex provider's options, or false for none. A server with the fake provider (tests, browser checks) offers
   *  Codex only when this is given, so a check never reaches a real model. */
  codex?: CodexOptions | false;
  /** the Anthropic API provider's options, or false for none; with the fake provider only when given, as Codex */
  anthropicApi?: AnthropicApiOptions | false;
  /** replaces the providers (tests) */
  providers?: Provider[];
  sessions?: Omit<SessionsOptions, 'providers'>;
  /** the folder of a served house, so the agent gets its model files */
  houseDir?: SessionsOptions['houseDir'];
  /** one-shot tasks (#418): the answer checks, the link reader's network and the time limit (tests) */
  tasks?: Partial<TaskDeps>;
}
/** The peer and listener, as Bun's server gives them. */
interface Peer { requestIP(req: Request): { address: string } | null; port?: number; timeout?(req: Request, seconds: number): void }

// bytes: UTF-8 and JSON escapes make a draft longer than its characters; photos are base64 (4 characters for 3 bytes)
const MAX_BODY = LIMITS.draft * 4 + Math.ceil(LIMITS.photosBytes / 3) * 4 + 65_536;
// a task has no draft: its words, link, photos and perhaps a piece to change
const MAX_TASK_BODY = Math.ceil(LIMITS.photosBytes / 3) * 4 + 512_000;
const STATUS: Record<AgentErrorCode, number> = { invalid_input: 400, unavailable: 503, busy: 409, timeout: 504, provider_failed: 502 };

export function isLoopbackAddress(a: string | undefined | null): boolean {
  if (!a) return false;
  const s = a.toLowerCase().replace(/^\[|\]$/g, '').replace(/^::ffff:/, '');
  return s === '::1' || /^127(\.\d{1,3}){3}$/.test(s);
}
export const isLoopbackHost = (h: string) => h.toLowerCase() === 'localhost' || isLoopbackAddress(h);

const fail = (code: AgentErrorCode, message: string, status = STATUS[code]) =>
  new Response(JSON.stringify({ type: 'error', code, message } satisfies AgentEvent) + '\n', { status, headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } });

/** Why a request may not reach the chat, or null. */
export function refuse(req: Request, srv: Peer | undefined): string | null {
  if (!isLoopbackAddress(srv?.requestIP(req)?.address)) return 'only this computer may use the chat';
  const host = req.headers.get('host');
  let url: URL;
  try { url = new URL(`http://${host}`); } catch { return 'bad Host'; }
  if (!host || !isLoopbackHost(url.hostname) || (srv?.port && url.port && Number(url.port) !== srv.port)) return 'the Host is not this computer';
  const origin = req.headers.get('origin');
  if (origin !== null ? origin !== `http://${host}` : req.method !== 'GET') return 'only the editor on this server may use the chat';
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && !(site === 'none' && req.method === 'GET')) return 'only the editor on this server may use the chat';
  return null;
}

async function readBody(req: Request, max = MAX_BODY): Promise<string> {
  const length = Number(req.headers.get('content-length') ?? 0);
  if (length > max) throw new AgentFailure('invalid_input', 'the request is too large');
  if (!req.body) return '';
  const chunks: Uint8Array[] = []; let size = 0;
  for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw new AgentFailure('invalid_input', 'the request is too large');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export function createAgentApi(opt: AgentApiOptions = {}) {
  const host = opt.host ?? process.env.HOME_STUDIO_HOST ?? '127.0.0.1';
  const enabled = isLoopbackHost(host);
  const fake = opt.fake ?? process.env.HOME_STUDIO_AGENT_FAKE === '1';
  const codex = opt.codex ?? (fake ? false : {});
  const api = opt.anthropicApi ?? (fake ? false : {});
  const providers = opt.providers ?? [createClaudeProvider(opt.claude), ...(codex ? [createCodexProvider(codex)] : []),
    ...(api ? [createAnthropicApiProvider(api)] : []), ...(fake ? [createFakeProvider()] : [])];
  const sessions = new AgentSessions({ houseDir: opt.houseDir, ...opt.sessions, providers });

  async function info(): Promise<AgentInfo> {
    const i = await sessions.info();
    if (enabled) return i;
    return { providers: i.providers.map((p) => ({ ...p, available: false, note: 'The chat is off: this server listens beyond this computer (HOME_STUDIO_HOST).' })) };
  }

  /** The request's JSON, or the refusal. */
  async function json(req: Request, max?: number): Promise<{ body: unknown } | Response> {
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('invalid_input', 'send application/json', 415);
    try { return { body: JSON.parse(await readBody(req, max)) }; } catch (e) {
      return e instanceof AgentFailure ? fail(e.code, e.message, 413) : fail('invalid_input', 'the body is not JSON');
    }
  }
  const refused = (e: unknown, what: string) => (e instanceof AgentFailure ? fail(e.code, e.message) : fail('provider_failed', `${what} could not start`));

  /** One event per line; aborting the request or cancelling the stream stops the work. The work's own time limits
   *  apply, not Bun's ten idle seconds: an answer can take minutes without a line. */
  function stream(req: Request, srv: Peer | undefined, run: (emit: (e: AgentEvent | TaskEvent) => void, signal: AbortSignal) => Promise<void>): Response {
    srv?.timeout?.(req, 0);
    const ac = new AbortController(), enc = new TextEncoder();
    if (req.signal?.aborted) ac.abort(); else req.signal?.addEventListener('abort', () => ac.abort(), { once: true });
    let open = true;
    const out = new ReadableStream<Uint8Array>({
      start(controller) {
        const emit = (e: AgentEvent | TaskEvent) => { if (open) try { controller.enqueue(enc.encode(JSON.stringify(e) + '\n')); } catch { open = false; } };
        void run(emit, ac.signal).finally(() => { if (open) { open = false; try { controller.close(); } catch { /* cancelled */ } } });
      },
      cancel() { open = false; ac.abort(); },
    });
    return new Response(out, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  }

  async function chat(req: Request, srv?: Peer): Promise<Response> {
    const got = await json(req);
    if (got instanceof Response) return got;
    let turn: Awaited<ReturnType<AgentSessions['start']>>;
    try { turn = await sessions.start(parseChatRequest(got.body, sessions.ids())); } catch (e) { return refused(e, 'the chat'); }
    return stream(req, srv, (emit, signal) => turn.run(emit, signal));
  }

  async function task(req: Request, srv?: Peer): Promise<Response> {
    const got = await json(req, MAX_TASK_BODY);
    if (got instanceof Response) return got;
    try {
      const request = parseTaskRequest(got.body, sessions.ids(), opt.tasks);
      const provider = providers.find((p) => p.id === request.provider)!;
      const slot = await sessions.reserve();
      return stream(req, srv, (emit, signal) => runTask({ turnMs: TASK_LIMITS.turnMs, ...opt.tasks }, provider, request, slot, emit, signal));
    } catch (e) { return refused(e, 'the request'); }
  }

  return {
    sessions,
    enabled,
    async handle(req: Request, srv?: Peer): Promise<Response> {
      const why = refuse(req, srv);
      if (why) return fail('invalid_input', why, 403);
      const path = new URL(req.url).pathname;
      if (path === '/api/agent') {
        return req.method === 'GET' ? Response.json(await info(), { headers: { 'cache-control': 'no-store' } }) : fail('invalid_input', 'GET only', 405);
      }
      if (path !== '/api/agent/chat' && path !== '/api/agent/task') return fail('invalid_input', 'not found', 404);
      if (!enabled) return fail('unavailable', 'The chat is off: this server listens beyond this computer (HOME_STUDIO_HOST).', 403);
      if (path === '/api/agent/task') return req.method === 'POST' ? task(req, srv) : fail('invalid_input', 'POST only', 405);
      if (req.method === 'POST') return chat(req, srv);
      if (req.method === 'DELETE') {
        const id = new URL(req.url).searchParams.get('conversation') ?? '';
        if (!CONVERSATION.test(id)) return fail('invalid_input', 'conversation is 8 to 64 of a-z, 0-9 and -');
        return Response.json({ forgotten: await sessions.forget(id) });
      }
      return fail('invalid_input', 'POST or DELETE', 405);
    },
    close: () => sessions.close(),
  };
}
export type AgentApi = ReturnType<typeof createAgentApi>;
