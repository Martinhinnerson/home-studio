// Runs checks side by side with a time limit each: used by check-tree.ts (checkpoint, land) and browser.ts. Each check first takes a machine-wide slot (slots.ts). A check that
// exceeds its limit is sent SIGTERM (the browser tests close Chrome on it), then, 25 s later, its own process tree is killed, and reported by name.
// The first failure stops the rest (CHECKPOINT_KEEP_GOING=1 or browser.ts --keep-going: run them all). CHECKPOINT_LIMIT_S overrides every limit; CHECKPOINT_JOBS how many run at once.
import { spawnSync } from 'node:child_process';
import { acquireSlot, DEFAULT_SLOTS, slotCount } from './slots.ts';

export type Job = { name: string; cmd: string[]; secs: number; limit: number; env?: Record<string, string> };
const LIMIT = Number(process.env.CHECKPOINT_LIMIT_S) || 0;
export const JOBS = Math.min(slotCount(), Math.max(1, Number(process.env.CHECKPOINT_JOBS) || DEFAULT_SLOTS));

/** All descendants of a pid (children first found first); never anything outside that tree. */
function descendants(pid: number): number[] {
  const all: number[] = [];
  for (const q = [pid]; q.length;) for (const k of (spawnSync('pgrep', ['-P', String(q.shift())], { encoding: 'utf8' }).stdout ?? '').split('\n').map(Number).filter((n) => n > 1)) { all.push(k); q.push(k); }
  return all;
}

/** Runs the jobs JOBS at a time, slowest first; the first failure (or timeout) kills the rest. */
export async function runAll(jobs: Job[], cwd: string, keepGoing = !!process.env.CHECKPOINT_KEEP_GOING): Promise<boolean> {
  const queue = [...jobs].sort((a, b) => b.secs - a.secs);
  const live = new Set<{ kill(sig?: number | string): void; pid: number }>();
  let failed = false;
  const t0 = Date.now();
  let told = 0;                                                       // several checks waiting at once: one message a minute
  const waiting = (s: string) => { if (Date.now() - told > 55_000) { told = Date.now(); console.log(s); } };
  const worker = async () => {
    for (let job = queue.shift(); job && (keepGoing || !failed); job = queue.shift()) {
      const seconds = LIMIT || job.limit;
      let release: (() => void) | null;
      try { release = await acquireSlot(job.name, { limit: seconds, cancelled: () => failed && !keepGoing, log: waiting }); }
      catch (e) { failed = true; console.error(`checkpoint: ${(e as Error).message}`); if (!keepGoing) for (const q of live) q.kill('SIGTERM'); break; }
      if (!release) break;                                            // another check failed while this one waited
      try { if (!await one(job, seconds * 1000)) failed = true; } finally { release(); }
    }
  };
  const one = async (job: Job, limit: number): Promise<boolean> => {
    const start = Date.now();
    const p = Bun.spawn(job.cmd, { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...job.env } });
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
    if (code === 0 && !timedOut) { console.log(`checkpoint: ok     ${job.name} (${secs}s)`); return true; }
    if (failed && !keepGoing) return false;                             // killed because another check failed
    failed = true;
    console.error(timedOut ? `checkpoint: TIMEOUT ${job.name}: killed after ${limit / 1000}s (limit; CHECKPOINT_LIMIT_S)` : `checkpoint: FAILED  ${job.name} (${secs}s)`);
    const text = out + err, lines = text.split('\n'), TAIL = Number(process.env.CHECKPOINT_TAIL) || 60;   // the error is at the end; CHECKPOINT_TAIL=100000 prints everything
    if (!text.trim()) console.error(`checkpoint: ${job.name} printed nothing (exit code ${code}); run it alone: ${job.cmd.join(' ')}`);
    else process.stdout.write((lines.length > TAIL ? `… ${lines.length - TAIL} earlier lines omitted (CHECKPOINT_TAIL)\n` : '') + lines.slice(-TAIL).join('\n') + '\n');
    if (!keepGoing) for (const q of live) q.kill('SIGTERM');
    return false;
  };
  await Promise.all(Array.from({ length: Math.min(JOBS, jobs.length) }, worker));
  console.log(`checkpoint: ${jobs.length} checks in ${((Date.now() - t0) / 1000).toFixed(1)}s, ${JOBS} at a time`);
  return !failed;
}

