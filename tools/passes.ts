// Remembers which browser suites passed on exactly the same files (all but other tests' own files), so a restarted checkpoint (or the land after it,
// when main has not moved) skips them. Only passes are kept, for a day (Chrome updates itself). The typecheck and
// the unit tests always run: some of them read files outside the repository. CHECKPOINT_FRESH=1 runs everything.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Database } from 'bun:sqlite';
import { openSlots } from './slots.ts';

const KEEP = 24 * 3600_000;
/** Settings that change what a browser suite does; where its build and the queue live do not. */
const MATTERS = /^(CHROME_PATH|HOUSE|HA_\w+|\w+_HOUSE|(HOME_STUDIO|HS|VIEWER|TEST|STEP)_\w+)$/;
const NOT = /^(HOME_STUDIO_(SLOTS_DIR|CHECK_SLOTS)|HS_(APP_DIR|VIEWER_JS))$/;
/** Notes and tasks: no browser suite reads the repository's own. */
const NOTES = /^(docs\/handoffs|tasks)\//;

export interface Files { all: string; suite(script: string, copy: string): string }
const path = (l: string) => l.slice(l.indexOf('\t') + 1);
const OWN = /^test\/([^/]+\.test|browser\/[^/]+)\.ts$/;       // a unit test, or a browser suite (or what suites share)

/** What is staged in a worktree: mode, content and path of every file but the notes, as one string (`all`). `suite`: what the
 *  suite `script` (test/browser/x.ts) can depend on, so without the unit tests and the other suites' own files, unless a file
 *  in test/browser names them (an import, or just a mention: then they count, to be safe). `copy`: that tree checked out. */
export function stagedFiles(dir: string): Files | null {
  const r = spawnSync('git', ['ls-files', '-s', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0 || !r.stdout) return null;
  const lines = r.stdout.split('\0').filter((l) => l && !NOTES.test(path(l))), hash = (ls: string[]) => createHash('sha256').update(ls.join('\0')).digest('hex');
  let alone: Set<string> | undefined;
  const unnamed = (copy: string): Set<string> => {
    const own = lines.map(path).filter((p) => OWN.test(p));
    try {
      const by = new Map<string, Set<string>>();                       // file name -> the files in test/browser that name it
      for (const q of lines.map(path).filter((p) => /^test\/browser\/.*\.ts$/.test(p)))
        for (const m of readFileSync(join(copy, q), 'utf8').matchAll(/([\w.-]+)\.ts\b|\/([\w.-]+)['"`]/g)) { const n = (m[1] ?? m[2]!).replace(/\.ts$/, ''); by.set(n, (by.get(n) ?? new Set()).add(q)); }
      return new Set(own.filter((p) => ![...(by.get(basename(p, '.ts')) ?? [])].some((q) => q !== p)));
    } catch { return new Set(); }                                      // a file that cannot be read: everything counts
  };
  return { all: hash(lines), suite: (script, copy) => { alone ??= unnamed(copy); return hash(lines.filter((l) => path(l) === script || !alone!.has(path(l)))); } };
}
/** `stagedFiles(dir).all`, or null when git cannot tell. */
export const indexKey = (dir: string): string | null => stagedFiles(dir)?.all ?? null;

export interface Passes { has(name: string): boolean; add(name: string): void }
type Suite = { name: string; cmd: string[]; env?: Record<string, string> };

/** The passes for one state of the files; every name is a job in `jobs`. Without a key, or when the store cannot be used, nothing is remembered. */
export function openPasses(files: string | null | ((job: Suite) => string | null), jobs: Suite[], o: { dir?: string; env?: Record<string, string | undefined>; now?: () => number } = {}): Passes {
  const none: Passes = { has: () => false, add: () => {} }, env = o.env ?? process.env, now = o.now ?? Date.now;
  if (!files) return none;
  const settings = (e: Record<string, string | undefined>) => Object.entries(e).filter(([k, v]) => v && MATTERS.test(k) && !NOT.test(k)).sort(([a], [b]) => (a < b ? -1 : 1));
  const of = (j: Suite) => (typeof files === 'function' ? files(j) : files);
  const keys = new Map(jobs.filter((j) => of(j)).map((j) => [j.name, createHash('sha256').update(JSON.stringify([of(j), j.cmd, settings({ ...env, ...j.env }), Bun.version, process.platform, process.arch])).digest('hex')]));
  const use = <T>(f: (db: Database) => T, otherwise: T): T => {
    try {
      const db = openSlots(o.dir);
      try { db.exec('create table if not exists passes (key text primary key, name text, at int)'); return f(db); } finally { db.close(); }
    } catch { return otherwise; }                                     // no store: run the check
  };
  return {
    has: (name) => !env.CHECKPOINT_FRESH && keys.has(name) && use((db) => !!db.query('select 1 from passes where key = ? and at > ?').get(keys.get(name)!, now() - KEEP), false),
    add: (name) => { if (keys.has(name)) use((db) => { db.run('delete from passes where at < ?', [now() - KEEP]); db.run('insert or replace into passes values (?, ?, ?)', [keys.get(name)!, name, now()]); }, undefined); },
  };
}
