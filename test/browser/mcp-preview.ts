// The MCP server's 3D preview (#238): run with bun test/browser/mcp-preview.ts (installed Chrome or CHROME_PATH).
// The server starts Chrome in a job process; a cancel and every way of shutting down must close it.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deadline, track } from './guard.ts';
import { mcpConfig } from '../../src/agent/claude.ts';

deadline(240_000);
const dir = await mkdtemp(join(tmpdir(), 'mcp-preview-'));
await copyFile(resolve(import.meta.dir, '../fixtures/semantic/house.yaml'), join(dir, 'house.yaml'));   // public

// its own temporary folder, so that what is left behind is this test's
const tmp = join(dir, 'tmp');
await mkdir(tmp);

const pgrep = (...args: string[]) => (spawnSync('pgrep', args, { encoding: 'utf8' }).stdout ?? '').split('\n').map(Number).filter((n) => n > 1);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until<T>(find: () => T | undefined | false, what: string, ms = 60_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(20)) { const v = find(); if (v) return v; }
  throw Error('no ' + what);
}

/** The server, started as the editor chat starts it. */
async function start() {
  const { command, args } = mcpConfig(dir).mcpServers['home-studio'];
  const proc = Bun.spawn([command, ...args], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { ...process.env, HOME_STUDIO_CACHE: join(dir, 'cache'), TMPDIR: tmp } });
  track(() => proc.kill('SIGTERM'));
  const messages: any[] = [];
  const read = (async () => {
    const decoder = new TextDecoder(); let buffer = '';
    for await (const chunk of proc.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      let at; while ((at = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, at))); buffer = buffer.slice(at + 1); }
    }
  })();
  let next = 0;
  const write = (m: object) => { proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'); proc.stdin.flush(); };
  const send = (method: string, params: object) => { write({ id: ++next, method, params }); return next; };
  const response = (id: number) => until(() => messages.find((m) => m.id === id), `response ${id}`);
  await response(send('initialize', { protocolVersion: '2025-11-25', capabilities: {} }));
  /** A 3D preview under way: its job process and the Chrome that process started. */
  async function drawing() {
    const id = send('tools/call', { name: 'preview', arguments: { view: 'iso' } });
    const job = await until(() => pgrep('-P', String(proc.pid))[0], 'job process');
    const [chrome, marker] = await until(() => {
      for (const pid of pgrep('-P', String(job))) {
        const found = /--hs-run=[\w-]+/.exec(spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '');
        if (found) return [pid, found[0]] as const;
      }
    }, 'Chrome');
    /** Server's job, Chrome and every process of this launch are gone. */
    const gone = () => until(() => !alive(job) && !alive(chrome) && !pgrep('-f', '--', marker).length, 'end of the job and its Chrome', 45_000);
    return { id, gone };
  }
  return { proc, messages, read, write, send, response, drawing };
}

try {
  const c = await start();
  const r = (await c.response(c.send('tools/call', { name: 'preview', arguments: { view: 'iso', marks: true } }))).result;
  assert(!r.isError, JSON.stringify(r.content));
  assert.equal(r.content[0].mimeType, 'image/png');
  const png = Buffer.from(r.content[0].data, 'base64');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [720, 540]);
  const summary = JSON.parse(r.content[1].text);
  assert.equal(summary.view, 'iso');
  assert(summary.marks.length && summary.marks[0].id, 'numbers map to ids: ' + r.content[1].text);
  const small = (await c.response(c.send('tools/call', { name: 'preview', arguments: { view: 'iso', pixels: 120_000 } }))).result;
  assert.equal(Buffer.from(small.content[0].data, 'base64').readUInt32BE(16), 400);

  // cancel: no answer, no Chrome, and the server goes on
  const cancelled = await c.drawing();
  c.write({ method: 'notifications/cancelled', params: { requestId: cancelled.id } });
  await cancelled.gone();
  assert(!(await c.response(c.send('tools/call', { name: 'inspect', arguments: {} }))).result.isError);
  assert(!c.messages.some((m) => m.id === cancelled.id), 'a cancelled call is not answered');

  // shutdown, the three ways a client does it
  for (const [how, stop] of [['stdin closed', (s: Awaited<ReturnType<typeof start>>) => void s.proc.stdin.end()],
    ['SIGTERM', (s: Awaited<ReturnType<typeof start>>) => s.proc.kill('SIGTERM')],
    ['SIGINT', (s: Awaited<ReturnType<typeof start>>) => s.proc.kill('SIGINT')]] as const) {
    const s = await start(), call = await s.drawing();
    stop(s);
    await call.gone();
    assert.equal(await s.proc.exited, 0, how);
  }
  c.proc.stdin.end();
  assert.equal(await c.proc.exited, 0);
  // the job removes its folder only when it ends by itself, after closing Chrome
  assert.deepEqual((await readdir(tmp)).filter((f) => f.startsWith('home-studio-mcp-')), [], 'no temporary folder left');
  console.log('mcp-preview: ok');
} finally { await rm(dir, { recursive: true, force: true }); }
