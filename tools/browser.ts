// bun run test:browser [name ...|--all|--changed [--base main]] [--list]: the browser suites (test/browser/<name>.ts), side by side with a
// time limit each. No names: the smoke suites plus editor and bugs. --all: every suite (viewer included).
// Names as in tools/browser-suites.ts. Needs installed Chrome or CHROME_PATH.
import { spawnSync } from 'node:child_process';
import { SUITES } from './browser-suites.ts';
import { loadSuiteTable, suitesFor } from './suite-table.ts';
import { JOBS, runAll } from './run-checks.ts';

const args = process.argv.slice(2);
const names = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '--base');
const unknown = names.filter((n) => !SUITES.some((s) => s.name === n));
if (unknown.length) { console.error(`unknown suite ${unknown.join(', ')}; known: ${SUITES.map((s) => s.name).join(', ')}`); process.exit(2); }
/** --changed [--base main]: the suites a landing would pick for what this branch changed against `base` (committed or not),
 *  so that a worker runs them before its branch is joined: a test another branch's change made outdated fails here in
 *  minutes, not at the end of a landing (#943). */
async function forChanges(): Promise<typeof SUITES> {
  const cwd = process.cwd(), git = (...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 26 });
  const base = args.includes('--base') ? args[args.indexOf('--base') + 1]! : 'main', from = git('merge-base', base, 'HEAD').stdout.trim();
  if (!from) { console.error(`no common commit with ${base}`); process.exit(2); }
  const changed = [...new Set([...git('diff', '--name-only', '--no-renames', '-z', from).stdout.split('\0'), ...git('ls-files', '--others', '--exclude-standard', '-z').stdout.split('\0')].filter(Boolean))];
  const suites = await suitesFor(await loadSuiteTable(cwd), cwd, changed, false, (p) => { const r = git('show', `${from}:${p}`); return r.status === 0 ? r.stdout : null; });
  console.log(`${changed.length} files changed against ${base}: ${suites.length} of ${SUITES.length} suites`);
  return suites;
}
const chosen = args.includes('--all') ? SUITES : args.includes('--changed') ? await forChanges() : names.length ? SUITES.filter((s) => names.includes(s.name)) : SUITES.filter((s) => s.smoke || ['editor', 'bugs'].includes(s.name));
console.log(`browser suites: ${chosen.map((s) => s.name).join(', ')} (${JOBS} at a time)`);
if (args.includes('--list')) process.exit(0);
const ok = await runAll(chosen.map((s) => ({ name: `browser ${s.name}`, cmd: ['bun', `test/browser/${s.script}.ts`], secs: s.secs, limit: s.limit ?? 150, weight: s.weight, env: s.env })), process.cwd(), args.includes('--keep-going') || !!process.env.CHECKPOINT_KEEP_GOING);
process.exit(ok ? 0 : 1);
