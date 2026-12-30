// Runs checks side by side with a time limit each: used by check-tree.ts (checkpoint, land) and browser.ts. Each check first takes a machine-wide slot (slots.ts). A check that
// exceeds its limit is sent SIGTERM (the browser tests close Chrome on it), then, 25 s later, its own process tree is killed, and reported by name.
// A check that ran out of time (its own limit, the browser guard's, or every failed unit test timed out) runs once more with the whole machine to itself, and the run says so; a wrong result is never repeated.
// The first failure stops the rest (CHECKPOINT_KEEP_GOING=1 or browser.ts --keep-going: run them all). CHECKPOINT_LIMIT_S overrides every limit; CHECKPOINT_JOBS how many run at once.
import { spawnSync } from 'node:child_process';
import { cpus, loadavg } from 'node:os';
import { noteTimes } from './test-times.ts';
import { acquireSlot, DEFAULT_SLOTS, openSlots, slotCount } from './slots.ts';

/** What this machine remembers of each check, by name: how long it took when it last passed (seconds; the table's `secs` is
 *  a guess that goes stale, and a long check started late runs on alone at the end), and whether it failed in the last
 *  day and has not passed since. Only for the order to start them in. Nothing is known without the store. */
export function lastTimes(dir?: string, now: () => number = Date.now): { get(name: string): number | undefined; set(name: string, secs: number): void; failed(name: string): boolean; fail(name: string): void } {
  const use = <T>(f: (db: ReturnType<typeof openSlots>) => T, otherwise: T): T => {
    try { const db = openSlots(dir); try { db.exec('create table if not exists times (name text primary key, secs real, at int)'); db.exec('create table if not exists fails (name text primary key, at int)'); return f(db); } finally { db.close(); } } catch { return otherwise; }
  };
  const known = use((db) => new Map((db.query('select name, secs from times').all() as { name: string; secs: number }[]).map((r) => [r.name, r.secs])), new Map<string, number>());
  const bad = use((db) => new Set((db.query('select name from fails where at > ?').all(now() - 24 * 3600_000) as { name: string }[]).map((r) => r.name)), new Set<string>());
  return {
    get: (name) => known.get(name), failed: (name) => bad.has(name),
    set: (name, secs) => use((db) => { db.run('insert or replace into times values (?, ?, ?)', [name, secs, now()]); db.run('delete from fails where name = ?', [name]); }, undefined),
    fail: (name) => use((db) => { db.run('insert or replace into fails values (?, ?)', [name, now()]); }, undefined),
  };
}
/** Those marked `first` (the unit tests), then what failed last time, so that a failure that is still there shows after
 *  minutes and not at the end; then slowest first, by what each took last time (else its `secs`). Every check still runs. */
export function startOrder(jobs: Job[], took: (name: string) => number | undefined = () => undefined, failed: (name: string) => boolean = () => false): Job[] {
  const t = (j: Job) => took(j.name) ?? j.secs;
  return [...jobs].sort((a, b) => Number(!!b.first) - Number(!!a.first) || Number(failed(b.name)) - Number(failed(a.name)) || t(b) - t(a));
}

/** The failed tests, each with the lines that say why, that the shown tail would cut off (#615). */
export function failedAbove(lines: readonly string[], tail: number): string[] {
  const cut = Math.max(0, lines.length - tail), out: string[] = [];
  let from = 0;
  for (let i = 0; i < cut; i++) {
    if (!/^\(fail\) /.test(lines[i]!)) { if (/^\((pass|skip)\) /.test(lines[i]!)) from = i + 1; continue; }
    // from the error to the test's name, at most 12 lines
    let e = i - 1;
    while (e > from && i - e < 12 && !/^(error|\w*Error): /.test(lines[e]!)) e--;
    out.push(...(/^(error|\w*Error): /.test(lines[e] ?? '') ? lines.slice(e, i) : []).filter((l) => l.trim()), lines[i]!);
    from = i + 1;
  }
  return out.length ? ['failed above the lines shown:', ...out] : [];
}

export type Job = { name: string; cmd: string[]; secs: number; limit: number; env?: Record<string, string>; /** machine slots it takes (default 1); a run starts one check of 2 or more at a time */ weight?: number; /** start it before the slower ones */ first?: boolean; /** where it writes bun's junit report, for the note on slow tests (all the reports of a run are read together at its end) */ report?: string; /** the folder to run it in, when not the run's */ cwd?: string };
/** `failed`: told of each wrong result (not of a time limit that is tried again). `nice`: run every check at low priority (a tag beside landings). */
export type RunHooks = { failed?: (job: Job) => void; nice?: boolean; /** start no new check after this many seconds; those running finish. `unfinished` is told how many never started. */ startFor?: number; unfinished?: (left: number) => void };
type Result = 'ok' | 'bad' | 'time';
const LIMIT = Number(process.env.CHECKPOINT_LIMIT_S) || 0;
export const JOBS = Math.min(slotCount(), Math.max(1, Number(process.env.CHECKPOINT_JOBS) || DEFAULT_SLOTS));

/** All descendants of a pid (children first found first); never anything outside that tree. */
function descendants(pid: number): number[] {
  const all: number[] = [];
  for (const q = [pid]; q.length;) for (const k of (spawnSync('pgrep', ['-P', String(q.shift())], { encoding: 'utf8' }).stdout ?? '').split('\n').map(Number).filter((n) => n > 1)) { all.push(k); q.push(k); }
  return all;
}

/** Whether every failed test of a `bun test` run failed by its time limit, and nothing else went wrong. */
export function onlyTimeouts(text: string): boolean {
  const lines = text.split('\n'), failed = lines.flatMap((l, i) => (l.startsWith('(fail) ') ? [i] : []));
  return failed.length > 0 && !/^\s*[1-9]\d* errors?$/m.test(text) && failed.every((i) => /^\s*\^ this test timed out after /.test(lines[i + 1] ?? ''));
}

/** Whether a browser test failed only because a step of Playwright's own ran out of time (a click, a screenshot) while the
 *  machine was busy (`load`: the one-minute load, by default now; busy is three quarters of the cores and up): then it gets
 *  one more run alone, as a check over its whole limit does. Never for a failed assertion, and never on a quiet machine. */
export function busyStepTimeout(text: string, load = loadavg()[0]!, cores = cpus().length): boolean {
  return load >= cores * 0.75 && /^(?:\w+\.)?TimeoutError: .*Timeout \d+ ?ms exceeded/m.test(text) && !/AssertionError|ERR_ASSERTION|^error: expect\(/m.test(text);
}

/** Runs the jobs JOBS at a time, slowest first; the first failure (or timeout) kills the rest. `passed` is told of each pass. */
export async function runAll(jobs: Job[], cwd: string, keepGoing = !!process.env.CHECKPOINT_KEEP_GOING, passed?: (job: Job, again: boolean) => void, hooks: RunHooks = {}): Promise<boolean> {
  const times = lastTimes(), queue = startOrder(jobs, times.get, times.failed);
  { const again = queue.filter((j) => times.failed(j.name)); if (again.length) console.log(`checkpoint: first, what failed last time: ${again.map((j) => j.name).join(', ')}`); }
  const heavy = (j: Job) => (j.weight ?? 1) > 1, second: string[] = [], reports: string[] = [];
  let heavies = 0;                                                    // running or waiting for their slots
  const live = new Set<{ kill(sig?: number | string): void; pid: number }>();
  let failed = false;
  const t0 = Date.now();
  let told = 0;                                                       // several checks waiting at once: one message a minute
  const waiting = (s: string) => { if (Date.now() - told > 55_000) { told = Date.now(); console.log(s); } };
  const stopped = () => failed && !keepGoing;
  const slotted = async (job: Job, weight: number, again: boolean): Promise<Result | null> => {
    const seconds = LIMIT || job.limit;
    let release: (() => void) | null;
    try { release = await acquireSlot(job.name, { limit: seconds, weight, cancelled: stopped, log: waiting }); }
    catch (e) { failed = true; console.error(`checkpoint: ${(e as Error).message}`); if (!keepGoing) for (const q of live) q.kill('SIGTERM'); return null; }
    if (!release) return null;                                        // another check failed while this one waited
    try { return await one(job, seconds * 1000, again); } finally { release(); }
  };
  const late = () => !!hooks.startFor && Date.now() - t0 > hooks.startFor * 1000;
  // a run that is stopped from outside (Ctrl-C, a time limit of the caller's) takes its checks with it: each closes its Chrome on SIGTERM
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGALRM'] as const;
  const stops = signals.map((sig) => [sig, () => { failed = true; for (const q of live) q.kill('SIGTERM'); if (process.listenerCount(sig) <= 1) process.exit(130); }] as const);
  for (const [sig, f] of stops) process.prependListener(sig, f);
  const worker = async () => {
    while (queue.length && !stopped() && !late()) {
      const i = queue.findIndex((j) => !heavy(j) || !heavies);        // a second heavy one would only block the light ones behind it
      if (i < 0) { await Bun.sleep(100); continue; }
      const job = queue.splice(i, 1)[0]!;
      if (heavy(job)) heavies++;
      try {
        if (await slotted(job, job.weight ?? 1, false) === 'time' && await slotted(job, slotCount(), true) === 'ok') second.push(job.name);
      } finally { if (heavy(job)) heavies--; }
    }
  };
  const one = async (job: Job, limit: number, again: boolean): Promise<Result> => {
    const start = Date.now();
    const p = Bun.spawn(hooks.nice ? ['nice', '-n', '10', ...job.cmd] : job.cmd, { cwd: job.cwd ?? cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...job.env } });
    live.add(p);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      p.kill('SIGTERM');                                            // the browser tests close Chrome on SIGTERM
      // the guard closes Chrome (close(), SIGTERM, SIGKILL of its own tree) within ~15 s; only then kill what is left of THIS check's process tree
      setTimeout(() => { for (const pid of descendants(p.pid)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } p.kill('SIGKILL'); }, 25000).unref();
    }, limit);
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    clearTimeout(timer);
    live.delete(p);
    const secs = ((Date.now() - start) / 1000).toFixed(1);
    if (code === 0 && !timedOut) { console.log(`checkpoint: ok     ${job.name} (${secs}s)${again ? ', second run' : ''}`); if (!again) times.set(job.name, Number(secs)); if (job.report) reports.push(await Bun.file(job.report).text().catch(() => '')); passed?.(job, again); return 'ok'; }
    if (stopped()) return 'bad';                             // killed because another check failed
    const text = out + err, step = !timedOut && job.name.startsWith('browser ') && busyStepTimeout(text);
    const late = timedOut || /^BROWSER TEST TIMEOUT:/m.test(text) || onlyTimeouts(text) || step;
    if (late && !again) {
      console.error(`checkpoint: TIMEOUT ${job.name} (${secs}s): ${/^BROWSER TEST TIMEOUT: (.*)/m.exec(text)?.[1].slice(0, 160) ?? (timedOut ? `over its limit of ${limit / 1000}s` : step ? `${/TimeoutError: (.*)/.exec(text)![1]!.slice(0, 120)} (the machine is busy)` : /^\(fail\) (.*)/m.exec(text)![1].slice(0, 160))}; once more, alone`);
      return 'time';
    }
    failed = true;
    times.fail(job.name);
    hooks.failed?.(job);
    console.error(timedOut ? `checkpoint: TIMEOUT ${job.name}: killed after ${limit / 1000}s (limit; CHECKPOINT_LIMIT_S)` : `checkpoint: FAILED  ${job.name} (${secs}s)`);
    const lines = text.split('\n'), TAIL = Number(process.env.CHECKPOINT_TAIL) || 60;   // the error is at the end; CHECKPOINT_TAIL=100000 prints everything
    if (!text.trim()) console.error(`checkpoint: ${job.name} printed nothing (exit code ${code}); run it alone: ${job.cmd.join(' ')}`);
    else for (const line of failedAbove(lines, TAIL)) console.log(line);
    if (text.trim()) process.stdout.write((lines.length > TAIL ? `… ${lines.length - TAIL} earlier lines omitted (CHECKPOINT_TAIL)\n` : '') + lines.slice(-TAIL).join('\n') + '\n');
    if (!keepGoing) for (const q of live) q.kill('SIGTERM');
    return 'bad';
  };
  await Promise.all(Array.from({ length: Math.min(JOBS, jobs.length) }, worker));
  for (const [sig, f] of stops) process.off(sig, f);
  if (queue.length && !stopped()) { console.log(`checkpoint: stopped starting checks after ${hooks.startFor} s: ${queue.length} of ${jobs.length} not run (run it again: what passed is remembered)`); hooks.unfinished?.(queue.length); }
  if (reports.length) for (const line of noteTimes(reports.join('\n'))) console.log(`checkpoint: ${line}`);
  console.log(`checkpoint: ${jobs.length} checks in ${((Date.now() - t0) / 1000).toFixed(1)}s, ${JOBS} at a time`);
  if (second.length) console.log(`checkpoint: ran out of time once, passed alone: ${second.join(', ')} (often: a flaky test or a loaded machine, worth a task)`);
  return !failed;
}

