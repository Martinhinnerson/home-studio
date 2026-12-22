// Where the repository's shared things are when several git worktrees of it exist side by side.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

/** Runs git in a folder. A hook's GIT_DIR and friends are ignored: the folder decides the repository. */
export function git(cwd: string, ...args: string[]): { ok: boolean; out: string; err: string } {
  const env: Record<string, string | undefined> = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY']) delete env[k];
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env, maxBuffer: 1 << 28 });
  return { ok: r.status === 0, out: r.stdout ?? '', err: r.stderr ?? String(r.error ?? '') };
}
export const lines = (s: string): string[] => s.split('\n').filter(Boolean);
export const nul = (s: string): string[] => s.split('\0').filter(Boolean);

/** The main checkout of the repository whose worktree root is `root`; null when root is not one (a plain copy, a package). */
export function mainCheckout(root: string): string | null {
  const r = git(root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir');
  const [top, common] = lines(r.out);
  if (!r.ok || !top || !common || realpathSync(top) !== realpathSync(root)) return null;
  return basename(common) === '.git' ? dirname(common) : null;
}

/** The task folder every worktree shares: HOME_STUDIO_TASKS, else the main checkout's tasks/, else root's own. */
export function sharedTasksDir(root: string): string {
  if (process.env.HOME_STUDIO_TASKS) return resolve(process.env.HOME_STUDIO_TASKS);
  const main = mainCheckout(root);
  return main && existsSync(join(main, 'tasks')) ? join(main, 'tasks') : join(root, 'tasks');
}

/** The names that differ from `name` only by case: on a case-insensitive disk they are the same file. */
export const caseClashes = (name: string, existing: Iterable<string>): string[] =>
  [...existing].filter((e) => e !== name && e.toLowerCase() === name.toLowerCase());

export interface Worktree { path: string; head: string; branch: string | null; locked: boolean }
export function worktrees(root: string): Worktree[] {
  return git(root, 'worktree', 'list', '--porcelain').out.split('\n\n').filter((b) => b.startsWith('worktree ')).map((b) => {
    const get = (k: string) => b.split('\n').find((l) => l === k || l.startsWith(k + ' '))?.slice(k.length + 1);
    return { path: get('worktree')!, head: get('HEAD') ?? '', branch: get('branch')?.replace('refs/heads/', '') ?? null, locked: get('locked') !== undefined };
  });
}
