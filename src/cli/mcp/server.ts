// `home-studio mcp <project folder> [--write]` (#238): a Model Context Protocol server on stdio, JSON-RPC 2.0 with
// one message per line. No network. Only protocol messages go to stdout; notes go to stderr. See docs/mcp.md.
import { randomUUID } from 'node:crypto';
import { realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import pkg from '../../../package.json';
import { browses, invalid, tools, writes } from './tools.ts';
import type { Job, Result } from './job.ts';

/** Protocol revisions with the initialize handshake, newest first. A client asking for another gets the newest. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'];
const MAX_MESSAGE = 1 << 20, MAX_RUNNING = 4, MAX_WAITING = 32;
/** How long a cancelled 3D preview may take to close its Chrome (closeChrome's own limits are inside this). */
const CLOSE_MS = 60_000;

const HELP = `usage: home-studio mcp <project folder> [--write] [--hide-ha]
A Model Context Protocol server on stdin/stdout for the house files in one folder. Read-only without --write.
--hide-ha: Home Assistant's ids and names from snapshot files reach the agent as numbers only.
Setup for Claude Code and Codex: docs/mcp.md`;

const HERE = dirname(fileURLToPath(import.meta.url));
type Id = string | number;
interface Call { id: Id; job: Job; child?: ReturnType<typeof Bun.spawn>; killer?: ReturnType<typeof setTimeout>; cancelled?: boolean; done?: Promise<void> }

export async function runMcp(argv: string[]) {
  if (argv.includes('--help')) return console.log(HELP);
  const write = argv.includes('--write');
  const hideHa = argv.includes('--hide-ha');
  const rest = argv.filter((a) => a !== '--write' && a !== '--hide-ha');
  const root = rest.length === 1 && !rest[0].startsWith('-') ? await realpath(resolve(rest[0])).catch(() => '') : '';
  if (!root || !(await stat(root)).isDirectory()) { console.error(HELP); process.exitCode = 2; return; }
  const list = tools(write, hideHa);
  // made by the first marked preview, removed when the server ends
  const legendDir = join(tmpdir(), `hs-mcp-legends-${randomUUID()}`);
  const calls = new Map<Id, Call>(), waiting: Call[] = [];
  let running = 0, initialized = false, closed = false;

  const send = (message: object) => { if (!closed) process.stdout.write(JSON.stringify(message) + '\n'); };
  const reply = (id: Id, result: object) => send({ jsonrpc: '2.0', id, result });
  const fail = (id: Id | null, code: number, message: string) => send({ jsonrpc: '2.0', id, error: { code, message } });
  const toolError = (id: Id, code: string, message: string) =>
    reply(id, { content: [{ type: 'text', text: JSON.stringify({ version: 1, error: { code, message } }) }], isError: true });

  async function run(call: Call) {
    running++;
    try {
      // from the program's own folder: bun would read a bunfig.toml or .env in the working folder
      const child = Bun.spawn([process.execPath, join(HERE, 'job.ts')], { cwd: resolve(HERE, '../../..'), stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
      call.child = child;
      child.stdin.write(JSON.stringify(call.job));
      child.stdin.end();
      const [out, status] = await Promise.all([new Response(child.stdout as ReadableStream).text(), child.exited]);
      clearTimeout(call.killer);
      if (call.cancelled) return;
      let result: Result;
      try { result = JSON.parse(out); }
      catch { return toolError(call.id, 'internal_error', `the tool process ended with status ${status} and no result${writes(call.job.tool, call.job.args) ? '. Inspect before retrying: the file may have been written' : ''}`); }
      reply(call.id, result);
    } catch (e) {
      if (!call.cancelled) toolError(call.id, 'internal_error', String(e instanceof Error ? e.message : e).slice(0, 400));
    } finally {
      running--;
      calls.delete(call.id);
      next();
    }
  }
  function next() { while (!closed && running < MAX_RUNNING && waiting.length) { const c = waiting.shift()!; c.done = run(c); } }

  /** Drop a waiting call, or kill a running read. A write that has started is left to finish: killing it could leave
   *  the writer lock behind. A 3D preview is asked first: it closes its Chrome and ends. */
  function cancel(id: Id) {
    const call = calls.get(id);
    if (!call || call.cancelled) return;
    const i = waiting.indexOf(call);
    if (i >= 0) { waiting.splice(i, 1); calls.delete(id); }
    else if (!writes(call.job.tool, call.job.args)) {
      call.cancelled = true;
      const child = call.child;
      if (!browses(call.job.tool, call.job.args)) child?.kill('SIGKILL');
      else { child?.kill('SIGTERM'); call.killer = setTimeout(() => child?.kill('SIGKILL'), CLOSE_MS); }
    }
    else return;
    console.error(`mcp: cancelled ${call.job.tool} ${JSON.stringify(id)}${call.child ? ` (process ${call.child.pid})` : ' (not started)'}`);
  }

  function handle(line: string) {
    let m: any;
    try { m = JSON.parse(line); } catch { return fail(null, -32700, 'parse error: a message is one line of JSON'); }
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0') return fail(null, -32600, 'invalid request: expected one JSON-RPC 2.0 message');
    if (typeof m.method !== 'string') { if ('result' in m || 'error' in m) return; return fail(null, -32600, 'invalid request: no method'); }
    const params = m.params ?? {};
    if (!('id' in m)) {   // a notification: never answered
      if (m.method === 'notifications/cancelled') cancel(params.requestId);
      return;
    }
    const id: Id = m.id;
    if (typeof id !== 'string' && typeof id !== 'number') return fail(null, -32600, 'invalid request: id must be a string or number');
    if (m.method === 'ping') return reply(id, {});
    if (m.method === 'initialize') {
      if (typeof params.protocolVersion !== 'string') return fail(id, -32602, 'initialize needs protocolVersion');
      initialized = true;
      return reply(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'home-studio', version: pkg.version },
        instructions: `House files in ${root}${write ? '' : ' (read-only)'}. Metres and degrees. house defaults to house.yaml. inspect first; its revision guards changes.`,
      });
    }
    // Anything else unknown gets "method not found", which also tells a 2026-07-28 client probing with
    // server/discover to fall back to initialize.
    if (m.method !== 'tools/list' && m.method !== 'tools/call') return fail(id, -32601, `method not found: ${m.method.slice(0, 100)}`);
    if (!initialized) return fail(id, -32600, 'send initialize first');
    if (m.method === 'tools/list') return reply(id, { tools: list });
    const tool = list.find((t) => t.name === params.name);
    if (!tool) return fail(id, -32602, `unknown tool: ${String(params.name).slice(0, 100)}`);
    if (calls.has(id)) return fail(id, -32600, 'a request with this id is still running');
    const args = params.arguments ?? {};
    const bad = invalid(tool.inputSchema, args);
    if (bad) return toolError(id, 'invalid_input', bad);
    if (waiting.length >= MAX_WAITING) return toolError(id, 'busy', 'too many calls waiting. Retry when one has answered');
    const call: Call = { id, job: { tool: tool.name, args, root, legendDir, ...(hideHa ? { hideHa } : {}) } };
    calls.set(id, call);
    waiting.push(call);
    next();
  }

  // Split on newlines by hand: readline also splits on U+2028, which JSON strings may hold.
  const decoder = new StringDecoder('utf8');
  let buffer = '', skipping = false;
  const stop = () => {
    if (closed) return;
    for (const c of [...calls.values()]) if (!writes(c.job.tool, c.job.args)) cancel(c.id);
    closed = true;
    waiting.length = 0;
    process.stdin.destroy();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.on('SIGHUP', stop);
  process.stdout.on('error', stop);   // the client has gone
  process.stdin.on('data', (chunk: Buffer) => {
    buffer += decoder.write(chunk);
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (skipping) skipping = false;
      else if (line.length > MAX_MESSAGE) fail(null, -32600, 'message too large');
      else if (line) handle(line);
    }
    if (buffer.length > MAX_MESSAGE) { if (!skipping) fail(null, -32600, 'message too large'); skipping = true; buffer = ''; }
  });
  await new Promise<void>((done) => { process.stdin.on('end', done); process.stdin.on('close', done); });
  stop();
  await Promise.all([...calls.values()].map((c) => c.done));   // a started write finishes
  await rm(legendDir, { recursive: true, force: true });
}
