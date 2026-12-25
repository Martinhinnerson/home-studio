// bun run worker start <task-id> --by <name> [--note <name>]
// Everything a parallel worker needs, in one step: claims the task (shared list), makes a worktree and branch from
// current local main, installs, and starts docs/handoffs/<id>.md from the template. Undone again if a step fails.
// Exit codes as `task`: 1 error, 2 no such task, 3 taken, 5 needs-owner.
// bun run worker prune [--remove] [--release-claims] [--older-than <hours>]: see tools/prune.ts (a dry run without a flag).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { caseClashes, git, lines, mainCheckout, sharedTasksDir } from '../src/tasks/repo.ts';
import { getTask, slugify, takeTask, TaskError, updateTask } from '../src/tasks/store.ts';
import { run } from './check-tree.ts';
import { prune } from './prune.ts';

export interface StartOptions { root: string; id: number; by: string; note?: string; install?: (dir: string) => boolean; log?: (s: string) => void }
const RESERVED = ['readme', 'current', 'template'];

export async function startWorker(o: StartOptions): Promise<{ path: string; branch: string; note: string }> {
  const log = o.log ?? console.log, fail = (m: string): never => { throw new TaskError(m, 'invalid'); };
  const main = mainCheckout(o.root) ?? fail('not in a git checkout of this repository');
  const tasks = sharedTasksDir(o.root), task = getTask(tasks, o.id);
  if (task.labels.includes('needs-owner')) throw new TaskError(`task ${o.id} is labelled needs-owner`, 'forbidden');
  if (o.note && !/^[A-Za-z0-9][\w.-]*$/.test(o.note)) fail(`bad note name ${o.note}`);
  const base = git(main, 'rev-parse', '--verify', 'refs/heads/main').out.trim() || fail('no local branch main');

  // On this disk readme.md IS README.md: never start a note, branch or folder whose name differs from another only by case.
  const notes = lines(git(main, 'ls-tree', '--name-only', `${base}:docs/handoffs`).out).concat(existsSync(join(main, 'docs/handoffs')) ? readdirSync(join(main, 'docs/handoffs')) : []);
  let note = `${o.note ?? o.id}.md`;
  const clash = caseClashes(note, notes)[0] ?? (RESERVED.includes(note.slice(0, -3).toLowerCase()) ? note : undefined);
  if (clash) { log(`worker: warning: a note called ${note} would overwrite ${clash}; using ${o.id}.md`); note = `${o.id}.md`; }
  const folder = join(main, '.claude/worktrees');
  const used = [...lines(git(main, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').out), ...(existsSync(folder) ? readdirSync(folder) : [])];
  const wanted = `${o.id}-${slugify(o.by)}`;
  let branch = wanted;
  for (let n = 2; used.some((u) => u.toLowerCase() === branch.toLowerCase()); n++) branch = `${wanted}-${n}`;
  if (branch !== wanted) log(`worker: warning: ${wanted} exists already (ignoring case); using ${branch}`);

  await takeTask(tasks, o.id, o.by);                               // the claim: two workers cannot both pass this
  const path = join(folder, branch);
  let made = false;
  try {
    mkdirSync(folder, { recursive: true });
    const r = git(main, 'worktree', 'add', '-q', '-b', branch, path, base);
    if (!r.ok) fail(`git worktree failed: ${r.err.trim()}`);
    made = true;
    if (!(o.install ?? ((dir) => run(['bun', 'install', '--frozen-lockfile'], dir, true)))(path)) fail('bun install failed');
    const file = join(path, 'docs/handoffs', note);
    if (existsSync(file)) log(`worker: docs/handoffs/${note} exists from earlier work: read it, then update its first line`);
    else {
      const template = readFileSync(join(path, 'docs/handoffs/template.md'), 'utf8');
      writeFileSync(file, template.replace(/^#.*/, () => `# ${o.id} — active`)
        .replace(/^- Goal.*/m, () => `- Goal and user constraints: #${o.id} ${task.title}`)
        .replace(/^- Owner.*/m, () => `- Owner and files in progress: ${o.by}, branch ${branch} from main ${base.slice(0, 7)}`), { flag: 'wx' });
    }
  } catch (e) {
    if (made) { git(main, 'worktree', 'remove', '--force', path); git(main, 'branch', '-D', branch); }   // both made just above
    await updateTask(tasks, o.id, { by: o.by, status: 'open', note: 'worker start failed; released' });
    throw e;
  }
  log(`worktree: ${path}
branch:   ${branch} (from main ${base.slice(0, 7)})
note:     docs/handoffs/${note}
task:     #${o.id} ${task.title} (bun run task show ${o.id})
Rules: work only in this worktree. Never push, never edit the main checkout. Keep the note under 30 lines, its
first line saying active, paused, blocked or complete. Do not commit tasks/ (the list is shared, in the main checkout).
Commit with: bun run checkpoint -m "..." [--browser] <paths>. The lead lands it: bun run land ${branch} -m "..."`);
  return { path, branch, note };
}

const USAGE = `usage: bun run worker start <task-id> --by <name> [--note <name>]
       bun run worker prune [--remove] [--release-claims] [--older-than <hours>]`;

async function pruneCommand(args: string[]): Promise<void> {
  let remove = false, releaseClaims = false, hours: number | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--remove') remove = true;
    else if (args[i] === '--release-claims') releaseClaims = true;
    else if (args[i] === '--older-than' && Number(args[i + 1]) >= 1) hours = Number(args[++i]);   // under an hour, a worker may still be at it
    else { console.error(USAGE); process.exit(1); }
  }
  await prune({ root: resolve(import.meta.dir, '..'), remove, releaseClaims, hours });
}

if (import.meta.main && process.argv[2] === 'prune') await pruneCommand(process.argv.slice(3));
else if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2), opt: Record<string, string> = {}, pos: string[] = [];
  for (let i = 0; i < rest.length; i++) if (rest[i] === '--by' || rest[i] === '--note') opt[rest[i].slice(2)] = rest[++i] ?? ''; else pos.push(rest[i]);
  const id = Number((pos[0] ?? '').replace(/^#/, ''));
  if (cmd !== 'start' || pos.length !== 1 || !Number.isInteger(id) || id < 1 || !opt.by) { console.error(USAGE); process.exit(1); }
  try { await startWorker({ root: resolve(import.meta.dir, '..'), id, by: opt.by, note: opt.note && basename(opt.note, '.md') }); }
  catch (e) {
    if (!(e instanceof TaskError)) throw e;
    console.error(`worker: ${e.message}`);
    process.exit({ 'not-found': 2, taken: 3, forbidden: 5, invalid: 1, conflict: 1 }[e.code]);
  }
}
