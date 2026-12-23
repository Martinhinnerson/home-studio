// bun run checkpoint -m "message" [--browser[=all]] [--dry] <paths...>
// Commits exactly the named paths (local only, never pushes), after checking them in isolation: the staged
// tree is copied to a temp folder (other agents' unfinished files are left out), then typecheck, `bun test`
// and, with --browser, the browser suites run there side by side. Nothing is committed unless every check
// passes; on failure the paths are unstaged again.
//   --browser       the smoke suites plus the suites that cover the changed paths (tools/browser-suites.ts, read from the isolated copy; a row whose test file is not there is skipped with a note)
//   --browser=all   every browser suite
//   --as a,b        choose the suites as if only those paths had changed (to try the selection)
// Each check has a time limit (CHECKPOINT_LIMIT_S overrides): one that exceeds it is killed and reported by name.
// CHECKPOINT_JOBS sets how many checks run at once (default 5; tools/slots.ts limits the whole machine). The first failure stops the rest.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { checkTree, run as runIn } from './check-tree.ts';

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
const run = (cmd: string[]) => runIn(cmd, root);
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

const ok = await checkTree({ from: root, modules: root, changed: as.length ? as : mine.split('\n').filter(Boolean), base: as.length ? undefined : 'HEAD', browser, all });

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
