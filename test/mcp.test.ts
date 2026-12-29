// `home-studio mcp` (#238): the server as a process, spoken to over stdio. Results are compared with the CLI's.
import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runJob } from '../src/cli/mcp/job.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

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
/** A call's refusal without the process the server starts for it: runJob is all that process runs (job.ts). For many
 *  refusals at once, beside a real call per tool (#505). */
const refusal = async (dir: string, tool: string, args: Record<string, any>) => json(await runJob({ tool, args, root: await realpath(dir) })).error?.code;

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
    expect(list.tools.map((t: any) => t.name)).toEqual(['inspect', 'query', 'health', 'preview', 'dry_run', 'proposal', 'recipe', 'trial', 'knowledge', 'place_guide', 'automation']);
    expect(all.tools.map((t: any) => t.name)).toEqual(['inspect', 'query', 'health', 'preview', 'dry_run', 'proposal', 'recipe', 'trial', 'knowledge', 'place_guide', 'automation', 'apply']);
    // proposal and recipe store files of their own, so they never claim to be read-only; with --write they also change the house
    expect(list.tools.filter((t: any) => !t.annotations.readOnlyHint).map((t: any) => [t.name, t.annotations.destructiveHint])).toEqual([['proposal', false], ['recipe', false], ['trial', false], ['place_guide', false], ['automation', false]]);
    expect(all.tools.filter((t: any) => !t.annotations.readOnlyHint).map((t: any) => [t.name, t.annotations.destructiveHint])).toEqual([['proposal', true], ['recipe', true], ['trial', true], ['place_guide', true], ['automation', false], ['apply', true]]);
    expect(JSON.stringify(list).length).toBeLessThan(7150);    // every agent session pays for this (measured 7001 with place_guide, automation, knowledge completeness/find)
    expect(JSON.stringify(all).length).toBeLessThan(7900);    // measured 7727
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
    expect(help).toContain('opening: opening.add opening.move');   // op names by family (#443)
    expect(help.length).toBeLessThan(4000);
    expect(textOf(await c.call('dry_run', { help: 'ops opening' }))).toContain('opening.add {wall, kind');
    expect(textOf(await c.call('dry_run', { help: 'wall' }))).toContain('wall.split {');
    expect(textOf(await c.call('dry_run', { help: 'move' }))).toContain('{"op":"move"');
    expect(textOf(await c.call('dry_run', { help: 'ops move' }))).toContain('{"op":"move"');
    expect(textOf(await c.call('dry_run', { help: 'nope' }))).toContain("no op or family 'nope'. Operations by family");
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
    expect(summary.legend).toMatch(/^@[\w-]{12}$/);   // a handle to this session's copy, not the temporary file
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
    expect((await readdir(dir)).sort()).toEqual(['house.history', 'house.yaml']);   // the snapshot before the agent's change (#306); no lock or temporary file left
    await c.close();
  });
});

describe('proposals', () => {
  // wall 0 goes and every later wall moves up; 'widen' names a window by position and stands alone
  const input = { title: 'Open the south side', reason: 'More light', groups: [
    { id: 'open', ops: [{ op: 'wall.delete', wall: 'ground.walls[0]', drop_refs: true }] },
    { id: 'widen', ops: [{ op: 'opening.set', opening: 'ground.walls[3].openings[0]', width: 1.3 }] },
    { id: 'after', requires: ['open'], ops: [{ op: 'opening.set', opening: 'ground.walls[1].openings[0]', width: 0.7 }] },
  ] };
  const id = 'open-the-south-side';
  const HEALTH = resolve(import.meta.dir, 'fixtures/health/house.yaml');
  /** Two copies of one house: one for the tool, one for `home-studio propose`, which must answer alike. */
  async function pair(name: string) {
    const dir = join(base, name), twin = join(base, name + '-cli');
    for (const d of [dir, twin]) { await mkdir(d); await copyFile(HEALTH, join(d, 'house.yaml')); }
    const file = join(dir, 'house.yaml'), other = join(twin, 'house.yaml');
    const revision: string = JSON.parse((await cli('inspect', file)).out).revision;
    return { dir, file, other, revision };
  }
  // the two proposals are made at different moments
  const timeless = (value: unknown) => JSON.parse(JSON.stringify(value), (k, v) => (k === 'created' ? undefined : v));

  test('a read-only server stages and reviews like the CLI, and cannot decide', async () => {
    const { dir, file, other, revision } = await pair('propose');
    const c = await start(dir).init(), before = await readFile(file);
    const call = (args: object) => c.call('proposal', args);
    const same = async (args: object, ...argv: string[]) => {
      const [got, want] = await Promise.all([call(args).then(json), cli('propose', other, ...argv).then((r) => JSON.parse(r.out))]);
      expect(timeless(got)).toEqual(timeless(want));
      return got;
    };
    const create = { action: 'create', expect: revision, proposal: input };
    const [made, byTool] = await Promise.all([cliIn(JSON.stringify(input), 'propose', other, 'create', '--expect', revision).then((r) => JSON.parse(r.out)), call(create).then(json)]);
    expect(timeless(byTool)).toEqual(timeless(made));
    expect(made.id).toBe(id);
    // a model sends what it was looking at: create ignores it
    expect(json(await call({ ...create, expect: 'stale', floor: 'ground', preview: true })).error).toMatchObject({ code: 'stale_revision' });
    // these only read, so they run side by side
    const [, , , , needs, unknown, none] = await Promise.all([
      same({ action: 'list' }, 'list'),
      same({ action: 'show', id, ops: true }, 'show', id, '--ops'),
      same({ action: 'show', id, groups: 'widen' }, 'show', id, '--groups', 'widen'),
      same({ action: 'check', id }, 'check', id),
      same({ action: 'show', id, groups: 'after' }, 'show', id, '--groups', 'after'),
      same({ action: 'show', id, groups: 'nope' }, 'show', id, '--groups', 'nope'),
      same({ action: 'show', id: 'none' }, 'show', 'none'),
    ]);
    expect(needs.error).toMatchObject({ code: 'missing_dependency', groups: ['open', 'after'] });
    expect(unknown.error).toMatchObject({ code: 'not_found', groups: ['open', 'widen', 'after'] });
    expect(none.error.code).toBe('not_found');
    expect(json(await call({ ...create, expect: 'stale' })).error).toMatchObject({ code: 'stale_revision', revision });

    const png = join(base, 'proposal.png');
    const [shown] = await Promise.all([call({ action: 'show', id, preview: true }), cli('propose', other, 'show', id, '--preview', png)]);
    expect(shown.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Buffer.from(shown.content[0].data, 'base64').equals(await readFile(png))).toBe(true);
    expect(json(shown).preview).toMatchObject({ view: 'plan' });
    expect(json(shown).preview.file).toBeUndefined();

    for (const [args, says] of [[{ action: 'show' }, 'needs a proposal id'], [{ action: 'list', id }, 'unexpected argument'], [{ action: 'list', rebase: true }, 'no flag --rebase'],
      [{ action: 'create', expect: revision }, 'only that'], [{ action: 'show', id, floor: 'ground' }, 'floor needs preview'], [{ action: 'list', preview: true }, 'preview is for show']] as const) {
      expect(json(await call(args)).error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining(says) });
    }
    const stored = await readFile(join(dir, '.home-studio/proposals', id + '.json'), 'utf8');
    for (const action of ['accept', 'reject', 'undo']) {
      const r = await call({ action, id, expect: revision });
      expect(r.isError).toBe(true);
      expect(json(r).error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('create, list, show, check') });
    }
    expect((await readFile(file)).equals(before)).toBe(true);
    expect(await readFile(join(dir, '.home-studio/proposals', id + '.json'), 'utf8')).toBe(stored);
    await c.close();
  });

  test('with --write: part of a proposal is accepted as the CLI does it, and undone to the exact bytes', async () => {
    const { dir, file, other, revision } = await pair('decide');
    const c = await start(dir, '--write').init(), before = await readFile(file);
    const call = async (args: object) => json(await c.call('proposal', args));
    const propose = async (...argv: string[]) => JSON.parse((await cli('propose', other, ...argv)).out);
    await Promise.all([call({ action: 'create', expect: revision, proposal: input }), cliIn(JSON.stringify(input), 'propose', other, 'create', '--expect', revision)]);

    expect((await call({ action: 'accept', id })).error.message).toContain('accept needs expect');
    expect((await call({ action: 'accept', id, expect: 'stale' })).error).toMatchObject({ code: 'stale_revision', revision });
    const refused = await call({ action: 'accept', id, expect: revision });
    expect(refused.error).toMatchObject({ code: 'drop_refs_required', lost: [{ ref: 'binary_sensor.living_window' }] });
    expect(refused).toEqual(await propose('accept', id, '--expect', revision));
    expect((await readFile(file)).equals(before)).toBe(true);

    const accepted = await call({ action: 'accept', id, expect: revision, groups: 'widen' });
    expect(accepted).toEqual(await propose('accept', id, '--expect', revision, '--groups', 'widen'));
    expect(accepted).toMatchObject({ status: 'accepted', groups: ['widen'], left: ['open', 'after'] });
    expect((await readFile(file)).equals(await readFile(other))).toBe(true);
    expect((await readFile(file)).equals(before)).toBe(false);

    expect(await call({ action: 'undo', id })).toEqual(await propose('undo', id));
    expect((await readFile(file)).equals(before)).toBe(true);
    expect(await call({ action: 'undo', id })).toEqual(await propose('undo', id));   // once only

    // dropping the binding takes an explicit yes; a house changed afterwards is not undone over
    await call({ action: 'create', expect: revision, proposal: input });
    const second = id + '-2';
    const all = await call({ action: 'accept', id: second, expect: revision, drop_refs: true });
    expect(all.lost).toMatchObject([{ ref: 'binary_sensor.living_window' }]);
    await writeFile(file, (await readFile(file, 'utf8')) + '# by hand\n');
    expect((await call({ action: 'undo', id: second })).error.code).toBe('stale_revision');

    const now = json(await c.call('inspect')).revision;
    await call({ action: 'create', expect: now, proposal: { title: 'Move the sofa', reason: 'x', ops: [{ op: 'move', id: 'sofa', at: [1, 1] }] } });
    const bytes = await readFile(file);
    expect(await call({ action: 'reject', id: 'move-the-sofa', note: 'no' })).toMatchObject({ status: 'rejected' });
    expect((await readFile(file)).equals(bytes)).toBe(true);
    expect((await readdir(dir)).sort()).toEqual(['.home-studio', 'house.history', 'house.yaml']);   // no lock or temporary file left
    await c.close();
  });

  test('the proposals folder cannot lead out of the project', async () => {
    const elsewhere = join(base, 'elsewhere');
    await mkdir(join(elsewhere, 'proposals'), { recursive: true });
    const create = { action: 'create', proposal: input };
    for (const [name, link] of [['dot', '.home-studio'], ['sub', '.home-studio/proposals'], ['dangling', '.home-studio'], ['file', `.home-studio/proposals/${id}.undo`]] as const) {
      const { dir, file, revision } = await pair('linked-' + name), before = await readFile(file);
      await mkdir(resolve(dir, link, '..'), { recursive: true });
      await symlink(name === 'dot' ? elsewhere : name === 'sub' ? join(elsewhere, 'proposals') : name === 'file' ? join(elsewhere, 'stolen') : join(base, 'nowhere'), join(dir, link));
      const c = await start(dir, '--write').init();
      // creating through the server, the rest as the server's process runs them
      expect([name, json(await c.call('proposal', { ...create, expect: revision })).error?.code]).toEqual([name, 'path_refused']);
      for (const args of [{ ...create, expect: revision }, { action: 'list' }, { action: 'show', id }, { action: 'check', id, rebase: true },
        { action: 'accept', id, expect: revision }, { action: 'reject', id }, { action: 'undo', id }]) {
        expect([name, args.action, await refusal(dir, 'proposal', args)]).toEqual([name, args.action, 'path_refused']);
      }
      expect((await readFile(file)).equals(before)).toBe(true);
      await c.close();
    }
    expect(await readdir(elsewhere, { recursive: true })).toEqual(['proposals']);
  });
});

describe('recipes and house knowledge', () => {
  const RECIPE_HOUSE = resolve(import.meta.dir, 'fixtures/recipes/house.yaml');   // public
  const GRAPH = resolve(import.meta.dir, 'fixtures/graph');                       // public, synthetic
  async function folder(name: string, files: Record<string, string>) {
    const dir = join(base, name);
    await mkdir(dir, { recursive: true });
    for (const [to, from] of Object.entries(files)) await copyFile(from, join(dir, to));
    return dir;
  }

  test('recipe: the CLI results, proposals without --write, writing only with it', async () => {
    const dir = await folder('recipes', { 'house.yaml': RECIPE_HOUSE }), file = join(dir, 'house.yaml');
    const before = await readFile(file, 'utf8');
    const readOnly = await start(dir).init(), writing = await start(dir, '--write').init();
    expect(textOf(await readOnly.call('recipe', { action: 'list' }))).toBe((await cli('recipe', 'list')).out);
    expect(textOf(await readOnly.call('recipe', { action: 'show', name: 'stairs' }))).toBe((await cli('recipe', 'show', 'stairs')).out);
    const params = { wall: 'south' };
    expect(textOf(await readOnly.call('recipe', { action: 'dry_run', name: 'kitchen-run', params }))).toBe((await cli('recipe', 'run', file, 'kitchen-run', '--wall', 'south')).out);
    const revision = json(await readOnly.call('inspect')).revision;
    for (const [args, code] of [
      [{ action: 'apply', name: 'kitchen-run', params, expect: revision }, 'invalid_input'],   // not offered without --write
      [{ action: 'propose', name: 'kitchen-run', params }, 'invalid_input'],
      [{ action: 'propose', name: 'kitchen-run', params, expect: 'old' }, 'stale_revision'],
      [{ action: 'dry_run', name: 'nope' }, 'not_found'],
      [{ action: 'dry_run', name: 'kitchen-run', params: { wall: { a: 1 } } }, 'invalid_input'],
    ] as const) expect(json(await readOnly.call('recipe', args)).error.code).toBe(code);
    const staged = json(await readOnly.call('recipe', { action: 'propose', name: 'kitchen-run', params, expect: revision }));
    expect(staged.dryRun).toBe(true);
    expect(json(await readOnly.call('proposal', { action: 'check', id: staged.proposal })).ok).toBe(true);
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(json(await writing.call('recipe', { action: 'apply', name: 'kitchen-run', params })).error.code).toBe('invalid_input');
    const done = json(await writing.call('recipe', { action: 'apply', name: 'kitchen-run', params, expect: revision }));
    expect(done.dryRun).toBe(false);
    expect(json(await writing.call('inspect')).revision).toBe(done.revision);
    await readOnly.close(); await writing.close();
  }, 120000);   // two servers and four CLI runs: about 16 s alone, more beside the other checks

  test('recipe: bathroom, corner kitchen, terrace, garage, room devices and measured floor, same as the CLI', async () => {
    const dir = await folder('recipes-more', { 'house.yaml': RECIPE_HOUSE }), file = join(dir, 'house.yaml');
    const before = await readFile(file, 'utf8');
    const c = await start(dir).init();
    for (const [name, params] of [['bathroom', { room: 'living' }], ['kitchen-corner', { walls: 'north,east' }], ['terrace', { wall: 'east' }], ['garage', { side: 'e' }],
      ['room-devices', { room: 'ground/living', devices: ['switch', 'socket:2'] }]] as const) {
      const args = Object.entries(params).flatMap(([k, v]) => [`--${k}`, String(v)]);
      expect(textOf(await c.call('recipe', { action: 'dry_run', name, params }))).toBe((await cli('recipe', 'run', file, name, ...args)).out);
    }
    // the measured floor takes its rooms as JSON objects
    const params = { floor: 'loft', rooms: [{ name: 'Den', width: 3, depth: 2 }] };
    const floor = json(await c.call('recipe', { action: 'dry_run', name: 'measured-floor', params }));
    expect(floor.problems).toBeDefined();
    expect(floor.ops.filter((o: any) => o.op === 'wall.add')).toHaveLength(4);
    expect(await readFile(file, 'utf8')).toBe(before);
    await c.close();
  }, 120000);

  test('knowledge: the CLI answers, snapshot files only from the folder', async () => {
    const dir = await folder('graph', { 'house.yaml': join(GRAPH, 'house.yaml'), 'snap.json': join(GRAPH, 'snap-main.json'), 'links.json': join(GRAPH, 'links.json') });
    await copyFile(join(GRAPH, 'snap-main.json'), join(outside, 'snap.json'));
    await symlink(join(outside, 'snap.json'), join(dir, 'link.json'));
    await writeFile(join(dir, 'broken.json'), 'SECRET-not-json');
    const c = await start(dir).init();
    const args = { ask: 'windows', snapshot: ['snap.json'], links: 'links.json', limit: 2 };
    const got = json(await c.call('knowledge', args));
    expect(got.result.rows.length).toBe(2);
    const same = JSON.parse((await cli('query', join(dir, 'house.yaml'), 'graph', 'find', 'windows', '--limit', '2',
      '--snapshot', join(dir, 'snap.json'), '--links', join(dir, 'links.json'), '--json')).out);
    expect(got).toEqual(same);
    expect(json(await c.call('knowledge', { ...args, cursor: got.result.next })).result.rows[0].id).not.toBe(got.result.rows[0].id);
    for (const snapshot of ['../outside/snap.json', join(outside, 'snap.json'), 'link.json', 'house.yaml'])
      for (const key of ['snapshot', 'links']) expect(json(await c.call('knowledge', { ask: 'windows', [key]: key === 'links' ? snapshot : [snapshot] })).error.code).toBe('path_refused');
    const broken = textOf(await c.call('knowledge', { ask: 'windows', snapshot: ['broken.json'] }));
    expect(broken).toContain('not a readable');
    expect(broken).not.toContain('SECRET');
    expect(broken).not.toContain(dir);
    expect(json(await c.call('knowledge', { ask: 'batteries', room: '--write' })).error.code).toBe('invalid_input');
    await c.close();
  });

  test('--hide-ha: no Home Assistant name from a snapshot leaves the server, and the agent cannot switch it off', async () => {
    const dir = await folder('hidden', { 'house.yaml': join(GRAPH, 'house.yaml'), 'snap.json': join(GRAPH, 'snap-main.json') });
    const c = await start(dir, '--hide-ha').init();
    const snap = JSON.parse(await readFile(join(dir, 'snap.json'), 'utf8')), before = await readFile(join(dir, 'house.yaml'), 'utf8');
    const names = [...snap.devices.flatMap((d: any) => [d.id, d.name]), ...snap.entities.flatMap((e: any) => [e.entity_id, e.name])].filter((x: any) => typeof x === 'string' && x.length > 3 && !before.includes(x));
    expect(names.length).toBeGreaterThan(3);      // the house's own names and ids are not hidden
    for (const ask of ['batteries', 'entities', 'links', 'windows']) {
      const said = textOf(await c.call('knowledge', { ask, snapshot: ['snap.json'], limit: 100 }));
      expect(JSON.parse(said).result.snapshots).toHaveLength(1);
      expect(names.filter((n: string) => said.includes(`"${n}"`) || said.includes(`:${n}"`) || said.includes(`:${n} `))).toEqual([]);
    }
    for (const [tool, args] of [['health', { snapshot: ['snap.json'] }], ['knowledge', { ask: 'find', text: 'windows', snapshot: ['snap.json'] }], ['knowledge', { ask: 'completeness', snapshot: ['snap.json'] }]] as const)
      expect([tool, json(await c.call(tool, args)).error?.code]).toEqual([tool, 'hidden']);
    expect(json(await c.call('knowledge', { ask: 'find', text: 'windows' })).result.ran).not.toBe(false);
    expect((await c.request('tools/list')).result.tools.map((t: any) => t.name)).not.toContain('place_guide');
    expect(await readFile(join(dir, 'house.yaml'), 'utf8')).toBe(before);
    await c.close();
  }, 60000);

  test('knowledge find (O6): a phrase or a filter, questions before running', async () => {
    const FIND = resolve(import.meta.dir, 'fixtures/find');
    const dir = await folder('find', { 'house.yaml': join(FIND, 'house.yaml'), 'snap.json': join(FIND, 'snap.json') });
    const c = await start(dir).init();
    const got = json(await c.call('knowledge', { ask: 'find', text: 'west-facing open windows', snapshot: ['snap.json'] }));
    expect(got.result.rows.map((r: any) => r.id)).toEqual(['ground.walls[3].openings[0]', 'upper.walls[3].openings[1]']);
    const asked = json(await c.call('knowledge', { ask: 'find', text: 'lamps in the bedroom' }));
    expect([asked.result.ran, asked.result.questions[0].options.length]).toEqual([false, 3]);
    expect(json(await c.call('knowledge', { ask: 'find', filter: { kind: ['lamp'], near: { target: 'entrance' } } })).result.total).toBe(1);
    expect(json(await c.call('knowledge', { ask: 'find' })).error.code).toBe('invalid_input');
    expect(json(await c.call('knowledge', { ask: 'find', text: 'windows', snapshot: ['../outside/snap.json'] })).error.code).toBe('path_refused');
    await c.close();
  });
});

describe('health with a snapshot and the 3D view', () => {
  test('health reads snapshots from the folder only, with the CLI results', async () => {
    const dir = join(base, 'health-snap'); await mkdir(dir);
    const fixtures = resolve(import.meta.dir, 'fixtures/health');   // public, synthetic
    await copyFile(join(fixtures, 'house.yaml'), join(dir, 'house.yaml'));
    await copyFile(join(fixtures, 'snap.json'), join(dir, 'snap.json'));
    await copyFile(join(fixtures, 'snap.json'), join(outside, 'health.json'));
    await symlink(join(outside, 'health.json'), join(dir, 'link.json'));
    await writeFile(join(dir, 'broken.json'), 'SECRET-not-json');
    await writeFile(join(dir, 'odd.json'), '{"SECRET": 1}');
    const c = await start(dir).init(), file = join(dir, 'house.yaml');
    const want = JSON.parse((await cli('health', file, '--snapshot', join(dir, 'snap.json'), '--json')).out);
    const got = json(await c.call('health', { snapshot: ['snap.json'], json: true }));
    expect(got).toEqual(want);
    expect(got.issues.some((i: any) => i.source === 'ha')).toBe(true);
    expect(textOf(await c.call('health', { snapshot: ['snap.json'] }))).toBe((await cli('health', file, '--snapshot', join(dir, 'snap.json'))).out);
    for (const name of ['../outside/health.json', join(outside, 'health.json'), 'link.json', 'house.yaml'])
      expect([name, json(await c.call('health', { snapshot: [name] })).error?.code]).toEqual([name, 'path_refused']);
    expect(json(await c.call('health', { snapshot: Array(5).fill('snap.json') })).error.code).toBe('invalid_input');
    for (const name of ['broken.json', 'odd.json']) {
      const said = textOf(await c.call('health', { snapshot: ['snap.json', name] }));
      expect(said).toContain(`'${name}' is not a readable`);
      expect(said).not.toContain('SECRET');
      expect(said).not.toContain(dir);
    }
    await c.close();
  });

  // No Chrome starts here: test/browser/mcp-preview.ts draws, cancels and shuts down with a real one.
  test('a 3D preview refuses what it cannot draw, and says when Chrome cannot start', async () => {
    env.CODEX_SANDBOX = 'seatbelt';   // launchChrome refuses
    delete env.HS_ALLOW_SANDBOXED_CHROME;
    try {
      const c = await start().init();
      expect(json(await c.call('preview', { view: 'iso' })).error).toMatchObject({ code: 'render_failed', message: expect.stringContaining('needs Chrome') });
      for (const [args, says] of [[{ view: 'iso', focus: 'living' }, 'is a room'], [{ view: 'iso', bounds: '0,0,1,1' }, '--view plan'], [{ view: 'iso', floor: 'site' }, '--view plan'],
        [{ view: 'iso', pixels: 2e9 }, 'pixels'], [{ view: '3d' }, 'must be one of']] as const)
        expect(json(await c.call('preview', args)).error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining(says) });
      await c.close();
    } finally { delete env.CODEX_SANDBOX; }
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
    const tools = [['inspect', {}], ['query', { command: 'violations' }], ['health', {}], ['preview', {}],
      ['dry_run', { ops }], ['apply', { ops, expect: revision }], ['proposal', { action: 'list' }]] as const;
    for (const name of ['../outside/secret.yaml', join(outside, 'secret.yaml'), 'sub/../../outside/secret.yaml', '../outside/none.yaml',
      'link.yaml', 'linkdir/secret.yaml', 'notes.txt', '/etc/hosts']) {
      for (const [tool, args] of tools) expect([name, tool, await refusal(project, tool, { ...args, house: name })]).toEqual([name, tool, 'path_refused']);
    }
    // and every tool through the server
    await Promise.all(tools.map(async ([tool, args]) => {
      expect([tool, json(await c.call(tool, { ...args, house: 'linkdir/secret.yaml' })).error?.code]).toEqual([tool, 'path_refused']);
    }));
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
