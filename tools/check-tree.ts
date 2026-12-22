// The checks behind checkpoint.ts and land.ts: a worktree's INDEX is copied to a temp folder (unfinished files are
// left out), then typecheck, `bun test` and, with browser, the matching browser suites run there side by side.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Suite } from './browser-suites.ts';
import { JOBS, runAll, type Job } from './run-checks.ts';
import { loadSuiteTable } from './suite-table.ts';

export interface CheckOptions { /** the worktree whose index is checked */ from: string; /** the checkout whose node_modules to use */ modules: string; changed: string[]; browser?: boolean; all?: boolean }

export function run(cmd: string[], cwd: string, quiet = false): boolean {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: 'utf8' });
  if (!quiet || r.status !== 0) process.stdout.write((r.stdout ?? '') + (r.stderr ?? ''));
  return r.status === 0;
}
const lockOf = (dir: string) => { try { return readFileSync(join(dir, 'bun.lock'), 'utf8'); } catch { return ''; } };

export async function checkTree(o: CheckOptions): Promise<boolean> {
  const tmp = mkdtempSync(join(tmpdir(), 'hs-checkpoint-'));
  try {
    if (!run(['git', 'checkout-index', '-a', `--prefix=${tmp}/`], o.from)) throw new Error('cannot copy the tree');
    if (lockOf(tmp) === lockOf(o.modules)) symlinkSync(join(o.modules, 'node_modules'), join(tmp, 'node_modules'));
    else if (!run(['bun', 'install', '--frozen-lockfile'], tmp, true)) throw new Error('bun install failed (bun.lock changed)');
    const jobs: Job[] = [
      { name: 'typecheck', cmd: ['bun', 'run', 'typecheck'], secs: 5, limit: 180 },
      { name: 'unit tests', cmd: ['bun', 'test', '--parallel=4', '--timeout', '30000'], secs: 8, limit: 240 },
    ];
    const env: Record<string, string> = {};
    if (o.browser) {
      const suites: Suite[] = (await loadSuiteTable(tmp)).select(o.changed, !!o.all);
      console.log(`checkpoint: browser suites: ${suites.map((x) => x.name).join(', ')}${o.all ? ' (all)' : ''}`);
      // one build of the app and of the viewer for every suite that serves them (they would otherwise each build into out/)
      if (suites.some((x) => x.name === 'static' || x.name === 'render')) {
        const out = join(tmp, 'out/app');
        if (!run(['bun', 'build', 'src/app/index.html', 'src/app/build-worker.ts', '--outdir', out, '--target', 'browser', '--entry-naming', '[name].[ext]'], tmp, true)) throw new Error('the app build failed');
        env.HS_APP_DIR = out;
      }
      if (suites.some((x) => x.name === 'viewer')) {
        const out = join(tmp, 'out/viewer/house-viewer.js');
        if (!run(['bun', 'build', 'src/viewer/index.ts', '--format', 'esm', '--target', 'browser', '--external', 'three', '--external', 'three/*', '--outfile', out], tmp, true)) throw new Error('the viewer build failed');
        env.HS_VIEWER_JS = out;
      }
      for (const x of suites) jobs.push({ name: `browser ${x.name}`, cmd: ['bun', `test/browser/${x.script}.ts`], secs: x.secs, limit: x.limit ?? 150, env: { ...env, ...x.env } });
    }
    console.log(`checkpoint: running ${jobs.length} checks ${JOBS} at a time …`);
    const ok = await runAll(jobs, tmp);
    if (!ok) console.error('checkpoint: a check failed in the isolated tree');
    return ok;
  } catch (e) { console.error(`checkpoint: ${(e as Error).message}`); return false; } finally { rmSync(tmp, { recursive: true, force: true }); }
}
