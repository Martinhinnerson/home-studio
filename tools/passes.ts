// Remembers which checks passed on exactly the same files, wherever they ran: any worktree, branch or session (#1032). The key is
// what is staged (every file but the notes; for a browser suite also without other tests' own files), the check's command and
// settings, bun, the lock file (it is in the tree) and what is read outside the tree: Chrome, and the checkouts beside this one
// that the server and some tests read. Unit test files are remembered one by one, always on the whole tree: what a test reads
// by path cannot be told from its imports. Only passes are kept, for two weeks. A store that is missing or broken means "run it".
// A check that failed and then passed on the same files is kept as such: it counts for a landing, never for a tag, which lists them.
// CHECKPOINT_FRESH=1 runs everything.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import type { Database } from 'bun:sqlite';
import { openSlots } from './slots.ts';

const KEEP = 14 * 24 * 3600_000;
/** Settings that change what a browser suite does; where its build and the queue live do not. */
const MATTERS = /^(CHROME_PATH|HOUSE|HA_\w+|\w+_HOUSE|(HOME_STUDIO|HS|VIEWER|TEST|STEP)_\w+)$/;
const NOT = /^(HOME_STUDIO_(SLOTS_DIR|CHECK_SLOTS)|HS_(APP_DIR|VIEWER_JS))$/;
// What test/no-home.ts does to every test process: a config folder that is not a temporary one is replaced by an empty one,
// and a Home Assistant that is not on this computer is dropped. So those do not change a test, and are not part of the key.
const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const temporary = (p: string) => [tmpdir(), real(tmpdir())].some((t) => p.startsWith(t.endsWith(sep) ? t : t + sep));
const local = (url: string) => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };
/** The settings as the tests get them. `ownConfig`: a temporary config folder is passed on to them; what is in it is not known. */
export function asTestsSeeIt(env: Record<string, string | undefined>): { env: Record<string, string | undefined>; ownConfig: boolean } {
  const e = { ...env }, ownConfig = !!e.HOME_STUDIO_CONFIG && temporary(e.HOME_STUDIO_CONFIG);
  if (!ownConfig) delete e.HOME_STUDIO_CONFIG;
  if (!e.HA_URL || !local(e.HA_URL)) { delete e.HA_URL; delete e.HA_TOKEN; }
  return { env: e, ownConfig };
}
/** Notes and tasks: no browser suite reads the repository's own. */
const NOTES = /^(docs\/handoffs|tasks)\//;

export interface Files { all: string; suite(script: string, copy: string): string; /** `git ls-files -s` of what is hashed: mode, blob, stage, tab, path */ lines: string[] }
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
  return { all: hash(lines), lines, suite: (script, copy) => { alone ??= unnamed(copy); return hash(lines.filter((l) => path(l) === script || !alone!.has(path(l)))); } };
}
/** `stagedFiles(dir).all`, or null when git cannot tell. */
export const indexKey = (dir: string): string | null => stagedFiles(dir)?.all ?? null;

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

/** What a check reads that is not in the tree: which Chrome would start, and the state of the checkouts beside this one that
 *  the server and some tests read (examples, the card). One string; it changes when any of them does. */
export function outside(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  const stat = (p: string) => { try { const s = statSync(p); return `${s.size}:${Math.round(s.mtimeMs)}`; } catch { return 'none'; } };
  const read = (p: string) => { try { return sha(readFileSync(p)); } catch { return 'none'; } };
  const exe = env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/opt/google/chrome/chrome');
  const parts = [`chrome ${exe} ${stat(exe)} ${read(join(dirname(dirname(exe)), 'Info.plist'))}`];
  for (const name of ['ha-home-studio', 'ha-house3d']) {
    const dir = join(home, 'Projects', name), git = (...a: string[]) => spawnSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
    const head = git('rev-parse', 'HEAD');
    if (head.error || head.status !== 0) { parts.push(`${name} ${stat(dir)}`); continue; }
    const loose = git('ls-files', '-o', '-m', '--exclude-standard', '-z').stdout.split('\0').filter(Boolean).map((f) => `${f} ${stat(join(dir, f))}`);
    parts.push(`${name} ${head.stdout.trim()} ${sha(git('status', '--porcelain=v1', '-z').stdout + '\0' + loose.join('\0'))}`);
  }
  return sha(parts.join('\n'));
}

/** Tells which of the tracked files in a checked-out copy no longer are what was staged (`lines`): a test that writes into the
 *  copy, or someone editing it. The first call remembers size and time; later calls read only files whose size or time moved.
 *  `skip`: paths not looked at. */
export function watchCopy(copy: string, lines: string[], skip: (path: string) => boolean = () => false): () => string[] {
  const seen = new Map<string, string>(), mark = (p: string) => { try { const s = lstatSync(join(copy, p)); return `${s.size}:${s.mtimeMs}`; } catch { return 'gone'; } };
  const blob = (mode: string, p: string) => { try { const b = mode === '120000' ? Buffer.from(readlinkSync(join(copy, p))) : readFileSync(join(copy, p)); return createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex'); } catch { return 'gone'; } };
  const files = lines.map((l) => ({ mode: l.slice(0, 6), sha: l.split(/[ \t]/)[1]!, path: path(l) })).filter((f) => f.mode !== '160000' && f.sha.length === 40 && !skip(f.path));
  for (const f of files) seen.set(f.path, mark(f.path));
  return () => files.filter((f) => { const m = mark(f.path); if (m === seen.get(f.path)) return false; if (blob(f.mode, f.path) !== f.sha) return true; seen.set(f.path, m); return false; }).map((f) => f.path);
}

export interface Passes {
  /** `sure`: a pass that came after a failure on the same files does not count (a tag runs it again). */
  has(name: string, sure?: boolean): boolean;
  /** `after`: it ran out of time first and passed alone. A pass after a failure on the same files is marked by itself. */
  add(name: string, after?: string): void;
  /** A wrong result on these files: a later pass on them is one that does not always come. */
  fail(name: string): void;
  /** The checks among the jobs whose pass on these files came after a failure, each with what happened. */
  unsteady(): string[];
}
type Suite = { name: string; cmd: string[]; env?: Record<string, string> };

/** The passes for one state of the files; every name is a job in `jobs`. Without a key, or when the store cannot be used, nothing is remembered. */
export function openPasses(files: string | null | ((job: Suite) => string | null), jobs: Suite[], o: { dir?: string; env?: Record<string, string | undefined>; now?: () => number; outside?: string } = {}): Passes {
  const none: Passes = { has: () => false, add: () => {}, fail: () => {}, unsteady: () => [] }, seen = asTestsSeeIt(o.env ?? process.env), env = seen.env, now = o.now ?? Date.now;
  if (!files || seen.ownConfig) return none;                         // a config folder of the caller's own: its contents are not in any key
  const settings = (e: Record<string, string | undefined>) => Object.entries(e).filter(([k, v]) => v && MATTERS.test(k) && !NOT.test(k)).sort(([a], [b]) => (a < b ? -1 : 1));
  const of = (j: Suite) => (typeof files === 'function' ? files(j) : files);
  let out: string | undefined;
  const beside = () => (out ??= o.outside ?? outside(env));
  const keys = new Map(jobs.filter((j) => of(j)).map((j) => [j.name, sha(JSON.stringify([of(j), j.cmd, settings({ ...env, ...j.env }), Bun.version, process.platform, process.arch, beside()]))]));
  const use = <T>(f: (db: Database) => T, otherwise: T): T => {
    try {
      const db = openSlots(o.dir);
      try {
        db.exec('create table if not exists passes2 (key text primary key, name text, at int, after text)');
        db.exec('create table if not exists failed2 (key text primary key, name text, at int)');
        return f(db);
      } finally { db.close(); }
    } catch { return otherwise; }                                     // no store, or a broken one: run the check
  };
  type Row = { key: string; name: string; after: string | null };
  // read once, when first asked (a thousand checks are asked about at the start of a run); a pass another session adds after that is only run again
  let rows: Map<string, Row> | undefined, tidied = false;
  const read = () => use((db) => new Map((db.query('select key, name, after from passes2 where at > ?').all(now() - KEEP) as Row[]).map((r) => [r.key, r])), new Map<string, Row>());
  const row = (name: string) => (rows ??= read()).get(keys.get(name)!);
  return {
    has: (name, sure) => { if (env.CHECKPOINT_FRESH || !keys.has(name)) return false; const r = row(name); return !!r && r.name === name && !(sure && r.after); },
    // one transaction: two sessions that finish the same check at once both keep a whole row
    add: (name, after) => { if (keys.has(name)) use((db) => db.transaction(() => {
      const key = keys.get(name)!;
      if (!tidied) { tidied = true; db.run('delete from passes2 where at < ?', [now() - KEEP]); db.run('delete from failed2 where at < ?', [now() - KEEP]); }
      const before = (db.query('select after from passes2 where key = ?').get(key) as { after: string | null } | null)?.after;
      const why = after ?? (db.query('select 1 from failed2 where key = ?').get(key) ? 'failed first' : null) ?? before ?? null;
      db.run('insert or replace into passes2 values (?, ?, ?, ?)', [key, name, now(), why]);
      rows?.set(key, { key, name, after: why });
    }).immediate(), undefined); },
    fail: (name) => { if (keys.has(name)) use((db) => db.transaction(() => { db.run('insert or replace into failed2 values (?, ?, ?)', [keys.get(name)!, name, now()]); db.run("update passes2 set after = 'failed after it had passed' where key = ? and after is null", [keys.get(name)!]); rows = undefined; }).immediate(), undefined); },
    unsteady: () => { rows = read(); return [...keys.keys()].flatMap((name) => { const r = row(name); return r?.after ? [`${name} (${r.after})`] : []; }); },
  };
}
