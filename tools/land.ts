// bun run land <branch...> -m "message" [--browser[=all]] [--if-main <commit>]
// Lands finished branches as one commit on LOCAL main (never pushes): squash-merges them in a temporary worktree of
// current main, runs checkpoint's checks there, then fast-forwards main. The checkout that has main open is only ever
// touched by that fast-forward, which is refused (nothing changed) when a file it would write is modified, staged or
// untracked there. If main moves during the checks, the whole thing is done once more on the new main.
// --if-main <commit>: refuse, changing nothing and running nothing, unless main is at that commit: for a branch whose checks
// were run beforehand on that main (bun run check:land), so that a main that has moved does not start them all again unasked.
// Exit codes: 0 landed, 1 conflict or failed check, 2 usage, 3 refused.
import { lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { caseClashes, git, lines, mainCheckout, nul, worktrees } from '../src/tasks/repo.ts';
import { checkTree } from './check-tree.ts';

export class LandError extends Error { constructor(message: string, readonly code: 1 | 2 | 3) { super(message); } }
export interface LandOptions {
  root: string; branches: string[]; message: string;
  /** refuse unless main is at this commit (any name git knows it by) */ ifMain?: string;
  /** Checks the merged tree (a worktree whose index holds it). */
  check: (tree: string, changed: string[], base: string) => Promise<boolean>;
  log?: (s: string) => void;
}
const MAIN = 'refs/heads/main';
const list = (xs: string[]) => xs.map((x) => `\n  ${x}`).join('');

function must(cwd: string, ...args: string[]): string {
  const r = git(cwd, ...args);
  if (!r.ok) throw new LandError(`git ${args[0]} failed: ${(r.err || r.out).trim()}`, 3);
  return r.out;
}
const exists = (p: string) => { try { return lstatSync(p); } catch { return null; } };

/** The files a fast-forward from base to next would write that have someone's uncommitted work in `checkout`. */
export function blockers(checkout: string, base: string, next: string): string[] {
  const of = (filter: string) => nul(must(checkout, 'diff', '--name-only', '--no-renames', '-z', `--diff-filter=${filter}`, base, next));
  const all = new Set(of('ACDMT')), removed = new Set(of('D').map((f) => f.toLowerCase()));
  const dirty = nul(must(checkout, 'status', '--porcelain=v1', '--no-renames', '--untracked-files=no', '-z')).map((e) => e.slice(3)).filter((f) => all.has(f));
  // An added path that already exists is untracked, ignored, or the same name in another case. A parent that is a file blocks too.
  const inWay = of('A').filter((f) => {
    if (removed.has(f.toLowerCase())) return false;
    if (exists(join(checkout, f))) return true;
    const parts = f.split('/');
    return parts.slice(0, -1).some((_, i) => {
      const dir = parts.slice(0, i + 1).join('/'), st = exists(join(checkout, dir));
      return !!st && !st.isDirectory() && !removed.has(dir.toLowerCase());
    });
  });
  return [...new Set([...dirty, ...inWay])].sort();
}

/** Squash-merges the branches into the temporary worktree as one commit on base. */
function integrate(tree: string, base: string, o: LandOptions, shas: string[]): string {
  o.branches.forEach((branch, i) => {
    const from = must(tree, 'merge-base', 'HEAD', shas[i]).trim();
    const of = (filter: string) => nul(must(tree, 'diff', '--name-only', '--no-renames', '-z', `--diff-filter=${filter}`, from, shas[i]));
    const removed = new Set(of('D'));
    const present = nul(must(tree, 'ls-tree', '-r', '--name-only', '-z', 'HEAD')).filter((f) => !removed.has(f));
    const added = of('A'), clashes = added.flatMap((f) => caseClashes(f, [...present, ...added]).map((e) => `${f} and ${e}`));
    if (clashes.length) throw new LandError(`${branch} adds names that differ only by case (one file on this disk); rename them:${list(clashes)}`, 1);
    const r = git(tree, 'merge', '--ff', '--squash', '--no-autostash', shas[i]);
    if (!r.ok) {
      const files = nul(git(tree, 'diff', '--name-only', '--diff-filter=U', '-z').out);
      throw new LandError(files.length
        ? `${branch} conflicts with ${i ? 'main plus the branches before it' : 'main'} in:${list(files)}\nNothing changed. In the branch's worktree run \`git merge main\`, resolve, commit, and land again.`
        : `cannot merge ${branch}: ${(r.err || r.out).trim()}`, 1);
    }
    if (!git(tree, 'diff', '--cached', '--quiet').ok) must(tree, 'commit', '-q', '-m', `squash ${branch}`);
  });
  must(tree, 'reset', '-q', '--soft', base);                       // the temporary worktree only: one commit for all branches
  if (git(tree, 'diff', '--cached', '--quiet').ok) throw new LandError('nothing to land: main already has these changes', 3);
  must(tree, 'commit', '-q', '-m', o.message);
  return must(tree, 'rev-parse', 'HEAD').trim();
}

export async function land(o: LandOptions): Promise<string> {
  const log = o.log ?? console.log, { root } = o;
  const head = () => must(root, 'rev-parse', '--verify', MAIN).trim();
  const shas = o.branches.map((b) => {
    const r = git(root, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${b}^{commit}`);
    if (!r.ok) throw new LandError(`no branch ${b}`, 2);
    return r.out.trim();
  });
  if (o.ifMain) {
    const want = git(root, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${o.ifMain}^{commit}`);
    if (!want.ok) throw new LandError(`--if-main: no commit ${o.ifMain}`, 2);
    if (want.out.trim() !== head()) throw new LandError(`refused, nothing changed: main is at ${head().slice(0, 7)}, not at ${want.out.trim().slice(0, 7)} (--if-main). Merge main into the branch and check it again.`, 3);
  }
  for (const w of worktrees(root)) if (w.branch && w.branch !== 'main' && o.branches.includes(w.branch)) {
    const n = lines(git(w.path, 'status', '--porcelain').out).length;
    if (n) log(`land: note: ${w.branch} has ${n} uncommitted file(s) in ${w.path}; they are not landed`);
  }
  const refuseIfBlocked = (base: string, next: string) => {
    const checkout = worktrees(root).find((w) => w.branch === 'main')?.path;
    const files = checkout ? blockers(checkout, base, next) : [];
    if (files.length) throw new LandError(`refused, nothing changed: these files have uncommitted work in ${checkout}:${list(files)}\nLand again when their owner has committed them.`, 3);
    return checkout;
  };
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1 && o.ifMain) throw new LandError('main moved during the checks; nothing changed (--if-main). Merge main into the branch and check it again.', 3);
    const base = head(), tmp = mkdtempSync(join(tmpdir(), 'hs-land-')), tree = join(tmp, 'tree'), t0 = Date.now();
    const cleanup = () => { git(root, 'worktree', 'remove', '--force', tree); rmSync(tmp, { recursive: true, force: true }); };
    const stop = () => { cleanup(); process.exit(130); };
    process.on('SIGINT', stop).on('SIGTERM', stop);
    try {
      must(root, 'worktree', 'add', '-q', '--detach', tree, base);
      const next = integrate(tree, base, o, shas);
      refuseIfBlocked(base, next);                                 // before the slow part
      const changed = nul(must(tree, 'diff', '--name-only', '--no-renames', '-z', base, next));
      log(`land: ${o.branches.join(', ')} on main ${base.slice(0, 7)}: ${changed.length} files (joined in ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      if (!await o.check(tree, changed, base)) throw new LandError('a check failed; main is unchanged', 1);
      if (head() === base) {
        const checkout = refuseIfBlocked(base, next);
        const r = checkout
          ? git(checkout, 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '-q', next)
          : git(root, 'fetch', '-q', '--no-write-fetch-head', '.', `${next}:${MAIN}`);   // main is open nowhere: fast-forward the ref alone
        if (r.ok) {
          log(`land: main ${base.slice(0, 7)} -> ${next.slice(0, 7)} (local only; never push), ${Math.round((Date.now() - t0) / 1000)}s in all`);
          if (changed.some((f) => f === 'bun.lock' || f === 'package.json')) log('land: dependencies may have changed: run `bun install` in the checkouts that use main');
          return next;
        }
        if (head() === base) throw new LandError(`refused, main is unchanged: ${(r.err || r.out).trim()}`, 3);
      }
      if (attempt === 1) log('land: main moved during the checks; merging and checking again on the new main');
    } finally { process.off('SIGINT', stop).off('SIGTERM', stop); cleanup(); }
  }
  throw new LandError('main moved again during the checks; nothing changed. Run land again.', 3);
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..'), branches: string[] = [], argv = process.argv.slice(2);
  let message = '', browser = false, all = false, bad = '', ifMain: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-m') message = argv[++i] ?? '';
    else if (a === '--browser') browser = true;
    else if (a === '--browser=all') browser = all = true;
    else if (a === '--if-main') ifMain = argv[++i] || (bad = a, undefined);
    else if (a.startsWith('-')) bad = a;
    else branches.push(a);
  }
  if (bad || !branches.length || !message) { console.error(`${bad ? `unknown flag ${bad}\n` : ''}usage: bun run land <branch...> -m "message" [--browser[=all]] [--if-main <commit>]`); process.exit(2); }
  try { await land({ root, branches, message, ifMain, check: (tree, changed, base) => checkTree({ from: tree, modules: mainModules(), changed, base, browser, all }) }); }
  catch (e) { if (!(e instanceof LandError)) throw e; console.error(`land: ${e.message}`); process.exit(e.code); }

  /** This worktree's node_modules, else the main checkout's. */
  function mainModules(): string { return exists(join(root, 'node_modules')) ? root : mainCheckout(root) ?? root; }
}
