// Remembers which browser suites passed on exactly the same files, so a restarted checkpoint (or the land after it,
// when main has not moved) skips them. Only passes are kept, for a day (Chrome updates itself). The typecheck and
// the unit tests always run: some of them read files outside the repository. CHECKPOINT_FRESH=1 runs everything.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { openSlots } from './slots.ts';

const KEEP = 24 * 3600_000;
/** Settings that change what a browser suite does; where its build and the queue live do not. */
const MATTERS = /^(CHROME_PATH|HOUSE|HA_\w+|\w+_HOUSE|(HOME_STUDIO|HS|VIEWER|TEST|STEP)_\w+)$/;
const NOT = /^(HOME_STUDIO_(SLOTS_DIR|CHECK_SLOTS)|HS_(APP_DIR|VIEWER_JS))$/;
/** Notes and tasks: no browser suite reads the repository's own. */
const NOTES = /^(docs\/handoffs|tasks)\//;

/** What is staged in a worktree, as one string: mode, content and path of every file but the notes. Null when git cannot tell. */
export function indexKey(dir: string): string | null {
  const r = spawnSync('git', ['ls-files', '-s', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0 || !r.stdout) return null;
  return createHash('sha256').update(r.stdout.split('\0').filter((l) => !NOTES.test(l.slice(l.indexOf('\t') + 1))).join('\0')).digest('hex');
}

export interface Passes { has(name: string): boolean; add(name: string): void }
type Suite = { name: string; cmd: string[]; env?: Record<string, string> };

/** The passes for one state of the files; every name is a job in `jobs`. Without a key, or when the store cannot be used, nothing is remembered. */
export function openPasses(files: string | null, jobs: Suite[], o: { dir?: string; env?: Record<string, string | undefined>; now?: () => number } = {}): Passes {
  const none: Passes = { has: () => false, add: () => {} }, env = o.env ?? process.env, now = o.now ?? Date.now;
  if (!files) return none;
  const settings = (e: Record<string, string | undefined>) => Object.entries(e).filter(([k, v]) => v && MATTERS.test(k) && !NOT.test(k)).sort(([a], [b]) => (a < b ? -1 : 1));
  const keys = new Map(jobs.map((j) => [j.name, createHash('sha256').update(JSON.stringify([files, j.cmd, settings({ ...env, ...j.env }), Bun.version, process.platform, process.arch])).digest('hex')]));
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
