// bun run test:browser [name ...|--all]: the browser suites (test/browser/<name>.ts), side by side with a
// time limit each. No names: the smoke suites plus editor and bugs. --all: every suite (viewer included).
// Names as in tools/browser-suites.ts. Needs installed Chrome or CHROME_PATH.
import { SUITES } from './browser-suites.ts';
import { JOBS, runAll } from './run-checks.ts';

const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith('-'));
const unknown = names.filter((n) => !SUITES.some((s) => s.name === n));
if (unknown.length) { console.error(`unknown suite ${unknown.join(', ')}; known: ${SUITES.map((s) => s.name).join(', ')}`); process.exit(2); }
const chosen = args.includes('--all') ? SUITES : names.length ? SUITES.filter((s) => names.includes(s.name)) : SUITES.filter((s) => s.smoke || ['editor', 'bugs'].includes(s.name));
console.log(`browser suites: ${chosen.map((s) => s.name).join(', ')} (${JOBS} at a time)`);
const ok = await runAll(chosen.map((s) => ({ name: `browser ${s.name}`, cmd: ['bun', `test/browser/${s.script}.ts`], secs: s.secs, limit: s.limit ?? 150, weight: s.weight, env: s.env })), process.cwd(), args.includes('--keep-going') || !!process.env.CHECKPOINT_KEEP_GOING);
process.exit(ok ? 0 : 1);
