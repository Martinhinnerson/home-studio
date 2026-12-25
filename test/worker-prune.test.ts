// `worker prune` on throwaway repositories: what may go, what must stay, and that a dry run changes nothing.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git } from '../src/tasks/repo.ts';
import { createTask, getTask, releaseClaim, takeTask } from '../src/tasks/store.ts';
import { land } from '../tools/land.ts';
import { prune, staleBundles, type PruneOptions } from '../tools/prune.ts';

setDefaultTimeout(60_000);   // each test starts many git processes, slow on a loaded machine

const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const DAY = 86_400_000, HOURS_23 = 23 * 3_600_000;
const must = (cwd: string, ...a: string[]) => { const r = git(cwd, ...a); if (!r.ok) throw new Error(`git ${a.join(' ')}: ${r.err}`); return r.out; };
function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}
const commit = (cwd: string, file: string, text: string) => { write(cwd, file, text); must(cwd, 'add', '-A'); must(cwd, 'commit', '-q', '-m', file); };

function repo() {
  const main = realpathSync(mkdtempSync(join(tmpdir(), 'hs-prune-')));
  made.push(main);
  must(main, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false']]) must(main, 'config', k, v);
  commit(main, '.gitignore', 'node_modules/\nout/\n*.log\n.claude/worktrees/\ntasks/\n');
  mkdirSync(join(main, 'tasks'));
  const tree = (name: string) => {
    const path = join(main, '.claude/worktrees', name);
    must(main, 'worktree', 'add', '-q', '-b', name, path, 'main');
    return path;
  };
  return { main, tree };
}

/** A look two days later, so nothing counts as recent, with no process anywhere. */
async function look(root: string, o: Partial<PruneOptions> = {}) {
  const out: string[] = [];
  const report = await prune({ root, now: Date.now() + 2 * DAY, cwds: () => ['/'], log: (s) => out.push(s), ...o });
  const of = (name: string) => report.trees.find((t) => t.name === name)!;
  return { report, of, text: out.join('\n') };
}

describe('worker prune', () => {
  test('landed by squash is removable, also after main moved on in the same file', async () => {
    const { main, tree } = repo();
    commit(main, 'a.txt', '1\n2\n3\n4\n5\n');
    const one = tree('1-ann'), two = tree('2-bo'), open = tree('3-cy');
    commit(one, 'a.txt', 'one\n2\n3\n4\n5\n');
    commit(one, 'one.txt', 'x\n');
    commit(two, 'two.txt', 'y\n');
    commit(open, 'open.txt', 'z\n');
    await land({ root: main, branches: ['1-ann', '2-bo'], message: 'land both', check: async () => true, log: () => {} });
    let r = await look(main);
    expect(r.of('1-ann')).toMatchObject({ removable: true, reason: expect.stringContaining('all changes are in main') });
    expect(r.of('2-bo').removable).toBe(true);
    expect(r.of('3-cy')).toMatchObject({ removable: false, reason: expect.stringContaining('1 commit with changes not in main') });
    commit(main, 'a.txt', 'changed again\n2\n3\n4\n5\n');
    r = await look(main);
    expect(r.of('1-ann')).toMatchObject({ removable: true, reason: expect.stringContaining('landed in main at') });
  });

  test('never offers the temporary copy of a running land or checkpoint', async () => {
    const { main, tree } = repo();
    commit(tree('1-ann'), 'one.txt', 'x\n');
    let during: { removable: boolean; reason: string }[] = [];
    await land({ root: main, branches: ['1-ann'], message: 'land', log: () => {}, check: async () => {
      const inner = join(main, '.claude/worktrees/hs-checkpoint-abc');                  // even where workers' trees are
      must(main, 'worktree', 'add', '-q', '-b', 'hs-checkpoint-abc', inner, 'main');
      during = (await look(main)).report.trees.filter((t) => /hs-(land|checkpoint)-/.test(t.path));
      return true;
    } });
    expect(during.length).toBe(2);
    for (const t of during) expect(t).toMatchObject({ removable: false, reason: expect.stringContaining('may be running') });
  });

  test('keeps everything that holds work, or is locked', async () => {
    const { main, tree } = repo();
    commit(main, 'kept.txt', 'k\n');
    write(tree('1-dirty'), 'kept.txt', 'edited\n');
    write(tree('2-new'), 'new.txt', 'untracked\n');
    write(tree('3-ignored'), 'run.log', 'ignored, and nothing makes it again\n');
    const built = tree('4-built');
    write(built, 'out/app/x.js', '');
    write(built, 'node_modules/p/i.js', '');
    const locked = tree('5-locked'); must(main, 'worktree', 'lock', locked);
    const r = await look(main);
    const why = (name: string) => { expect(r.of(name).removable).toBe(false); return r.of(name).reason; };
    expect(why('1-dirty')).toContain('uncommitted or untracked');
    expect(why('2-new')).toContain('uncommitted or untracked');
    expect(why('3-ignored')).toContain('run.log');
    expect(r.of('4-built')).toMatchObject({ removable: true, reason: expect.stringContaining('no commits of its own') });
    expect(why('5-locked')).toBe('locked');
  });

  test('keeps everything that is in use or cannot be assessed', async () => {
    const { main, tree } = repo();
    commit(main, 'kept.txt', 'k\n');
    const detached = tree('6-detached'); must(detached, 'checkout', '-q', '--detach');
    const busy = tree('7-busy');
    const cancel = tree('8-cancel'); commit(cancel, 'c.txt', 'c\n'); rmSync(join(cancel, 'c.txt')); must(cancel, 'commit', '-q', '-am', 'undo');
    const hidden = tree('9-hidden'); must(hidden, 'update-index', '--assume-unchanged', 'kept.txt'); write(hidden, 'kept.txt', 'edited\n');
    const gone = tree('10-gone'); rmSync(gone, { recursive: true });
    const r = await look(main, { cwds: () => [join(busy, '.')] });
    const why = (name: string) => { expect(r.of(name).removable).toBe(false); return r.of(name).reason; };
    expect(why('6-detached')).toContain('detached');
    expect(why('7-busy')).toContain('running process');
    expect(why('8-cancel')).toContain('cancel each other out');
    expect(why('9-hidden')).toContain('hidden from git status');
    expect(why('10-gone')).toContain('cannot assess');
  });

  test('keeps a finished worktree that is new, that the command runs in, or when processes cannot be listed', async () => {
    const { main, tree } = repo(), built = tree('4-built');
    expect((await look(main)).of('4-built').removable).toBe(true);
    expect((await look(main, { now: Date.now() })).of('4-built').reason).toContain('changed');
    expect((await look(main, { cwds: () => null })).of('4-built').reason).toContain('cannot assess');
    expect((await look(built)).of('4-built').reason).toContain('runs in it');
  });

  test("git's housekeeping rewriting a reflog is not a change; a commit in it is", async () => {
    const { main, tree } = repo();
    const path = tree('1-ann'), log = join(main, '.git/worktrees/1-ann/logs/HEAD');
    utimesSync(log, new Date(), new Date(Date.now() + 3 * DAY));
    expect((await look(main)).of('1-ann').removable).toBe(true);
    must(path, '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'later');
    must(path, 'reset', '-q', '--hard', 'main');
    expect((await look(main, { now: Date.now() + HOURS_23 })).of('1-ann').reason).toContain('changed');
  });

  test('a dry run changes nothing; --remove takes only the removable, and keeps the branches', async () => {
    const { main, tree } = repo();
    const done = tree('5-done'), dirty = tree('6-dirty');
    write(dirty, 'new.txt', 'work\n');
    await createTask(join(main, 'tasks'), { title: 'old claim' });
    await takeTask(join(main, 'tasks'), 1, 'zed');
    write(main, 'out/app/index.html', '');
    write(main, 'out/app/index-aaaaaaaa.js', '');
    const dry = await look(main);
    expect(dry.text).toContain('Dry run: nothing changed');
    expect([existsSync(done), existsSync(join(main, 'out/app/index-aaaaaaaa.js')), getTask(join(main, 'tasks'), 1).status]).toEqual([true, true, 'taken']);
    const r = await look(main, { remove: true });
    expect(r.report.removed).toEqual([done]);
    expect([existsSync(done), existsSync(dirty), existsSync(join(main, 'out/app/index-aaaaaaaa.js'))]).toEqual([false, true, false]);
    expect(must(main, 'branch', '--list', '5-done')).toContain('5-done');
    expect(getTask(join(main, 'tasks'), 1).status).toBe('taken');               // removing never releases
  });

  test('claims: a claimed worktree stays; stale claims open only with their own flag', async () => {
    const { main, tree } = repo(), tasks = join(main, 'tasks');
    const path = tree('1-ann');
    for (const title of ['one', 'two, worked on in the same tree', 'three, for the owner']) await createTask(tasks, { title, labels: title.includes('owner') ? ['needs-owner'] : [] });
    await takeTask(tasks, 2, 'ann');
    await takeTask(tasks, 3, 'owner');
    let r = await look(main);
    expect(r.of('1-ann').reason).toContain('#2 is still claimed by ann');
    expect(r.report.claims.map((c) => [c.id, c.stale, c.releasable])).toEqual([[2, true, true], [3, true, false]]);
    expect((await look(main, { now: Date.now() })).report.claims[0].stale).toBe(false);
    utimesSync(path, new Date(), new Date(Date.now() + 2 * DAY));               // fresh work in the claimant's worktree
    expect((await look(main)).report.claims[0].stale).toBe(false);
    utimesSync(path, new Date(), new Date());
    r = await look(main, { releaseClaims: true });
    expect(r.report.released).toEqual([2]);
    expect(r.report.removed).toEqual([]);
    expect(existsSync(path)).toBe(true);
    expect(getTask(tasks, 2)).toMatchObject({ status: 'open' });
    expect(getTask(tasks, 2).taken_by).toBeUndefined();
    expect(getTask(tasks, 3).status).toBe('taken');
  });

  test('a claim taken again since it was looked at is not released', async () => {
    const tasks = mkdtempSync(join(tmpdir(), 'hs-prune-tasks-'));
    made.push(tasks);
    await createTask(tasks, { title: 'x' });
    const t = await takeTask(tasks, 1, 'ann');
    await expect(releaseClaim(tasks, 1, 'ann', '2000-01-01T00:00:00.000Z', 'n')).rejects.toThrow(/changed/);
    await expect(releaseClaim(tasks, 1, 'bo', t.taken_at!, 'n')).rejects.toThrow(/changed/);
    expect(getTask(tasks, 1).status).toBe('taken');
  });

  test('bundle files reached from the pages stay, older unreached hashed ones are listed', () => {
    const root = mkdtempSync(join(tmpdir(), 'hs-prune-app-'));
    made.push(root);
    const dir = join(root, 'out/app');
    write(dir, 'index.html', '<script src="./index-11111111.js"></script>');
    write(dir, 'build-worker.js', 'import("./sv-22222222.js")');
    write(dir, 'index-11111111.js', 'import("./chunk-33333333.js")');
    for (const f of ['sv-22222222.js', 'chunk-33333333.js', 'index-11111111.js.map', 'index-99999999.js', 'sv-88888888.js', 'notes.txt']) write(dir, f, '');
    const later = Date.now() + 2 * DAY;
    expect(staleBundles(dir, later, 24).files.map((f) => f.path.slice(dir.length + 1)).sort()).toEqual(['index-99999999.js', 'sv-88888888.js']);
    expect(staleBundles(dir, Date.now(), 24).files).toEqual([]);
    rmSync(join(dir, 'index.html'));
    expect(staleBundles(dir, later, 24)).toMatchObject({ files: [], problem: expect.stringContaining('index.html') });
  });
});
