// Runs checks side by side with a time limit each: used by checkpoint.ts and tools/browser.ts. A check that
// exceeds its limit is sent SIGTERM (the browser tests close Chrome on it), then killed, and reported by name.
// The first failure stops the rest (CHECKPOINT_KEEP_GOING=1 or browser.ts --keep-going: run them all). CHECKPOINT_LIMIT_S overrides every limit; CHECKPOINT_JOBS how many run at once.
import { spawnSync } from 'node:child_process';
import { cpus } from 'node:os';

export type Job = { name: string; cmd: string[]; secs: number; limit: number; env?: Record<string, string> };
const LIMIT = Number(process.env.CHECKPOINT_LIMIT_S) || 0;
export const JOBS = Math.max(1, Number(process.env.CHECKPOINT_JOBS) || Math.min(5, Math.max(2, cpus().length - 3)));

/** Runs the jobs JOBS at a time, slowest first; the first failure (or timeout) kills the rest. */
export async function runAll(jobs: Job[], cwd: string, keepGoing = !!process.env.CHECKPOINT_KEEP_GOING): Promise<boolean> {
  const queue = [...jobs].sort((a, b) => b.secs - a.secs);
  const live = new Set<{ kill(sig?: number | string): void; pid: number }>();
  let failed = false;
  const t0 = Date.now();
  const worker = async () => {
    for (let job = queue.shift(); job && (keepGoing || !failed); job = queue.shift()) {
      const start = Date.now();
      const p = Bun.spawn(job.cmd, { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...job.env } });
      live.add(p);
      let timedOut = false;
      const limit = (LIMIT || job.limit) * 1000;
      const timer = setTimeout(() => {
        timedOut = true;
        p.kill('SIGTERM');                                            // the browser tests close Chrome on SIGTERM
        setTimeout(() => { spawnSync('pkill', ['-KILL', '-P', String(p.pid)]); p.kill('SIGKILL'); }, 5000).unref();
      }, limit);
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      clearTimeout(timer);
      live.delete(p);
      const secs = ((Date.now() - start) / 1000).toFixed(1);
      if (code === 0 && !timedOut) { console.log(`checkpoint: ok     ${job.name} (${secs}s)`); continue; }
      if (failed && !keepGoing) continue;                             // killed because another check failed
      failed = true;
      console.error(timedOut ? `checkpoint: TIMEOUT ${job.name}: killed after ${limit / 1000}s (limit; CHECKPOINT_LIMIT_S)` : `checkpoint: FAILED  ${job.name} (${secs}s)`);
      process.stdout.write(out + err);
      if (!keepGoing) for (const q of live) q.kill('SIGTERM');
    }
  };
  await Promise.all(Array.from({ length: Math.min(JOBS, jobs.length) }, worker));
  console.log(`checkpoint: ${jobs.length} checks in ${((Date.now() - t0) / 1000).toFixed(1)}s, ${JOBS} at a time`);
  return !failed;
}

