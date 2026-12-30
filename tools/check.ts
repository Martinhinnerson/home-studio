// bun run check:land [--all] [--base main] [--for <seconds>] [suite ...]
// Runs, in this worktree, what a landing of its branch would run: the staged tree (what is committed, plus anything staged) is
// copied to a temp folder and checked there, as `land` does. Every pass is remembered by the files it ran on, so a landing of
// the same files repeats nothing, in whatever worktree or session it runs; a run that was stopped goes on where it was.
//   no names   typecheck, the unit tests, and the browser suites for what the branch changed against --base (default main)
//   --all      every browser suite, as `land --browser=all`
//   names      only those browser suites (as in tools/browser-suites.ts), nothing else
//   --for N    start no new check after N seconds and end when those running have ended: for a session that may hold the
//              machine for a limited time. Run it again until it says that all passed.
// Nothing is committed, staged or changed. Exit codes: 0 all passed, 1 a check failed, 2 usage, 4 the time was up before all had run.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mainCheckout } from '../src/tasks/repo.ts';
import { checkTree } from './check-tree.ts';

export interface CheckArgs { all: boolean; base: string; only: string[]; startFor?: number; bad?: string }
export function parseCheck(argv: string[]): CheckArgs {
  const o: CheckArgs = { all: false, base: 'main', only: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--all') o.all = true;
    else if (a === '--base') { const b = argv[++i]; if (!b) o.bad = '--base needs a branch'; else o.base = b; }
    else if (a === '--for') { const n = Number(argv[++i]); if (!(n > 0)) o.bad = '--for needs a number of seconds'; else o.startFor = n; }
    else if (a.startsWith('-')) o.bad = `unknown flag ${a}`;
    else o.only.push(a);
  }
  if (o.all && o.only.length) o.bad = '--all and suite names do not go together';
  return o;
}

if (import.meta.main) {
  const o = parseCheck(process.argv.slice(2)), cwd = process.cwd();
  if (o.bad) { console.error(`check: ${o.bad}\nusage: bun run check:land [--all] [--base main] [--for <seconds>] [suite ...]`); process.exit(2); }
  const git = (...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 26 });
  const from = git('merge-base', o.base, 'HEAD').stdout.trim();
  if (!from) { console.error(`check: no common commit with ${o.base}`); process.exit(2); }
  const changed = git('diff', '--cached', '--name-only', '--no-renames', '-z', from).stdout.split('\0').filter(Boolean);
  const loose = git('status', '--porcelain=v1', '-z').stdout.split('\0').filter((l) => l && l[1] !== ' ');
  if (loose.length) console.log(`check: note: ${loose.length} file(s) here are changed or new and not staged; they are NOT checked: ${loose.slice(0, 6).map((l) => l.slice(3)).join(', ')}${loose.length > 6 ? ', …' : ''}`);
  console.log(`check: ${changed.length} files changed against ${o.base} (${from.slice(0, 7)})`);
  let notRun = 0, wrong = 0;
  const ok = await checkTree({ from: cwd, startFor: o.startFor, report: (r) => { notRun = r.notRun; wrong = r.failed.length; }, modules: existsSync(join(cwd, 'node_modules')) ? cwd : mainCheckout(cwd) ?? cwd, changed, base: from, browser: true, all: o.all, only: o.only.length ? o.only : undefined });
  console.log(ok ? 'check: all passed; a landing of the same files repeats none of it' : notRun && !wrong ? `check: the time was up with ${notRun} checks not run; run it again` : 'check: a check failed');
  process.exit(ok ? 0 : notRun && !wrong ? 4 : 1);
}
