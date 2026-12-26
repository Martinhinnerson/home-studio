// The tools several agents share: tasks across worktrees, worker start, land, handoff, check slots.
// Everything runs in temporary repositories; the real checkout is never touched.
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test, setDefaultTimeout } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { caseClashes, git, mainCheckout, sharedTasksDir } from '../src/tasks/repo.ts';
import { createTask, getTask } from '../src/tasks/store.ts';
import { compact } from '../tools/handoff.ts';
import { land, LandError } from '../tools/land.ts';
import { onlyTimeouts } from '../tools/run-checks.ts';
import { acquireSlot, openSlots } from '../tools/slots.ts';
import { startWorker } from '../tools/worker.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const repo = resolve(import.meta.dir, '..');
let tmp: string, main: string;
const g = (cwd: string, ...a: string[]) => { const r = git(cwd, ...a); if (!r.ok) throw new Error(`git ${a.join(' ')}: ${r.err}${r.out}`); return r.out.trim(); };
const put = (root: string, files: Record<string, string>) => { for (const [f, s] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); } };
const commit = (root: string, files: Record<string, string>, m = 'change') => { put(root, files); g(root, 'add', '-A'); g(root, 'commit', '-qm', m); return g(root, 'rev-parse', 'HEAD'); };
const worktree = (name: string) => { const path = join(tmp, name); g(main, 'worktree', 'add', '-q', '-b', name, path, 'main'); return path; };

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'hs-agents-')));
  main = join(tmp, 'main');
  mkdirSync(main);
  g(main, 'init', '-qb', 'main');
  g(main, 'config', 'user.name', 'Test'); g(main, 'config', 'user.email', 'test@example.com');
  g(main, 'config', 'merge.autostash', 'true');              // land must not stash even where the user has this on
  commit(main, {
    '.gitignore': 'node_modules\nignored.txt\ntasks/.ids/\ntasks/.locks/\n.claude/worktrees/\n', 'a.txt': 'one\n', 'b.txt': 'b\n', 'c.txt': 'c\n', 'tasks/README.md': '# Tasks\n',
    'docs/handoffs/README.md': '# Switching agents\n', 'docs/handoffs/current.md': '# Current handoff\n- old entry\n- middle entry\n- last entry\n',
    'docs/handoffs/template.md': readFileSync(join(repo, 'docs/handoffs/template.md'), 'utf8'), 'docs/handoffs/5.md': '# 5 — complete\n',
  }, 'start');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

// ---- tasks --------------------------------------------------------------------------------------

test('two worktrees share claims and ids in the main checkout', async () => {
  cpSync(join(repo, 'src/tasks'), join(main, 'src/tasks'), { recursive: true });
  commit(main, { 'src/cli/task.ts': readFileSync(join(repo, 'src/cli/task.ts'), 'utf8'), 'run.ts': "import { runTaskCli } from './src/cli/task.ts';\nawait runTaskCli(process.argv.slice(2));\n" });
  const trees = [worktree('one'), worktree('two')];
  const env = { ...process.env, HOME_STUDIO_TASKS: undefined };
  for (const t of [main, ...trees]) symlinkSync(join(repo, 'node_modules'), join(t, 'node_modules'));
  const task = async (cwd: string, args: string[], more: Record<string, string> = {}) => {
    const p = Bun.spawn(['bun', 'run.ts', ...args], { cwd, env: { ...env, ...more }, stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { out, err, code };
  };
  const added = await Promise.all(trees.map((t) => task(t, ['add', 'Same title', '--json'])));
  expect(added.map((r) => JSON.parse(r.out).id).sort()).toEqual([1, 2]);
  expect(added[0].err).toContain(`task folder: ${join(main, 'tasks')}`);
  const claims = await Promise.all(trees.map((t, i) => task(t, ['take', '1', '--by', `agent${i}`])));
  expect(claims.map((r) => r.code).sort()).toEqual([0, 3]);
  expect(readdirSync(join(trees[0], 'tasks'))).toEqual(['README.md']);
  expect((await task(main, ['list'])).err).toBe('');          // its own folder: nothing to say
  const other = join(tmp, 'other');
  expect((await task(trees[0], ['add', 'Elsewhere'], { HOME_STUDIO_TASKS: other })).code).toBe(0);
  expect(readdirSync(other)).toContain('0001-elsewhere.md');
}, 90_000);

test('a plain copy or a folder inside a repository keeps its own tasks', () => {
  const inner = join(main, 'vendor/home-studio');
  mkdirSync(inner, { recursive: true });
  expect(mainCheckout(main)).toBe(main);
  expect(mainCheckout(inner)).toBeNull();
  expect(sharedTasksDir(inner)).toBe(process.env.HOME_STUDIO_TASKS ?? join(inner, 'tasks'));
});

// ---- worker start -------------------------------------------------------------------------------

const quiet = () => { const said: string[] = []; return { said, log: (s: string) => { said.push(s); } }; };

test('worker start claims, makes the worktree and writes the note; a second start is refused', async () => {
  await createTask(join(main, 'tasks'), { title: 'Do $& it', labels: ['agent-ready'] });
  const { said, log } = quiet(), w = await startWorker({ root: main, id: 1, by: 'claude-x', install: () => true, log });
  expect(w.path).toBe(join(main, '.claude/worktrees/1-claude-x'));
  expect(g(w.path, 'rev-parse', 'HEAD')).toBe(g(main, 'rev-parse', 'main'));
  const note = readFileSync(join(w.path, 'docs/handoffs/1.md'), 'utf8');
  expect(note).toStartWith('# 1 — active\n- Goal and user constraints: #1 Do $& it\n');
  expect(getTask(join(main, 'tasks'), 1).taken_by).toBe('claude-x');
  expect(said.join('\n')).toContain(w.path);
  await expect(startWorker({ root: w.path, id: 1, by: 'codex', install: () => true, log })).rejects.toMatchObject({ code: 'taken' });
  expect(readdirSync(join(main, '.claude/worktrees'))).toEqual(['1-claude-x']);
});

test('worker start refuses needs-owner, and releases the task when a step fails', async () => {
  const tasks = join(main, 'tasks'), { log } = quiet();
  await createTask(tasks, { title: 'Ask', labels: ['needs-owner'] });
  await createTask(tasks, { title: 'Broken' });
  await expect(startWorker({ root: main, id: 1, by: 'owner', install: () => true, log })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(startWorker({ root: main, id: 2, by: 'x', install: () => false, log })).rejects.toThrow('bun install failed');
  expect(getTask(tasks, 2).status).toBe('open');
  expect(g(main, 'branch', '--list', '2-*')).toBe('');
  expect(existsSync(join(main, '.claude/worktrees/2-x'))).toBe(false);
});

test('worker start warns about names that differ only by case and never overwrites a note', async () => {
  const tasks = join(main, 'tasks'), { said, log } = quiet();
  for (const title of ['One', 'Two']) await createTask(tasks, { title });
  g(main, 'branch', '1-CLAUDE');
  const w = await startWorker({ root: main, id: 1, by: 'claude', note: 'readme', install: () => true, log });
  expect(w).toMatchObject({ branch: '1-claude-2', note: '1.md' });
  expect(said.join('\n')).toContain('would overwrite README.md');
  expect(said.join('\n')).toContain('1-claude exists already');
  expect(readFileSync(join(w.path, 'docs/handoffs/README.md'), 'utf8')).toBe('# Switching agents\n');
  expect(caseClashes('Kitchen.md', ['kitchen.md', 'Kitchen.md'])).toEqual(['kitchen.md']);
  const again = await startWorker({ root: main, id: 2, by: 'claude', note: '5', install: () => true, log });
  expect(readFileSync(join(again.path, 'docs/handoffs/5.md'), 'utf8')).toBe('# 5 — complete\n');   // an existing note is kept
});

// ---- land ---------------------------------------------------------------------------------------

const pass = async () => true;
const tryLand = async (branches: string[], check: (tree: string, changed: string[]) => Promise<boolean> = pass) => {
  const { said, log } = quiet();
  let error: LandError | null = null, sha = '';
  try { sha = await land({ root: main, branches, message: 'Land it', check, log }); } catch (e) { if (!(e instanceof LandError)) throw e; error = e; }
  // whatever happened: no temporary worktree and no stash is left behind
  expect(g(main, 'worktree', 'list')).not.toContain('hs-land-');
  expect(g(main, 'stash', 'list')).toBe('');
  return { sha, error, said: said.join('\n') };
};
const snapshot = () => [g(main, 'rev-parse', 'main'), g(main, 'status', '--porcelain')];

test('land squashes several branches into one commit and keeps unrelated uncommitted work', async () => {
  const one = worktree('one'), two = worktree('two'), base = g(main, 'rev-parse', 'main');
  commit(one, { 'a.txt': 'two\n' }); commit(one, { 'new/x.txt': 'x' }); commit(two, { 'b.txt': 'bb\n' });
  put(main, { 'c.txt': 'unfinished\n', 'own.txt': 'untracked' });
  put(main, { 'staged.txt': 'staged' }); g(main, 'add', 'staged.txt');
  let seen: string[] = [];
  const r = await tryLand(['one', 'two'], async (tree, changed) => { seen = changed; return readFileSync(join(tree, 'a.txt'), 'utf8') === 'two\n' && readFileSync(join(tree, 'c.txt'), 'utf8') === 'c\n'; });
  expect(r.error).toBeNull();
  expect(seen).toEqual(['a.txt', 'b.txt', 'new/x.txt']);
  expect(g(main, 'log', '--format=%s %P', `${base}..main`)).toBe(`Land it ${base}`);
  expect(readFileSync(join(main, 'a.txt'), 'utf8')).toBe('two\n');
  expect(readFileSync(join(main, 'c.txt'), 'utf8')).toBe('unfinished\n');
  expect(g(main, 'status', '--porcelain').split('\n').map((l) => l.trim())).toEqual(['M c.txt', 'A  staged.txt', '?? own.txt']);
});

test('land refuses when a file it would write is modified, staged, untracked or ignored in the main checkout', async () => {
  const one = worktree('one');
  commit(one, { 'a.txt': 'two\n', 'new.txt': 'n', 'dir/x.txt': 'x' });
  g(one, 'add', '-f', '.'); writeFileSync(join(one, 'ignored.txt'), 'theirs'); g(one, 'add', '-f', 'ignored.txt'); g(one, 'commit', '-qm', 'ignored');
  put(main, { 'new.txt': 'mine', 'ignored.txt': 'mine', dir: 'a file', 'a.txt': 'staged\n' });
  g(main, 'add', 'a.txt');
  writeFileSync(join(main, 'a.txt'), 'one\n');                // staged, then put back: only the index differs
  const before = snapshot(), r = await tryLand(['one'], async () => { throw new Error('refused before the slow checks'); });
  expect(r.error?.code).toBe(3);
  for (const f of ['a.txt', 'new.txt', 'ignored.txt', 'dir/x.txt']) expect(r.error!.message).toContain(`\n  ${f}`);
  expect(snapshot()).toEqual(before);
  expect(readFileSync(join(main, 'ignored.txt'), 'utf8')).toBe('mine');
});

test('land notices a file that became dirty during the checks', async () => {
  commit(worktree('one'), { 'a.txt': 'two\n' });
  const base = g(main, 'rev-parse', 'main');
  const r = await tryLand(['one'], async () => { put(main, { 'a.txt': 'someone typed\n' }); return true; });
  expect(r.error?.code).toBe(3);
  expect(g(main, 'rev-parse', 'main')).toBe(base);
  expect(readFileSync(join(main, 'a.txt'), 'utf8')).toBe('someone typed\n');
});

test('land stops with the list of conflicts, and on a failed check', async () => {
  commit(worktree('one'), { 'a.txt': 'two\n' }); commit(worktree('two'), { 'a.txt': 'three\n', 'b.txt': 'fine\n' });
  const before = snapshot(), r = await tryLand(['one', 'two']);
  expect(r.error).toMatchObject({ code: 1 });
  expect(r.error!.message).toContain('two conflicts with main plus the branches before it in:\n  a.txt\n');
  expect(r.error!.message).not.toContain('b.txt');
  expect((await tryLand(['one'], async () => false)).error).toMatchObject({ code: 1 });
  expect((await tryLand(['nope'])).error).toMatchObject({ code: 2 });
  expect(snapshot()).toEqual(before);
});

test('land merges and checks again when main moved, and gives up the second time', async () => {
  commit(worktree('one'), { 'a.txt': 'two\n' });
  let runs = 0;
  const r = await tryLand(['one'], async () => { if (!runs++) commit(main, { 'b.txt': 'moved\n' }, 'moved'); return true; });
  expect(runs).toBe(2);
  expect(r.said).toContain('main moved');
  expect(g(main, 'log', '-2', '--format=%s')).toBe('Land it\nmoved');
  commit(worktree('two'), { 'c.txt': 'two\n' });
  const again = await tryLand(['two'], async () => { commit(main, { 'b.txt': `moved ${runs++}\n` }, 'moved'); return true; });
  expect(again.error).toMatchObject({ code: 3 });
  expect(readFileSync(join(main, 'c.txt'), 'utf8')).toBe('c\n');
});

test('land refuses names that differ only by case', async () => {
  const one = worktree('one');
  // through the index: a case-insensitive disk cannot hold both files
  const blob = g(one, 'hash-object', '-w', 'a.txt');
  g(one, 'config', 'core.ignorecase', 'false');
  g(one, 'update-index', '--add', '--cacheinfo', `100644,${blob},docs/handoffs/readme.md`); g(one, 'commit', '-qm', 'note');
  const r = await tryLand(['one']);
  expect(r.error?.code).toBe(1);
  expect(r.error!.message).toContain('docs/handoffs/readme.md and docs/handoffs/README.md');
});

test('land moves main when no checkout has it open', async () => {
  commit(worktree('one'), { 'a.txt': 'two\n' });
  g(main, 'checkout', '-q', '-b', 'elsewhere');
  put(main, { 'a.txt': 'mine\n' });
  const r = await tryLand(['one']);
  expect(g(main, 'rev-parse', 'main')).toBe(r.sha);
  expect(readFileSync(join(main, 'a.txt'), 'utf8')).toBe('mine\n');
});

// ---- handoff ------------------------------------------------------------------------------------

test('the compact handoff stays under 3 KB and shows only open notes', async () => {
  const notes = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`docs/handoffs/w${i}.md`, `# w${i} — ${i % 2 ? 'complete' : 'active'} ${'long '.repeat(40)}\n`]));
  commit(main, { ...notes, 'docs/handoffs/current.md': '# Current handoff\n' + Array.from({ length: 40 }, (_, i) => `- entry ${i} ${'words '.repeat(100)}\n`).join('') });
  for (let i = 0; i < 12; i++) commit(worktree(`tree-${i}`), { [`f${i}`]: 'x', [`docs/handoffs/t${i}.md`]: `# t${i} — active\n` });
  worktree('idle');
  const tasks = join(main, 'tasks');
  for (let i = 0; i < 30; i++) {
    const t = await createTask(tasks, { title: `Task ${i} ${'title '.repeat(20)}` });
    const f = join(tasks, t.file);
    writeFileSync(f, readFileSync(f, 'utf8').replace('status: open', `status: taken\ntaken_by: agent${i}\ntaken_at: 2026-01-01T00:00:00Z`));
  }
  const text = compact(main);
  expect(Buffer.byteLength(text)).toBeLessThan(3000);
  expect(text).toContain('w0.md: w0 — active');
  expect(text).not.toContain('w1.md');
  expect(text).toContain('entry 39');
  expect(text).not.toContain('entry 37 ');
  expect(text).toContain('1 more with nothing to land');
  expect(text).toContain('older: #');
}, 90_000);

// ---- slots --------------------------------------------------------------------------------------

test('check slots: limit, order, wait message, release and longest wait', async () => {
  const dir = join(tmp, 'slots'), said: string[] = [], o = { dir, slots: 1, limit: 60, log: (s: string) => { said.push(s); } };
  const first = (await acquireSlot('first', o))!, order: string[] = [];
  const second = acquireSlot('second', o).then((r) => { order.push('second'); return r!; });
  await Bun.sleep(50);
  const third = acquireSlot('third', o).then((r) => { order.push('third'); return r!; });
  await Bun.sleep(600);
  expect(order).toEqual([]);
  expect(said[0]).toContain('second waits for one of 1');
  expect(said[0]).toContain('first (pid');
  await expect(acquireSlot('late', { ...o, wait: 0.2 })).rejects.toThrow('no free check slot for late');
  expect(await acquireSlot('stopped', { ...o, cancelled: () => true })).toBeNull();
  first(); (await second)(); (await third)();
  expect(order).toEqual(['second', 'third']);
  expect(openSlots(dir).query('select count(*) as n from slots').get()).toEqual({ n: 0 });
}, 90_000);

test('check slots: a dead holder and one far over its limit lose their slot', async () => {
  const dir = join(tmp, 'slots'), gone = Bun.spawn(['true']);
  await gone.exited;
  const db = openSlots(dir), row = (pid: number, expires: number) => db.run('insert into slots (pid, what, cwd, held, at, seen, expires) values (?, ?, ?, 1, 0, 0, ?)', [pid, 'stale', '/', expires]);
  row(gone.pid, Date.now() + 1e6);
  row(process.pid, Date.now() - 1);
  const release = await acquireSlot('next', { dir, slots: 1, limit: 60, wait: 1 });
  release!();
  expect(db.query('select count(*) as n from slots').get()).toEqual({ n: 0 });
  db.close();
});

test('check slots: a heavy check takes several, waits for them, and is not passed by light ones', async () => {
  const dir = join(tmp, 'slots'), said: string[] = [], o = { dir, slots: 3, limit: 60, log: (s: string) => { said.push(s); } }, order: string[] = [];
  const get = (name: string, weight?: number) => acquireSlot(name, { ...o, weight }).then((r) => { order.push(name); return r!; });
  const a = await get('light'), heavy = get('heavy', 3);
  await Bun.sleep(50);
  const late = get('late');
  await Bun.sleep(600);
  expect(order).toEqual(['light']);
  a();
  const h = await heavy;
  await Bun.sleep(600);
  expect(order).toEqual(['light', 'heavy']);
  h(); (await late)();
  const all = await get('more than there are', 9);     // capped, so it can still run
  all();
}, 90_000);

test('check slots: a queue file from before weights still works', async () => {
  const dir = join(tmp, 'slots');
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'slots-v1.sqlite'), { create: true });
  db.exec('create table slots (id integer primary key autoincrement, pid int, what text, cwd text, held int, at int, seen int, expires int)');
  db.run('insert into slots (pid, what, cwd, held, at, seen, expires) values (?, ?, ?, 1, 0, 0, ?)', [process.pid, 'old', '/', Date.now() + 1e6]);
  db.close();
  await expect(acquireSlot('heavy', { dir, slots: 3, limit: 60, weight: 3, wait: 0.2 })).rejects.toThrow('in use: old');
  (await acquireSlot('fits', { dir, slots: 3, limit: 60, weight: 2, wait: 1 }))!();
});

/** Runs jobs through runAll in a process of its own (its limits come from the environment). */
function checks(jobs: object[], env: Record<string, string> = {}) {
  const code = `import { runAll } from ${JSON.stringify(join(repo, 'tools/run-checks.ts'))}; process.exit(await runAll(${JSON.stringify(jobs)}, ${JSON.stringify(tmp)}) ? 0 : 1);`;
  const r = Bun.spawnSync(['bun', '-e', code], { env: { ...process.env, HOME_STUDIO_SLOTS_DIR: join(tmp, 'slots'), HOME_STUDIO_CHECK_SLOTS: '4', CHECKPOINT_JOBS: '3', CHECKPOINT_LIMIT_S: '', CHECKPOINT_KEEP_GOING: '', ...env } });
  return { code: r.exitCode, text: r.stdout.toString() + r.stderr.toString() };
}
const sh = (name: string, script: string, o: object = {}) => ({ name, cmd: ['sh', '-c', script], secs: 1, limit: 20, ...o });

test('checks: a timeout runs once more alone and is reported; a wrong result is not repeated', () => {
  mkdirSync(tmp, { recursive: true });
  const once = checks([sh('slow', 'echo x >> slow; [ $(wc -l < slow) -gt 1 ] || { echo "BROWSER TEST TIMEOUT: slow.ts: step hung"; exit 1; }'), sh('fine', 'true')]);
  expect(once.text).toContain('TIMEOUT slow');
  expect(once.text).toContain('once more, alone');
  expect(once.text).toContain('ran out of time once, passed alone: slow');
  expect(once.code).toBe(0);
  const always = checks([sh('stuck', 'echo x >> stuck; echo "BROWSER TEST TIMEOUT: stuck.ts: step hung"; exit 1')]);
  expect(always.code).toBe(1);
  expect(readFileSync(join(tmp, 'stuck'), 'utf8')).toBe('x\nx\n');
  const over = checks([sh('limit', 'echo x >> limit; [ $(wc -l < limit) -gt 1 ] || exec sleep 9', { limit: 1 })]);
  expect(over.text).toContain('over its limit of 1s; once more, alone');
  expect(over.code).toBe(0);
  const wrong = checks([sh('wrong', 'echo x >> wrong; echo AssertionError; exit 1')]);
  expect(wrong.code).toBe(1);
  expect(readFileSync(join(tmp, 'wrong'), 'utf8')).toBe('x\n');
}, 60_000);

test('checks: unit tests count as out of time only when every failure is a time limit', () => {
  const late = '(fail) a > b [30001.28ms]\n  ^ this test timed out after 30000ms.\n', wrong = '(fail) c [1.00ms]\n';
  expect(onlyTimeouts(`${late}\n 9 pass\n 1 fail\n`)).toBe(true);
  expect(onlyTimeouts(late + late)).toBe(true);
  expect(onlyTimeouts(late + wrong)).toBe(false);
  expect(onlyTimeouts(wrong)).toBe(false);
  expect(onlyTimeouts(`${late}\n 1 fail\n 1 error\n`)).toBe(false);
  expect(onlyTimeouts(' 9 pass\n 0 fail\n')).toBe(false);
});

test('checks: one heavy check of a run at a time, light ones beside it', () => {
  mkdirSync(tmp, { recursive: true });
  const mark = (n: string, w: number, first = false) => sh(n, `echo +${n} >> log; sleep 0.4; echo -${n} >> log`, { weight: w, first });
  const r = checks([mark('h1', 3), mark('h2', 3, true), mark('l1', 1), mark('l2', 1)]);
  expect(r.code).toBe(0);
  const live = new Set<string>(), log = readFileSync(join(tmp, 'log'), 'utf8').trim().split('\n');
  expect(log).toHaveLength(8);
  for (const l of log) { if (l[0] === '+') live.add(l.slice(1)); else live.delete(l.slice(1)); expect(live.has('h1') && live.has('h2')).toBe(false); }
  expect(log.indexOf('+h2')).toBeLessThan(log.indexOf('+h1'));
}, 90_000);

test('check slots: separate processes never hold more than the limit', async () => {
  const dir = join(tmp, 'slots'), log = join(tmp, 'log');
  const code = `import { acquireSlot } from ${JSON.stringify(join(repo, 'tools/slots.ts'))}; import { appendFileSync } from 'node:fs';
for (let i = 0; i < 3; i++) { const r = await acquireSlot('job', { limit: 60, log() {} }); appendFileSync(${JSON.stringify(log)}, '+'); await Bun.sleep(30); appendFileSync(${JSON.stringify(log)}, '-'); r(); }`;
  const ps = Array.from({ length: 4 }, () => Bun.spawn(['bun', '-e', code], { env: { ...process.env, HOME_STUDIO_SLOTS_DIR: dir, HOME_STUDIO_CHECK_SLOTS: '2' }, stderr: 'inherit' }));
  expect(await Promise.all(ps.map((p) => p.exited))).toEqual([0, 0, 0, 0]);
  let held = 0, most = 0;
  for (const c of readFileSync(log, 'utf8')) { held += c === '+' ? 1 : -1; most = Math.max(most, held); }
  expect(most).toBeLessThanOrEqual(2);
  expect(held).toBe(0);
}, 90_000);
