// `home-studio mcp` (#238): the server as a process, spoken to over stdio. Results are compared with the CLI's.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const FIXTURE = resolve(import.meta.dir, 'fixtures/semantic/house.yaml');   // public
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
function start(dir = project, ...flags: string[]) {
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
const textOf = (r: any) => r.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
const json = (r: any) => JSON.parse(r.content.find((c: any) => c.type === 'text').text);
const house = () => join(project, 'house.yaml');

describe('protocol', () => {
  test('version negotiation, ping, order and the 2026-07-28 probe', async () => {
    const c = start();
    expect((await c.request('tools/list')).error.code).toBe(-32600);
    expect((await c.request('server/discover', {})).error.code).toBe(-32601);   // a modern client then falls back
    for (const [asked, got] of [['2025-06-18', '2025-06-18'], ['2025-11-25', '2025-11-25'], ['1999-01-01', '2025-11-25']]) {
      const r = (await c.request('initialize', { protocolVersion: asked, capabilities: {} })).result;
      expect(r.protocolVersion).toBe(got);
      expect(r.capabilities).toEqual({ tools: {} });
      expect(r.serverInfo.name).toBe('home-studio');
    }
    expect((await c.request('initialize', {})).error.code).toBe(-32602);
    expect((await c.request('ping')).result).toEqual({});
    expect((await c.request('resources/list')).error.code).toBe(-32601);
    expect(await c.close()).toBe(0);
  });

  test('bad input', async () => {
    const c = await start().init();
    c.raw('not json');
    expect((await c.response(null)).error.code).toBe(-32700);
    c.messages.length = 0;
    c.raw('[{"jsonrpc":"2.0","id":1,"method":"ping"}]');   // no batches in these revisions
    expect((await c.response(null)).error.code).toBe(-32600);
    c.raw(JSON.stringify({ jsonrpc: '2.0', id: 90, result: {} }));   // a stray response is ignored
    c.notify('notifications/unknown');
    c.notify('notifications/cancelled', { requestId: 12345 });
    expect((await c.request('tools/call', { name: 'nope' })).error.code).toBe(-32602);
    for (const [name, args, says] of [
      ['inspect', { flor: 'main' }, "no property 'flor'"], ['inspect', { limit: '3' }, 'must be an integer'], ['query', {}, 'command is required'],
      ['query', { command: 'graph' }, 'must be one of'], ['inspect', { since: '--limit' }, 'cannot start with --'],
      ['query', { command: 'ground', target: '1,2 --snapshot' }, 'cannot start with --'], ['dry_run', {}, 'exactly one of ops and do'],
      ['preview', { pixels: 1e9 }, 'pixels'], ['inspect', { offset: 1e6 }, 'past the end'],
    ] as const) {
      const r = await c.call(name, args);
      expect(r.isError).toBe(true);
      expect(json(r).error.code).toBe('invalid_input');
      expect(json(r).error.message).toContain(says);
    }
    expect((await c.call('inspect')).isError).toBeUndefined();   // still serving
    await c.close();
  });

  test('a folder is required', async () => {
    for (const args of [[], [join(base, 'nope')], [house()]]) expect((await cli('mcp', ...args)).status).toBe(2);
  });

  test('the tool list is small, and apply exists only with --write', async () => {
    const readOnly = await start().init(), writing = await start(project, '--write').init();
    const list = (await readOnly.request('tools/list')).result, all = (await writing.request('tools/list')).result;
    expect(list.tools.map((t: any) => t.name)).toEqual(['inspect', 'query', 'health', 'preview', 'dry_run']);
    expect(all.tools.map((t: any) => t.name)).toEqual(['inspect', 'query', 'health', 'preview', 'dry_run', 'apply']);
    expect(list.tools.every((t: any) => t.annotations.readOnlyHint)).toBe(true);
    expect(JSON.stringify(list).length).toBeLessThan(4000);    // every agent session pays for this
    expect(JSON.stringify(all).length).toBeLessThan(4600);
    const before = await readFile(house(), 'utf8');
    const r = await readOnly.request('tools/call', { name: 'apply', arguments: { ops: [], expect: 'x' } });
    expect(r.error).toEqual({ code: -32602, message: 'unknown tool: apply' });
    expect(await readFile(house(), 'utf8')).toBe(before);
    await readOnly.close(); await writing.close();
  });
});

describe('same results as the CLI', () => {
  let c: ReturnType<typeof start>, revision: string;
  beforeAll(async () => { c = await start().init(); revision = JSON.parse((await cli('inspect', house())).out).revision; });
  afterAll(() => c.close());

  test('inspect, rows and since', async () => {
    expect(textOf(await c.call('inspect'))).toBe((await cli('inspect', house())).out);
    expect(textOf(await c.call('inspect', { kind: 'wall', fields: 'ref,bounds', limit: 2 }))).toBe((await cli('inspect', house(), '--kind', 'wall', '--fields', 'ref,bounds', '--limit', '2')).out);
    expect(textOf(await c.call('inspect', { since: revision }))).toBe((await cli('inspect', house(), '--since', revision)).out);
  });

  test('query and health', async () => {
    expect(textOf(await c.call('query', { command: 'contents', target: 'living' }))).toBe((await cli('query', house(), 'contents', 'living')).out);
    expect(textOf(await c.call('query', { command: 'ground', target: '1,2 -3,4', json: true }))).toBe((await cli('query', house(), 'ground', '1,2', '-3,4', '--json')).out);
    expect(textOf(await c.call('query', { command: 'spans', target: 'living', width: 1 }))).toBe((await cli('query', house(), 'spans', 'living', '--width', '1')).out);
    expect(textOf(await c.call('health'))).toBe((await cli('health', house())).out);
    expect(json(await c.call('health', { json: true }))).toEqual(JSON.parse((await cli('health', house(), '--json')).out));
  });

  test('dry runs: ops and semantic commands write nothing', async () => {
    const before = await readFile(house(), 'utf8');
    const ops = [{ op: 'move', id: 'sofa', at: [2, 1] }];
    expect(textOf(await c.call('dry_run', { ops, expect: revision }))).toBe((await cliIn(JSON.stringify(ops), 'edit', house(), '--expect', revision)).out);
    expect(textOf(await c.call('dry_run', { do: { command: 'against', target: 'sofa', options: { facing: 'tv', clear: 1 } } })))
      .toBe((await cli('do', house(), 'against', 'sofa', '--facing', 'tv', '--clear', '1')).out);
    const help = textOf(await c.call('dry_run', { help: 'ops' }));
    expect(help).toContain('opening.add:');
    expect(textOf(await c.call('dry_run', { help: 'move' }))).toContain('{"op":"move"');
    expect(await readFile(house(), 'utf8')).toBe(before);
  });

  test('errors keep the CLI codes, candidates and revision', async () => {
    const same = async (mcp: object, tool: string, ...args: string[]) => {
      const r = await c.call(tool, mcp), want = JSON.parse((await cli(...args)).out);
      expect(r.isError).toBe(true);
      expect(json(r)).toEqual(want);
      return want.error;
    };
    expect((await same({ do: { command: 'centre-window', target: 'main.walls[0]' } }, 'dry_run', 'do', house(), 'centre-window', 'main.walls[0]')).candidates.length).toBeGreaterThan(1);
    expect((await same({ do: { command: 'against', target: 'nothing' } }, 'dry_run', 'do', house(), 'against', 'nothing')).code).toBe('not_found');
    const stale = await c.call('dry_run', { ops: [], expect: 'stale' });
    expect(json(stale).error).toMatchObject({ code: 'stale_revision', revision });
    expect((await same({ kind: 'sofa' }, 'inspect', 'inspect', house(), '--kind', 'sofa')).code).toBe('invalid_input');
    const missing = await c.call('query', { command: 'near', target: 'nothing' });
    expect(json(missing).error).toMatchObject({ code: 'not_found' });
  });

  test('preview images are the CLI images', async () => {
    const png = join(base, 'cli.png'), r = await c.call('preview', { focus: 'living', pixels: 60000 });
    await cli('preview', house(), '--view', 'plan', '--focus', 'living', '--pixels', '60000', '--out', png);
    expect(r.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Buffer.from(r.content[0].data, 'base64').equals(await readFile(png))).toBe(true);
    expect(json(r)).toMatchObject({ view: 'plan', floor: 'main', focus: 'living' });
    const change = await c.call('dry_run', { do: { command: 'centre-window', target: 'west-window' }, preview: true });
    expect(change.content[0].type).toBe('image');
    expect(json(change)).toMatchObject({ dryRun: true, command: 'centre-window', preview: { view: 'plan', floor: 'main' } });
  });

  test('a marked preview maps its numbers to ids', async () => {
    const r = await c.call('preview', { bounds: '-1,-1,20,20', marks: true });
    expect(r.isError).toBeUndefined();
    expect(r.content[0].type).toBe('image');
    const summary = JSON.parse(r.content[1].text);
    expect(summary.extentMetres).toEqual([-1, -1, 20, 20]);
    expect(summary.marks.length).toBeGreaterThan(0);
    expect(summary.marks[0]).toMatchObject({ n: expect.any(Number), id: expect.any(String) });
    expect(summary.legend).toBeUndefined();   // that file is gone by now
  });

  test('long output comes in pages that join to the whole', async () => {
    const boxes = Array.from({ length: 100 }, (_, i) => `      - {id: box-${i}, type: box, at: [1, 1], size: [0.1, 0.1, 0.1]}`);
    await writeFile(join(project, 'big.yaml'), (await readFile(FIXTURE, 'utf8')).replace('    furniture:\n', '    furniture:\n' + boxes.join('\n') + '\n'));
    const args = { kind: 'furniture', limit: 100, fields: 'id,kind,floor,type,at,size,z,rot,bounds,approx,ref' };
    const whole = (await cli('inspect', join(project, 'big.yaml'), '--kind', args.kind, '--limit', '100', '--fields', args.fields)).out;
    expect(whole.length).toBeGreaterThan(16_000);
    let got = '', offset: number | undefined = 0;
    while (offset !== undefined) {
      const r: any = await c.call('inspect', { ...args, house: 'big.yaml', offset });
      expect(r.content[0].text.length).toBeLessThanOrEqual(16_000);
      got += r.content[0].text;
      const next = /Repeat the call with "offset": (\d+)/.exec(r.content[1].text);
      offset = next ? Number(next[1]) : undefined;
    }
    expect(got).toBe(whole);
  });
});

describe('writing', () => {
  test('apply needs the current revision and writes what edit writes', async () => {
    const dir = join(base, 'write'); await mkdir(dir);
    await copyFile(FIXTURE, join(dir, 'house.yaml')); await copyFile(FIXTURE, join(base, 'cli.yaml'));
    const c = await start(dir, '--write').init(), file = join(dir, 'house.yaml');
    const revision = json(await c.call('inspect')).revision, before = await readFile(file, 'utf8');
    const ops = [{ op: 'move', id: 'sofa', at: [2, 1] }];
    expect(json(await c.call('apply', { ops })).error.message).toContain('expect is required');
    expect(json(await c.call('apply', { ops, expect: '' })).error.message).toContain('--write requires --expect');
    expect(json(await c.call('apply', { ops, expect: 'stale' })).error).toMatchObject({ code: 'stale_revision', revision });
    expect(json(await c.call('apply', { do: { command: 'centre-window', target: 'west-window' }, expect: 'stale' })).error.code).toBe('stale_revision');
    expect(await readFile(file, 'utf8')).toBe(before);

    const done = json(await c.call('apply', { ops, expect: revision }));
    const want = JSON.parse((await cliIn(JSON.stringify(ops), 'edit', join(base, 'cli.yaml'), '--write', '--expect', revision)).out);
    expect(done).toEqual(want);
    expect(await readFile(file, 'utf8')).toBe(await readFile(join(base, 'cli.yaml'), 'utf8'));
    expect(json(await c.call('apply', { ops, expect: revision })).error.code).toBe('stale_revision');
    const semantic = json(await c.call('apply', { do: { command: 'centre-window', target: 'west-window' }, expect: done.revision }));
    expect(semantic).toMatchObject({ dryRun: false, command: 'centre-window' });
    // cancelling a write that has started is ignored: it finishes and answers, and the next call sees its result
    const id = c.send('tools/call', { name: 'apply', arguments: { ops, expect: semantic.revision } });
    c.notify('notifications/cancelled', { requestId: id });
    expect(json((await c.response(id)).result).dryRun).toBe(false);
    expect((await readdir(dir)).sort()).toEqual(['house.yaml']);   // no lock or temporary file left
    await c.close();
  });
});

describe('the project folder is the limit', () => {
  test('.., absolute paths, symlinks and other files are refused', async () => {
    await symlink(join(outside, 'secret.yaml'), join(project, 'link.yaml'));
    await symlink(outside, join(project, 'linkdir'));
    await symlink(join(project, 'house.yaml'), join(project, 'alias.yaml'));
    await writeFile(join(project, 'notes.txt'), 'x');
    const secret = await readFile(join(outside, 'secret.yaml'), 'utf8');
    const c = await start(project, '--write').init();
    const revision = json(await c.call('inspect')).revision;   // the same bytes as the secret: only the path refuses it
    const ops = [{ op: 'move', id: 'sofa', at: [2, 1] }];
    for (const name of ['../outside/secret.yaml', join(outside, 'secret.yaml'), 'sub/../../outside/secret.yaml', '../outside/none.yaml',
      'link.yaml', 'linkdir/secret.yaml', 'notes.txt', '/etc/hosts']) {
      await Promise.all(([['inspect', {}], ['query', { command: 'violations' }], ['health', {}], ['preview', {}],
        ['dry_run', { ops }], ['apply', { ops, expect: revision }]] as const).map(async ([tool, args]) => {
        const r = await c.call(tool, { ...args, house: name });
        expect([name, tool, json(r).error?.code]).toEqual([name, tool, 'path_refused']);
      }));
    }
    expect(await readFile(join(outside, 'secret.yaml'), 'utf8')).toBe(secret);
    // a link inside the folder reads, but is not written through (as `edit` refuses it)
    expect(json(await c.call('inspect', { house: 'alias.yaml' })).revision).toBe(revision);
    expect(json(await c.call('apply', { house: 'alias.yaml', ops, expect: revision })).error.code).toBe('path_refused');
    expect(json(await c.call('inspect', { house: 'none.yaml' })).error.message).toContain('house.yaml');
    await c.close();
  });
});

describe('cancellation', () => {
  // thousands of overlapping boxes: the clearance pass takes seconds
  async function slowProject() {
    const dir = join(base, 'slow');
    await mkdir(dir, { recursive: true });
    const boxes = Array.from({ length: 3000 }, (_, i) => `      - {id: b${i}, type: box, at: [${(i % 60) / 10 + 1}, ${Math.floor(i / 60) / 10 + 1}], size: [1, 1, 0.5]}`);
    const text = (await readFile(FIXTURE, 'utf8')).replace('    furniture:\n', '    furniture:\n' + boxes.join('\n') + '\n');
    await writeFile(join(dir, 'house.yaml'), text);
    return dir;
  }
  const gone = async (pid: number) => {
    for (let i = 0; i < 200; i++) { try { process.kill(pid, 0); } catch { return true; } await Bun.sleep(25); }
    return false;
  };

  test('kills a busy call, drops a waiting one, sends no answer and keeps serving', async () => {
    const c = await start(await slowProject()).init();
    const busy = Array.from({ length: 4 }, () => c.send('tools/call', { name: 'query', arguments: { command: 'violations' } }));
    const queued = c.send('tools/call', { name: 'query', arguments: { command: 'violations' } });
    c.notify('notifications/cancelled', { requestId: queued, reason: 'test' });
    await c.logged(new RegExp(`cancelled query ${queued} \\(not started\\)`));
    expect((await c.request('ping')).result).toEqual({});   // answered while the four are running
    await Bun.sleep(400);
    for (const id of busy) c.notify('notifications/cancelled', { requestId: id });
    for (const id of busy) {
      const [, pid] = await c.logged(new RegExp(`cancelled query ${id} \\(process (\\d+)\\)`));
      expect(await gone(Number(pid))).toBe(true);
    }
    expect((await c.call('inspect')).isError).toBeUndefined();
    expect(c.messages.filter((m) => [...busy, queued].includes(m.id))).toEqual([]);
    await c.close();
  });

  test('closing stdin stops running calls', async () => {
    const c = await start(await slowProject()).init();
    const id = c.send('tools/call', { name: 'health', arguments: {} });
    await c.request('ping');
    const t0 = Date.now();
    expect(await c.close()).toBe(0);
    await c.logged(new RegExp(`cancelled health ${id}`));
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});
