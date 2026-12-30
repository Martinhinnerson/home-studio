// `home-studio mcp` (#238): the server as a process, spoken to over stdio. Results are compared with the CLI's.
// Here: recipes and house knowledge. The client and the made-up project are in mcp-client.ts.
import { beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFile, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { json, mcpProject, textOf } from './mcp-client.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const { start, cli, house, dirs } = mcpProject();
let base: string, outside: string;
beforeAll(() => { ({ base, outside } = dirs()); });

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
