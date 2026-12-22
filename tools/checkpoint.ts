// bun run checkpoint -m "message" [--browser[=all]] [--dry] <paths...>
// Commits exactly the named paths (local only, never pushes), after checking them in isolation: the staged
// tree is copied to a temp folder (other agents' unfinished files are left out), then typecheck, `bun test`
// and, with --browser, the browser suites run there side by side. Nothing is committed unless every check
// passes; on failure the paths are unstaged again.
//   --browser       the smoke suites plus the suites that cover the changed paths (tools/browser-suites.ts, read from the isolated copy; a row whose test file is not there is skipped with a note)
//   --browser=all   every browser suite
//   --as a,b        choose the suites as if only those paths had changed (to try the selection)
// Each check has a time limit (CHECKPOINT_LIMIT_S overrides): one that exceeds it is killed and reported by name.
// CHECKPOINT_JOBS sets how many checks run at once (default 5). The first failure stops the rest.
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Suite } from './browser-suites.ts';
import { loadSuiteTable } from './suite-table.ts';
import { JOBS, runAll, type Job } from './run-checks.ts';

const root = resolve(import.meta.dir, '..');
const argv = process.argv.slice(2);
let message = '', browser = false, all = false, dry = false, as: string[] = [];
const paths: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-m') message = argv[++i] ?? '';
  else if (a === '--browser') browser = true;
  else if (a === '--browser=all') browser = all = true;
  else if (a === '--dry') dry = true;
  else if (a === '--as') as = (argv[++i] ?? '').split(',').filter(Boolean);
  else if (a.startsWith('-')) fail(`unknown flag ${a}`);
  else paths.push(a);
}
if (!paths.length || (!message && !dry)) fail('usage: bun run checkpoint -m "message" [--browser[=all]] [--dry] <paths...>');

function fail(msg: string): never { console.error(`checkpoint: ${msg}`); process.exit(2); }
function run(cmd: string[], cwd = root, quiet = false) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: 'utf8' });
  if (!quiet || r.status !== 0) process.stdout.write((r.stdout ?? '') + (r.stderr ?? ''));
  return r.status === 0;
}
const git = (...a: string[]) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });

if (git('diff', '--cached', '--quiet').status !== 0) fail('the index already has staged changes; commit or unstage them first');
if (!run(['git', 'add', '-A', '--', ...paths])) fail('git add failed');
let mine = git('diff', '--cached', '--name-only').stdout;
if (git('diff', '--cached', '--quiet').status === 0) {
  if (!dry) fail('nothing to commit in those paths');
  mine = paths.join('\n');                       // a dry run of unchanged paths: check HEAD as if they had changed
  console.log('checkpoint: nothing staged; dry run on the committed tree, selecting checks by the named paths');
}
console.log(git('diff', '--cached', '--stat').stdout);

const tmp = mkdtempSync(join(tmpdir(), 'hs-checkpoint-'));
let ok = false;
try {
  ok = run(['git', 'checkout-index', '-a', `--prefix=${tmp}/`]);
  symlinkSync(join(root, 'node_modules'), join(tmp, 'node_modules'));
  const jobs: Job[] = [
    { name: 'typecheck', cmd: ['bun', 'run', 'typecheck'], secs: 5, limit: 180 },
    { name: 'unit tests', cmd: ['bun', 'test', '--parallel=4', '--timeout', '30000'], secs: 8, limit: 240 },
  ];
  const env: Record<string, string> = {};
  if (browser) {
    const suites: Suite[] = (await loadSuiteTable(tmp)).select(as.length ? as : mine.split('\n').filter(Boolean), all);
    console.log(`checkpoint: browser suites: ${suites.map((x) => x.name).join(', ')}${all ? ' (all)' : ''}`);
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
  ok = await runAll(jobs, tmp);
  if (!ok) console.error('checkpoint: a check failed in the isolated tree');
} catch (e) { ok = false; console.error(`checkpoint: ${(e as Error).message}`); } finally { rmSync(tmp, { recursive: true, force: true }); }

if (!ok || dry) {
  git('reset', '-q', '--', ...paths);
  console.log(ok ? 'checkpoint: checks passed (dry run, nothing committed)' : 'checkpoint: nothing committed; the paths are unstaged');
  process.exit(ok ? 0 : 1);
}
// Commit only the named paths, even if something else got staged meanwhile (another agent's git command).
// The tested content is what is in the index; anything staged by others in the meantime is unstaged first.
const own = new Set(mine.split('\n').filter(Boolean));
const extra = git('diff', '--cached', '--name-only').stdout.split('\n').filter((f) => f && !own.has(f));
if (extra.length) { git('reset', '-q', '--', ...extra); console.log(`checkpoint: left out files staged by someone else: ${extra.join(', ')}`); }
if (!run(['git', 'commit', '-q', '-m', message])) process.exit(1);
console.log(`checkpoint: committed ${git('rev-parse', '--short', 'HEAD').stdout.trim()} (local only; never push)`);
