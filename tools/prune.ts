// bun run worker prune [--remove] [--release-claims] [--older-than <hours>]
// Lists worktrees whose work is in main (or that hold none), stale task claims and unused out/app bundles. Without a
// flag nothing changes. A worktree is removable only when EVERY safety question has a clear answer: anything that
// cannot be assessed is kept. Removal is `git worktree remove` without force, and the branch is always kept.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, sep } from 'node:path';
import { git, lines, mainCheckout, nul, sharedTasksDir, worktrees, type Worktree } from '../src/tasks/repo.ts';
import { listTasks, releaseClaim, slugify, type Task } from '../src/tasks/store.ts';

export interface PruneOptions {
  /** the worktree the command runs from (never removed) */ root: string;
  remove?: boolean; releaseClaims?: boolean;
  /** hours without a change before anything counts as old (default 24) */ hours?: number;
  now?: number;
  /** the working folders of running processes; null when they cannot be listed */ cwds?: () => string[] | null;
  log?: (s: string) => void;
}
export interface Tree { name: string; path: string; branch: string | null; removable: boolean; reason: string; bytes: number | null }
export interface Claim { id: number; title: string; by: string; takenAt: string; stale: boolean; releasable: boolean; reason: string }
export interface Bundle { dir: string; files: { path: string; bytes: number }[]; problem?: string }
export interface Report { trees: Tree[]; claims: Claim[]; bundles: Bundle[]; removed: string[]; released: number[]; deleted: number }

const HOUR = 3600_000;
/** Ignored paths that are rebuilt by install and build; any other ignored file counts as someone's work. */
const REBUILDABLE = new Set(['node_modules/', 'out/', '.DS_Store']);
/** The temporary copies of a `land` or `checkpoint` that may be running: never offered, wherever they are. */
const LIVE_COPY = /(^|[\\/])hs-(land|checkpoint)-/;
/** What `bun build --splitting` names its own files: `<name>-<8 character hash>`. */
const HASHED = /^[\w-]+-[a-z0-9]{8}\.(?:js|css)(?:\.map)?$/;

const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const stat = (p: string) => { try { return lstatSync(p); } catch { return null; } };
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + sep);
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
export const size = (bytes: number | null) => bytes === null ? '?' : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.round(bytes / 1e3)} kB`;
const ago = (ms: number) => ms < HOUR ? `${Math.max(0, Math.round(ms / 60_000))} min` : ms < 48 * HOUR ? `${Math.round(ms / HOUR)} h` : `${Math.round(ms / 24 / HOUR)} days`;

function processCwds(): string[] | null {
  const r = spawnSync('lsof', ['-a', '-d', 'cwd', '-Fn'], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 60_000 });
  const found = lines(r.stdout ?? '').filter((l) => l.startsWith('n/')).map((l) => l.slice(1));
  return found.length ? found : null;
}

/** When anything under `dir` last changed (node_modules and .git left out); null when part of it cannot be read. */
function changedAt(dir: string): number | null {
  let newest = 0;
  const walk = (p: string): boolean => {
    let entries;
    try { newest = Math.max(newest, lstatSync(p).mtimeMs); entries = readdirSync(p, { withFileTypes: true }); } catch { return false; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const at = join(p, e.name);
      if (e.isDirectory()) { if (!walk(at)) return false; }
      else { const s = stat(at); if (!s) return false; newest = Math.max(newest, s.mtimeMs); }
    }
    return true;
  };
  return walk(dir) ? newest : null;
}

/** The time written in the last line of a reflog, else 0. */
function lastLogged(file: string): number {
  try { return Number(/> (\d+) [+-]\d{4}(?:\t[^\n]*)?\n*$/.exec(readFileSync(file, 'utf8'))?.[1] ?? 0) * 1000; } catch { return 0; }
}

/**
 * The last change to the worktree's files or to where its HEAD has been. The index's time is left out (a mere `git status`
 * rewrites it), and so is the reflog's (git's housekeeping rewrites every worktree's): only its last entry's time counts.
 */
function lastChange(path: string): number | null {
  const gitDir = git(path, 'rev-parse', '--path-format=absolute', '--git-dir').out.trim(), files = changedAt(path);
  if (!gitDir || files === null) return null;
  return Math.max(files, lastLogged(join(gitDir, 'logs/HEAD')), ...['HEAD', 'ORIG_HEAD'].map((f) => stat(join(gitDir, f))?.mtimeMs ?? 0));
}

/** Whether everything the branch changes is in main. `land` squashes, so its commits are not ancestors: compare contents. */
export function landed(main: string, head: string): { ok: boolean; reason: string } {
  const no = (reason: string) => ({ ok: false, reason });
  const count = git(main, 'rev-list', '--count', `refs/heads/main..${head}`);
  if (!count.ok) return no('cannot compare with main');
  const n = Number(count.out.trim());
  if (n === 0) return { ok: true, reason: 'no commits of its own' };
  const base = git(main, 'merge-base', 'refs/heads/main', head).out.trim();
  if (!base) return no('cannot compare with main (no common commit)');
  const diff = git(main, 'diff', '--name-only', '--no-renames', '-z', base, head);
  if (!diff.ok) return no('cannot compare with main');
  const files = nul(diff.out);
  if (!files.length) return no(`${plural(n, 'commit')} not in main that cancel each other out`);
  /** Merging the branch into commit c adds nothing. */
  const holds = (c: string) => {
    const merged = git(main, 'merge-tree', '--write-tree', c, head), tree = git(main, 'rev-parse', `${c}^{tree}`);
    return merged.ok && tree.ok && merged.out.split('\n')[0] === tree.out.trim();
  };
  if (holds('refs/heads/main')) return { ok: true, reason: `its ${plural(n, 'commit')}: all changes are in main` };
  // Main may have moved on in the same files since the branch landed: look for the commit that took it in.
  const later = git(main, '--literal-pathspecs', 'log', '--reverse', '--format=%H', `${base}..refs/heads/main`, '--', ...files);
  const at = later.ok ? lines(later.out).find(holds) : undefined;
  if (at) return { ok: true, reason: `its ${plural(n, 'commit')}: landed in main at ${at.slice(0, 7)}` };
  return no(`${plural(n, 'commit')} with changes not in main`);
}

/** Why a worker's claim covers this worktree: the task number in its name, or the worker's name (one worktree, several tasks). */
function claimOn(name: string, t: Task): boolean {
  const m = /^(\d+)-(.+)$/.exec(name);
  if (!m) return false;
  const who = slugify(t.taken_by ?? ''), rest = m[2];
  return Number(m[1]) === t.id || rest === who || (rest.startsWith(who + '-') && /^\d+$/.test(rest.slice(who.length + 1)));
}

interface Context { main: string; root: string; claims: Task[]; cwds: string[] | null; now: number; hours: number }

/** Keeps the worktree (with why) unless every question says it can go. */
function assess(w: Worktree, c: Context): { removable: boolean; reason: string; changed: number | null; work: string | null } {
  let changed: number | null = null, work: string | null = null;
  const keep = (reason: string) => ({ removable: false, reason, changed, work });
  const path = real(w.path);
  if (LIVE_COPY.test(path)) return keep('the temporary copy of a land or checkpoint that may be running');
  if (!existsSync(w.path)) return keep('cannot assess: its folder is missing (git worktree prune drops the record)');
  if (!inside(path, join(real(c.main), '.claude/worktrees'))) return keep('not under .claude/worktrees: left to whoever made it');
  changed = lastChange(path);
  const status = git(path, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching', '--no-renames');
  const hidden = git(path, 'ls-files', '-v', '-z');
  if (!status.ok || !hidden.ok || changed === null) return keep('cannot assess: git or the file system refused');
  const entries = nul(status.out), dirty = entries.filter((e) => !e.startsWith('!! '));
  const ignored = entries.filter((e) => e.startsWith('!! ')).map((e) => e.slice(3)).filter((f) => !REBUILDABLE.has(f) && basename(f) !== '.DS_Store');
  if (dirty.length) return keep(work = `${plural(dirty.length, 'uncommitted or untracked file')} (${dirty[0].slice(3)}${dirty.length > 1 ? ', …' : ''})`);
  if (ignored.length) return keep(work = `ignored files that no build makes again (${ignored[0]}${ignored.length > 1 ? ', …' : ''})`);
  if (nul(hidden.out).some((e) => e[0] !== 'H')) return keep('cannot assess: some files are hidden from git status (assume-unchanged or skip-worktree)');
  if (path === real(c.root)) return keep('this command runs in it');
  if (w.locked) return keep('locked');
  if (!w.branch) return keep('detached HEAD: its commits have no branch');
  const gitDir = git(path, 'rev-parse', '--path-format=absolute', '--git-dir').out.trim();
  if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'sequencer'].some((f) => existsSync(join(gitDir, f)))) return keep('a merge, rebase or similar is in progress');
  const state = landed(c.main, w.head);
  if (!state.ok) { work = state.reason; return keep(`${state.reason}; last change ${ago(c.now - changed)} ago`); }
  if (!c.cwds) return keep('cannot assess: running processes cannot be listed (lsof)');
  if (c.cwds.some((d) => inside(real(d), path))) return keep('a running process works in it');
  if (c.now - changed < c.hours * HOUR) return keep(`changed ${ago(c.now - changed)} ago; ${state.reason}`);
  const claim = c.claims.find((t) => claimOn(basename(w.path), t) || claimOn(w.branch!, t));
  if (claim) return keep(`task #${claim.id} is still claimed by ${claim.taken_by}; ${state.reason}`);
  return { removable: true, reason: `${state.reason}; last change ${ago(c.now - changed)} ago`, changed, work };
}

function sizes(paths: string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!paths.length) return out;
  const r = spawnSync('du', ['-sk', ...paths], { encoding: 'utf8', maxBuffer: 1 << 24 });
  for (const l of lines(r.stdout ?? '')) { const [kb, ...rest] = l.split('\t'); out.set(rest.join('\t'), Number(kb) * 1024); }
  return out;
}

/** Hashed files in an app build that nothing from its pages reaches any more, unchanged for `hours`. */
export function staleBundles(dir: string, now: number, hours: number): Bundle {
  const none = (problem?: string): Bundle => ({ dir, files: [], problem });
  if (!stat(dir)?.isDirectory() || !stat(dirname(dir))?.isDirectory()) return none();   // missing, or a link to somewhere else
  try {
    const names = readdirSync(dir).filter((n) => stat(join(dir, n))?.isFile()), hashed = new Set(names.filter((n) => HASHED.test(n)));
    if (!hashed.size) return none();
    if (!names.includes('index.html')) return none('cannot assess: no index.html');
    const queue = names.filter((n) => !hashed.has(n)), used = new Set(queue);   // every plainly named file is an entry
    for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
      if (!/\.(html|js|css|json)$/.test(n)) continue;
      const text = readFileSync(join(dir, n), 'utf8');
      for (const h of hashed) if (!used.has(h) && text.includes(h)) { used.add(h); queue.push(h); }
    }
    for (const n of [...used]) used.add(`${n}.map`);
    const files = [...hashed].filter((n) => !used.has(n)).map((n) => ({ path: join(dir, n), s: stat(join(dir, n))! }))
      .filter((f) => now - f.s.mtimeMs >= hours * HOUR).map((f) => ({ path: f.path, bytes: f.s.size }));
    return { dir, files };
  } catch (e) { return none(`cannot assess: ${(e as Error).message}`); }
}

export async function prune(o: PruneOptions): Promise<Report> {
  const log = o.log ?? console.log, now = o.now ?? Date.now(), hours = o.hours ?? 24;
  const main = mainCheckout(o.root);
  if (!main) throw new Error('not in a git checkout of this repository');
  const tasks = sharedTasksDir(o.root), claims = listTasks(tasks, { status: 'taken' });
  const cwds = (o.cwds ?? processCwds)();
  const context: Context = { main, root: o.root, claims, cwds, now, hours };
  const all = worktrees(main).filter((w) => real(w.path) !== real(main));
  const assessed = all.map((w) => ({ w, ...assess(w, context) }));
  const bytes = sizes(all.map((w) => w.path).filter((p) => existsSync(p)));
  const trees: Tree[] = assessed.map((a) => ({ name: basename(a.w.path), path: a.w.path, branch: a.w.branch, removable: a.removable, reason: a.reason, bytes: bytes.get(a.w.path) ?? null }));

  const claimReport: Claim[] = claims.map((t) => {
    const mine = assessed.filter((a) => claimOn(basename(a.w.path), t) || (a.w.branch && claimOn(a.w.branch, t)));
    const times = [Date.parse(t.taken_at ?? ''), ...t.log.map((e) => Date.parse(e.time)), stat(join(tasks, t.file))?.mtimeMs ?? NaN,
      stat(join(main, 'docs/handoffs', `${t.id}.md`))?.mtimeMs ?? NaN, ...mine.map((a) => a.changed ?? now)].filter((n) => !Number.isNaN(n));
    const idle = now - Math.max(...times, 0), stale = times.length > 0 && idle >= hours * HOUR;
    const owners = t.taken_by === 'owner' || t.labels.includes('needs-owner');
    const work = mine.filter((a) => a.work).map((a) => `${basename(a.w.path)} has ${a.work}`);
    const reason = [`last sign of work ${ago(idle)} ago`, mine.length ? plural(mine.length, 'worktree') : 'no worktree found', ...work, ...(owners ? ["the owner's: never released here"] : [])].join('; ');
    return { id: t.id, title: t.title, by: t.taken_by ?? '?', takenAt: t.taken_at ?? '', stale, releasable: stale && !owners && !!t.taken_by, reason };
  });

  const removing = new Set(trees.filter((t) => t.removable).map((t) => t.path));
  const bundles = [main, ...all.map((w) => w.path).filter((p) => !removing.has(p))].map((p) => staleBundles(join(p, 'out/app'), now, hours)).filter((b) => b.files.length || b.problem);

  const sum = (xs: { bytes: number | null }[]) => xs.reduce((n, x) => n + (x.bytes ?? 0), 0);
  const removable = trees.filter((t) => t.removable), kept = trees.filter((t) => !t.removable), stale = claimReport.filter((c) => c.stale);
  log(`Removable worktrees: ${removable.length} of ${trees.length} (${size(sum(removable))})`);
  for (const t of removable) log(`  ${t.name}  ${size(t.bytes)}  ${t.reason}`);
  log(`Kept worktrees: ${kept.length} (${size(sum(kept))})`);
  for (const t of kept) log(`  ${inside(real(t.path), real(main)) ? t.name : t.path}  ${size(t.bytes)}  ${t.reason}`);
  log(`Stale task claims (no sign of work for ${hours} h): ${stale.length} of ${claimReport.length}`);
  for (const c of stale) log(`  #${c.id} ${c.by}: ${c.reason}`);
  const old = bundles.flatMap((b) => b.files);
  log(`Unused app bundle files: ${old.length} (${size(sum(old))})`);
  for (const b of bundles) log(`  ${b.dir}: ${b.problem ?? `${plural(b.files.length, 'file')}, ${size(sum(b.files))}: not reached from index.html or build-worker.js, unchanged for ${hours} h`}`);

  const report: Report = { trees, claims: claimReport, bundles, removed: [], released: [], deleted: 0 };
  if (o.remove) {
    for (const t of removable) {
      const w = worktrees(main).find((x) => x.path === t.path);
      // asked again: another agent may have started using it while the others were looked at
      const again = w && assess(w, { ...context, claims: listTasks(tasks, { status: 'taken' }), cwds: (o.cwds ?? processCwds)() });
      if (!w || !again?.removable) { log(`not removed: ${t.name}: ${again?.reason ?? 'no longer a worktree'}`); continue; }
      const r = git(main, 'worktree', 'remove', w.path);
      if (r.ok) { report.removed.push(w.path); log(`removed: ${t.name} (branch ${w.branch} kept)`); }
      else log(`not removed: ${t.name}: ${r.err.trim()}`);
    }
    for (const f of old) { try { unlinkSync(f.path); report.deleted++; } catch (e) { log(`not deleted: ${f.path}: ${(e as Error).message}`); } }
    log(`Removed ${plural(report.removed.length, 'worktree')} and ${plural(report.deleted, 'bundle file')}.`);
  }
  if (o.releaseClaims) {
    for (const c of claimReport.filter((x) => x.releasable)) {
      try { await releaseClaim(tasks, c.id, c.by, c.takenAt, `released by worker prune: ${c.reason}`); report.released.push(c.id); log(`released: #${c.id} (was ${c.by})`); }
      catch (e) { log(`not released: #${c.id}: ${(e as Error).message}`); }
    }
    log(`Released ${plural(report.released.length, 'claim')}.`);
  }
  if (!o.remove && !o.releaseClaims) log('Dry run: nothing changed. --remove takes away the removable worktrees and unused bundle files (branches stay); --release-claims opens the stale claims again.');
  else if (!o.remove) log('No files removed (--remove does that).');
  return report;
}
