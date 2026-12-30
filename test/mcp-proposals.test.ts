// `home-studio mcp` (#238): the server as a process, spoken to over stdio. Results are compared with the CLI's.
// Here: proposals. The client and the made-up project are in mcp-client.ts.
import { beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFile, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { json, mcpProject, refusal } from './mcp-client.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const { start, cli, cliIn, house, dirs } = mcpProject();
let base: string, project: string;
beforeAll(() => { ({ base, project } = dirs()); });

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
