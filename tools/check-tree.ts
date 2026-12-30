// The checks behind checkpoint.ts and land.ts: a worktree's INDEX is copied to a temp folder (unfinished files are
// left out), then typecheck, `bun test` and, with browser, the matching browser suites run there side by side.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Suite } from './browser-suites.ts';
import { indexKey, openPasses, stagedFiles } from './passes.ts';
import { JOBS, runAll, type Job } from './run-checks.ts';
import { loadSuiteTable, suitesFor } from './suite-table.ts';

export interface CheckOptions { /** the worktree whose index is checked */ from: string; /** the checkout whose node_modules to use */ modules: string; changed: string[]; /** the commit `changed` is counted from, in `from`: to see what changed in package.json and the suite table */ base?: string; browser?: boolean; all?: boolean }

export function run(cmd: string[], cwd: string, quiet = false): boolean {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: 'utf8' });
  if (!quiet || r.status !== 0) process.stdout.write((r.stdout ?? '') + (r.stderr ?? ''));
  return r.status === 0;
}
const lockOf = (dir: string) => { try { return readFileSync(join(dir, 'bun.lock'), 'utf8'); } catch { return ''; } };

/** The unit tests that hold a generated file in the repository to what its generator makes now. They run once more as the
 *  check `last digit`, with sin, cos and the like a last digit off (test/other-machine.ts), as they are on the Linux that
 *  GitHub tests on: a file that matches only on the computer that made it stops here and not there (#943). */
export const OTHER_MACHINE = ['test/library-models.test.ts', 'test/library-pieces.test.ts'];

export async function checkTree(o: CheckOptions): Promise<boolean> {
  const tmp = mkdtempSync(join(tmpdir(), 'hs-checkpoint-')), report = `${tmp}-tests.xml`, t0 = Date.now();
  try {
    const staged = stagedFiles(o.from);
    if (!run(['git', 'checkout-index', '-a', `--prefix=${tmp}/`], o.from)) throw new Error('cannot copy the tree');
    const files = staged && staged.all === indexKey(o.from) ? staged : null;              // something was staged meanwhile: remember nothing
    if (lockOf(tmp) === lockOf(o.modules)) symlinkSync(join(o.modules, 'node_modules'), join(tmp, 'node_modules'));
    else if (!run(['bun', 'install', '--frozen-lockfile'], tmp, true)) throw new Error('bun install failed (bun.lock changed)');
    const jobs: Job[] = [
      { name: 'typecheck', cmd: ['bun', 'run', 'typecheck'], secs: 5, limit: 180 },
      { name: 'unit tests', cmd: ['bun', 'test', '--parallel=4', '--timeout', '120000', '--reporter=junit', `--reporter-outfile=${report}`], report, secs: 400, limit: 900, weight: 3, first: true },
    ];
    const digit = OTHER_MACHINE.filter((f) => existsSync(join(tmp, f)));
    if (digit.length && existsSync(join(tmp, 'test/other-machine.ts'))) jobs.push({ name: 'last digit', cmd: ['bun', 'test', '--preload', './test/other-machine.ts', '--timeout', '120000', ...digit], secs: 10, limit: 300 });
    const env: Record<string, string> = {}, browser: Job[] = [];
    let passes = openPasses(null, []);
    if (o.browser) {
      const suites: Suite[] = await suitesFor(await loadSuiteTable(tmp), tmp, o.changed, !!o.all, o.base ? (p) => { const r = spawnSync('git', ['show', `${o.base}:${p}`], { cwd: o.from, encoding: 'utf8' }); return r.status === 0 ? r.stdout : null; } : undefined);
      console.log(`checkpoint: browser suites: ${suites.map((x) => x.name).join(', ')}${o.all ? ' (all)' : ''}`);
      // one build of the app and of the viewer for every suite that serves them (they would otherwise each build into out/)
      if (suites.some((x) => x.name === 'static' || x.name === 'render')) {
        const out = join(tmp, 'out/app');
        if (!run(['bun', 'build', 'src/app/index.html', 'src/app/build-worker.ts', '--outdir', out, '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]'], tmp, true)) throw new Error('the app build failed');
        env.HS_APP_DIR = out;
      }
      if (suites.some((x) => x.name === 'viewer')) {
        const out = join(tmp, 'out/viewer/house-viewer.js');
        if (!run(['bun', 'build', 'src/viewer/index.ts', '--format', 'esm', '--target', 'browser', '--external', 'three', '--external', 'three/*', '--outfile', out], tmp, true)) throw new Error('the viewer build failed');
        env.HS_VIEWER_JS = out;
      }
      for (const x of suites) browser.push({ name: `browser ${x.name}`, cmd: ['bun', `test/browser/${x.script}.ts`], secs: x.secs, limit: x.limit ?? 150, weight: x.weight, env: { ...env, ...x.env } });
      passes = openPasses(files && ((j) => files.suite(j.cmd[1]!, tmp)), browser);
      const known = new Set(browser.filter((j) => passes.has(j.name)));
      jobs.push(...browser.filter((j) => !known.has(j)));
      if (known.size) console.log(`checkpoint: ${known.size} of ${browser.length} browser suites already passed on the same files, skipped (CHECKPOINT_FRESH=1 runs them): ${[...known].map((j) => j.name.replace('browser ', '')).join(', ')}`);
    }
    console.log(`checkpoint: running ${jobs.length} checks ${JOBS} at a time (the copy${env.HS_APP_DIR || env.HS_VIEWER_JS ? ' and the builds' : ''} took ${((Date.now() - t0) / 1000).toFixed(1)}s) …`);
    const ok = await runAll(jobs, tmp, undefined, (j) => passes.add(j.name));
    if (!ok) console.error('checkpoint: a check failed in the isolated tree');
    return ok;
  } catch (e) { console.error(`checkpoint: ${(e as Error).message}`); return false; } finally { rmSync(tmp, { recursive: true, force: true }); rmSync(report, { force: true }); }
}
