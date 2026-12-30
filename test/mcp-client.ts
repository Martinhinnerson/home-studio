// What the tests of `home-studio mcp` (#238) share: a made-up project folder for each test file, a small client that
// speaks to the server as a process over stdio, and the CLI to compare its answers with. The tests were one file, which
// took nine minutes alone on a busy machine and so set how long all unit tests take; they are now by subject (#1032):
// mcp.test.ts (the protocol, writing, the folder's limits, cancelling), mcp-same.test.ts, mcp-proposals.test.ts,
// mcp-recipes.test.ts and mcp-health.test.ts.
import { afterAll, beforeAll, expect } from 'bun:test';
import { copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runJob } from '../src/cli/mcp/job.ts';

export const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
export const FIXTURE = resolve(import.meta.dir, 'fixtures/semantic/house.yaml');   // public
export const textOf = (r: any) => r.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
export const json = (r: any) => JSON.parse(r.content.find((c: any) => c.type === 'text').text);
/** A call's refusal without the process the server starts for it: runJob is all that process runs (job.ts). For many
 *  refusals at once, beside a real call per tool (#505). */
export const refusal = async (dir: string, tool: string, args: Record<string, any>) => json(await runJob({ tool, args, root: await realpath(dir) })).error?.code;

/** Call once at the top of a test file: its own folders, made before its tests and removed after them. `dirs()` gives
 *  them once they exist (in a beforeAll registered after this call, or in a test). */
export function mcpProject() {
  let base: string, project: string, outside: string, env: Record<string, string>;
  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'hs-mcp-'));
    project = join(base, 'project'); outside = join(base, 'outside');
    env = { ...process.env as Record<string, string>, HOME_STUDIO_CACHE: join(base, 'cache') };
    await mkdir(project); await mkdir(outside);
    await copyFile(FIXTURE, join(project, 'house.yaml'));
    await copyFile(FIXTURE, join(outside, 'secret.yaml'));
  });
  afterAll(() => rm(base, { recursive: true, force: true }));

  /** A minimal client. Every stdout line must be a JSON-RPC message, or reading it fails the test. */
  function start(dir: string = project, ...flags: string[]) {
    const proc = Bun.spawn([process.execPath, MAIN, 'mcp', dir, ...flags], { env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
    const messages: any[] = [], waiting = new Set<() => void>();
    let log = '', nextId = 0;
    const lines = async (stream: ReadableStream<Uint8Array>, take: (line: string) => void) => {
      const decoder = new TextDecoder(); let buffer = '';
      for await (const chunk of stream) {
        buffer += decoder.decode(chunk, { stream: true });
        let at; while ((at = buffer.indexOf('\n')) >= 0) { take(buffer.slice(0, at)); buffer = buffer.slice(at + 1); waiting.forEach((f) => f()); }
      }
      if (buffer) take(buffer);
    };
    const out = lines(proc.stdout as ReadableStream<Uint8Array>, (l) => { const m = JSON.parse(l); expect(m.jsonrpc).toBe('2.0'); messages.push(m); });
    const err = lines(proc.stderr as ReadableStream<Uint8Array>, (l) => { log += l + '\n'; });
    const until = <T>(find: () => T | undefined, what: string) => new Promise<T>((done, fail) => {
      const check = () => { const v = find(); if (v !== undefined) { clearTimeout(timer); waiting.delete(check); done(v); } };
      const timer = setTimeout(() => { waiting.delete(check); fail(Error(`no ${what}. stderr: ${log}`)); }, 20_000);
      waiting.add(check); check();
    });
    const raw = (line: string) => { proc.stdin.write(line + '\n'); proc.stdin.flush(); };
    const send = (method: string, params?: object, id: number | string = ++nextId) => { raw(JSON.stringify({ jsonrpc: '2.0', id, method, params })); return id; };
    const response = (id: number | string | null) => until(() => messages.find((m) => m.id === id), `response ${id}`);
    const request = (method: string, params?: object) => response(send(method, params));
    const call = async (name: string, args: object = {}) => (await request('tools/call', { name, arguments: args })).result;
    return {
      proc, messages, raw, send, response, request, call,
      notify: (method: string, params?: object) => raw(JSON.stringify({ jsonrpc: '2.0', method, params })),
      logged: (pattern: RegExp) => until(() => pattern.exec(log) ?? undefined, `log ${pattern}`),
      async init() {
        await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
        this.notify('notifications/initialized');
        return this;
      },
      async close() { proc.stdin.end(); const code = await proc.exited; await Promise.all([out, err]); return code; },
    };
  }

  async function cli(...args: string[]) {
    return cliIn('', ...args);
  }
  async function cliIn(input: string, ...args: string[]) {
    const p = Bun.spawn([process.execPath, MAIN, ...args], { env, stdin: new Blob([input]), stdout: 'pipe', stderr: 'pipe' });
    const [out, status] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return { out: out.replace(/\n$/, ''), status };
  }
  const house = () => join(project, 'house.yaml');

  return { start, cli, cliIn, house, dirs: () => ({ base, project, outside, env }) };
}
