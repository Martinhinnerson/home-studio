// bun run checkpoint -m "message" [--browser] [--dry] <paths...>
// Commits exactly the named paths (local only, never pushes), after checking them in isolation:
// the staged tree is copied to a temp folder (other agents' unfinished files are left out), then
// typecheck and `bun test` run there (plus the browser checks with --browser). Nothing is committed
// unless every check passes; on failure the paths are unstaged again.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const argv = process.argv.slice(2);
let message = '', browser = false, dry = false;
const paths: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-m') message = argv[++i] ?? '';
  else if (a === '--browser') browser = true;
  else if (a === '--dry') dry = true;
  else if (a.startsWith('-')) fail(`unknown flag ${a}`);
  else paths.push(a);
}
if (!paths.length || !message) fail('usage: bun run checkpoint -m "message" [--browser] [--dry] <paths...>');

function fail(msg: string): never { console.error(`checkpoint: ${msg}`); process.exit(2); }
function run(cmd: string[], cwd = root, quiet = false) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: 'utf8', env: { ...process.env, PORT: process.env.CHECKPOINT_PORT ?? '5179' } });
  if (!quiet || r.status !== 0) process.stdout.write((r.stdout ?? '') + (r.stderr ?? ''));
  return r.status === 0;
}
const git = (...a: string[]) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });

if (git('diff', '--cached', '--quiet').status !== 0) fail('the index already has staged changes; commit or unstage them first');
if (!run(['git', 'add', '-A', '--', ...paths])) fail('git add failed');
const mine = git('diff', '--cached', '--name-only').stdout;
if (git('diff', '--cached', '--quiet').status === 0) fail('nothing to commit in those paths');
console.log(git('diff', '--cached', '--stat').stdout);

const tmp = mkdtempSync(join(tmpdir(), 'hs-checkpoint-'));
let ok = false;
try {
  ok = run(['git', 'checkout-index', '-a', `--prefix=${tmp}/`]);
  symlinkSync(join(root, 'node_modules'), join(tmp, 'node_modules'));
  const steps: [string, string[]][] = [['typecheck', ['bun', 'run', 'typecheck']], ['unit tests', ['bun', 'test']]];
  if (browser) for (const s of ['test:browser', 'test:tools', 'test:site', 'test:ha']) steps.push([s, ['bun', 'run', s]]);
  for (const [name, cmd] of steps) {
    console.log(`checkpoint: ${name} …`);
    if (!(ok = run(cmd, tmp, true))) { console.error(`checkpoint: ${name} failed in the isolated tree`); break; }
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }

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
