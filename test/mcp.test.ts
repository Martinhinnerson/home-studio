// `home-studio mcp` (#238): the server as a process, spoken to over stdio. Results are compared with the CLI's.
// Here: the protocol, writing, the limits of the project folder, and cancelling. The client and the made-up project are in mcp-client.ts.
import { beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFile, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FIXTURE, json, mcpProject, refusal } from './mcp-client.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const { start, cli, cliIn, house, dirs } = mcpProject();
let base: string, project: string, outside: string;
beforeAll(() => { ({ base, project, outside } = dirs()); });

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
