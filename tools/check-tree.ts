// The checks behind checkpoint.ts and land.ts: a worktree's INDEX is copied to a temp folder (unfinished files are
// left out), then typecheck, `bun test` and, with browser, the matching browser suites run there side by side.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Suite } from './browser-suites.ts';
import { indexKey, openPasses, stagedFiles, watchCopy } from './passes.ts';
import { JOBS, runAll, type Job } from './run-checks.ts';
import { chooseFor, loadSuiteTable } from './suite-table.ts';
import { failedFiles, fileTimes, unitFiles, unitParts } from './unit-parts.ts';

export interface CheckOptions { /** the worktree whose index is checked */ from: string; /** the checkout whose node_modules to use */ modules: string; changed: string[]; /** the commit `changed` is counted from, in `from`: to see what changed in package.json and the suite table */ base?: string; browser?: boolean; all?: boolean;
  /** only these browser suites: no typecheck, no unit tests */ only?: string[];
  /** only these unit test files (with `only`: and those suites) */ onlyUnit?: string[];
  /** for a tag: a pass that came after a failure on the same files is run again; every check runs to its end, at low priority */ sure?: boolean;
  /** start no new check after this many seconds (those running finish); the run then counts as not passed, and says so */ startFor?: number;
  /** told what happened, also when a check failed */ report?: (r: CheckReport) => void }
export interface CheckReport { ok: boolean; /** the checks with a wrong result: `browser <suite>`, `unit <test file>`, `typecheck`, `last digit` */ failed: string[]; /** checks whose pass on these files came after a failure or a time limit */ unsteady: string[]; ran: number; remembered: number; /** checks never started because the time given was up */ notRun: number }

export function run(cmd: string[], cwd: string, quiet = false): boolean {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: 'utf8' });
  if (!quiet || r.status !== 0) process.stdout.write((r.stdout ?? '') + (r.stderr ?? ''));
  return r.status === 0;
}
const readText = (p: string) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const lockOf = (dir: string) => { try { return readFileSync(join(dir, 'bun.lock'), 'utf8'); } catch { return ''; } };

/** The unit tests that hold a generated file in the repository to what its generator makes now. They run once more as the
 *  check `last digit`, with sin, cos and the like a last digit off (test/other-machine.ts), as they are on the Linux that
 *  GitHub tests on: a file that matches only on the computer that made it stops here and not there (#943). */
export const OTHER_MACHINE = ['test/library-models.test.ts', 'test/library-pieces.test.ts'];

/** Generated files that a unit test builds again in place (test/library-models.test.ts: every model, compared by shape, so a
 *  last digit may differ from what is staged). The unit tests run in a copy of their own, where these may differ. */
export const BUILT_IN_PLACE = ['library/models/'];

export async function checkTree(o: CheckOptions): Promise<boolean> {
  const tmp = mkdtempSync(join(tmpdir(), 'hs-checkpoint-')), report = `${tmp}-tests.xml`, t0 = Date.now(), reports: string[] = [];
  try {
    const staged = stagedFiles(o.from);
    if (!run(['git', 'checkout-index', '-a', `--prefix=${tmp}/`], o.from)) throw new Error('cannot copy the tree');
    const files = staged && staged.all === indexKey(o.from) ? staged : null;              // something was staged meanwhile: remember nothing
    if (lockOf(tmp) === lockOf(o.modules)) symlinkSync(join(o.modules, 'node_modules'), join(tmp, 'node_modules'));
    else if (!run(['bun', 'install', '--frozen-lockfile'], tmp, true)) throw new Error('bun install failed (bun.lock changed)');
    // what the copy held when it was made: a test that writes into it, or an edit, ends the remembering for this run
    const moved = files ? watchCopy(tmp, files.lines) : () => [];
    const whole = (j: { cmd: string[] }) => (j.cmd[0] === 'bun' && /^test\/browser\//.test(j.cmd[1] ?? '') ? files!.suite(j.cmd[1]!, tmp) : files!.all);
    // --parallel: bun then gives every test file globals of its own; in one plain `bun test` a test's made-up `document` is still there for the next file
    const UNIT = ['bun', 'test', '--parallel=2', '--timeout', '120000'];
    const typecheck: Job = { name: 'typecheck', cmd: ['bun', 'run', 'typecheck'], secs: 5, limit: 180 };
    const some = !!(o.only || o.onlyUnit), tests = o.onlyUnit ? unitFiles(tmp).filter((f) => o.onlyUnit!.includes(f)) : o.only ? [] : unitFiles(tmp), unit = (f: string) => ({ name: `unit ${f}`, cmd: [...UNIT, `./${f}`] });
    const digit = some ? [] : OTHER_MACHINE.filter((f) => existsSync(join(tmp, f)));
    // its own copy: these tests build generated files in place, which must not be what the other checks read
    const second = digit.length && existsSync(join(tmp, 'test/other-machine.ts')) ? `${tmp}-digit` : '';
    // the unit tests too: one of them builds the library's models again in place, and a browser suite must not read a file half written
    const units0 = `${tmp}-unit`;
    const lastDigit: Job[] = second ? [{ name: 'last digit', cmd: ['bun', 'test', '--preload', './test/other-machine.ts', '--timeout', '120000', ...digit], secs: 10, limit: 300, cwd: second }] : [];
    if (second) { if (!run(['git', 'checkout-index', '-a', `--prefix=${second}/`], o.from)) throw new Error('cannot copy the tree'); symlinkSync(join(tmp, 'node_modules'), join(second, 'node_modules')); }
    if (tests.length) { if (!run(['git', 'checkout-index', '-a', `--prefix=${units0}/`], o.from)) throw new Error('cannot copy the tree'); symlinkSync(join(tmp, 'node_modules'), join(units0, 'node_modules')); }
    const movedUnit = files && tests.length ? watchCopy(units0, files.lines, (p) => BUILT_IN_PLACE.some((d) => p.startsWith(d))) : () => [];
    const env: Record<string, string> = {}, browser: Job[] = [];
    if ((o.browser && !o.onlyUnit) || o.only) {
      const table = await loadSuiteTable(tmp);
      const unknown = (o.only ?? []).filter((n) => !table.suites.some((x) => x.name === n));
      if (unknown.length) throw new Error(`no browser suite ${unknown.join(', ')} in the checked tree`);
      const pick = o.only ? null : await chooseFor(table, tmp, o.changed, !!o.all, o.base ? (p) => { const r = spawnSync('git', ['show', `${o.base}:${p}`], { cwd: o.from, encoding: 'utf8' }); return r.status === 0 ? r.stdout : null; } : undefined);
      const suites: Suite[] = pick ? pick.run : table.suites.filter((x) => o.only!.includes(x.name));
      console.log(`checkpoint: browser suites: ${suites.map((x) => x.name).join(', ')}${o.all ? ' (all)' : ''}`);
      if (pick?.why && !o.all) console.log(`checkpoint: ${pick.why}`);
      if (pick?.left.length) console.log(`checkpoint: left for the tag: ${pick.left.length} of ${table.suites.length} browser suites, which no changed path calls for (\`bun run tag\` runs every suite; --browser=all runs them now): ${pick.left.map((x) => x.name).join(', ')}`);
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
    }
    const light = some ? [] : [typecheck, ...lastDigit];
    const passes = openPasses(files && whole, [...light, ...tests.map(unit), ...browser]);
    const has = (name: string) => passes.has(name, o.sure);
    // the unit tests: the files not remembered, in parts of one slot each, longest files spread first
    const todo = tests.filter((f) => !has(unit(f).name)), took = fileTimes();
    const parts = unitParts(todo, (f) => took.get(f)), partOf = new Map<string, string[]>();
    const units: Job[] = parts.map((fs, i) => {
      const name = parts.length > 1 ? `unit tests ${i + 1}/${parts.length}` : 'unit tests', out = `${report}.${i}`;
      partOf.set(name, fs); reports.push(out);
      return { name, cmd: [...UNIT, '--reporter=junit', `--reporter-outfile=${out}`, ...fs.map((f) => `./${f}`)], report: out, secs: 120, limit: 900, first: true, cwd: units0 };
    });
    const jobs: Job[] = [...light.filter((j) => !has(j.name)), ...units, ...browser.filter((j) => !has(j.name))];
    const known = [...light, ...browser].filter((j) => has(j.name)).map((j) => j.name.replace('browser ', ''));
    if (tests.length) console.log(`checkpoint: unit tests: ${todo.length} of ${tests.length} files to run, in ${parts.length} part${parts.length === 1 ? '' : 's'}${tests.length > todo.length ? `; ${tests.length - todo.length} already passed on the same files` : ''}`);
    if (known.length) console.log(`checkpoint: ${known.length} of ${light.length + browser.length} other checks already passed on the same files, skipped (CHECKPOINT_FRESH=1 runs them): ${known.join(', ')}`);
    const names = (j: Job) => partOf.get(j.name)?.map((f) => unit(f).name) ?? [j.name], failedNames: string[] = [];
    // A test may build a generated file again in place: while it writes, the file is not what was staged. So look again a few
    // times before taking the copy as changed; as long as it stays changed nothing is remembered, and each file is named once.
    const told = new Set<string>();
    const changedNow = (look: () => string[]): string[] => { let now = look(); for (let i = 0; i < 4 && now.length; i++) { Bun.sleepSync(400); now = look(); } return now; };
    const clean = (j: Job) => {
      const now = changedNow(partOf.has(j.name) ? movedUnit : moved), fresh = now.filter((f) => !told.has(f));
      if (fresh.length) { for (const f of fresh) told.add(f); console.log(`checkpoint: NOTE: the checked copy is not what was staged (${fresh.slice(0, 5).join(', ')}${fresh.length > 5 ? ` and ${fresh.length - 5} more` : ''}: a test wrote there); nothing is remembered while it stays so`); }
      return !now.length;
    };
    const passed = (j: Job, again: boolean) => { if (clean(j)) for (const n of names(j)) passes.add(n, again ? 'ran out of time first' : undefined); };
    console.log(`checkpoint: running ${jobs.length} checks ${JOBS} at a time (the copy${env.HS_APP_DIR || env.HS_VIEWER_JS ? ' and the builds' : ''} took ${((Date.now() - t0) / 1000).toFixed(1)}s) …`);
    let notRun = 0;
    const done = await runAll(jobs, tmp, o.sure ? true : undefined, passed, { nice: o.sure, startFor: o.startFor, unfinished: (n) => { notRun = n; }, failed: (j) => {
      // of a part of the unit tests: the files its report says failed, else all of them
      const bad = j.report && partOf.has(j.name) ? failedFiles(readText(j.report)).filter((f) => partOf.get(j.name)!.includes(f)).map((f) => unit(f).name) : [];
      const which = bad.length ? bad : names(j);
      failedNames.push(...which);
      if (clean(j)) for (const n of which) passes.fail(n);
    } });
    const ok = done && !notRun;
    if (!done) console.error('checkpoint: a check failed in the isolated tree');
    const unsteady = passes.unsteady();
    if (unsteady.length) console.log(`checkpoint: NOTE: passed on these files only after a failure or a time limit (a tag runs them again): ${unsteady.join(', ')}`);
    o.report?.({ ok, failed: failedNames, unsteady, notRun, ran: jobs.length - notRun, remembered: known.length + tests.length - todo.length });
    return ok;
  } catch (e) { console.error(`checkpoint: ${(e as Error).message}`); return false; } finally { rmSync(tmp, { recursive: true, force: true }); rmSync(`${tmp}-digit`, { recursive: true, force: true }); rmSync(`${tmp}-unit`, { recursive: true, force: true }); for (const r of reports) rmSync(r, { force: true }); }
}
