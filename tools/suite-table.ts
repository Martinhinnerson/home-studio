// Reads the browser-suite table from a checked-out tree (checkpoint's isolated copy), not from the working tree:
// another worker's unfinished row must not block a commit that does not include its files.
// A row whose test/browser/<script>.ts is missing in that tree is skipped, with a printed note.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import type { Suite } from './browser-suites.ts';

export type Choice = { run: Suite[]; /** not run: left for the tag */ left: Suite[]; /** why more than the matching rows ran, in words; empty when only they did */ why: string };
export type Table = { suites: Suite[]; select: (changed: string[], all: boolean) => Suite[]; skipped: string[];
  /** as `choose` in tools/browser-suites.ts; a tree from before it has only `select` */ choose: (changed: string[], all: boolean, known?: (p: string) => boolean) => Choice };

export async function loadSuiteTable(dir: string, log: (s: string) => void = console.log): Promise<Table> {
  type Chosen = { run: Suite[]; left: Suite[]; broad: string[]; unknown: string[]; everything: string[] };
  const mod = await import(join(dir, 'tools/browser-suites.ts')) as { SUITES: Suite[]; select: (changed: string[], all: boolean) => Suite[]; choose?: (changed: string[], all: boolean, known?: (p: string) => boolean) => Chosen };
  const missing = (s: Suite) => !existsSync(join(dir, `test/browser/${s.script}.ts`));
  const skipped = mod.SUITES.filter(missing).map((s) => s.name);
  for (const n of skipped) log(`checkpoint: skipping browser suite ${n}: test/browser/${mod.SUITES.find((s) => s.name === n)!.script}.ts is not in the checked tree`);
  const there = (xs: Suite[]) => xs.filter((s) => !skipped.includes(s.name)), few = (xs: string[]) => `${xs.slice(0, 4).join(', ')}${xs.length > 4 ? ` and ${xs.length - 4} more` : ''}`;
  const choose = (c: string[], a: boolean, known?: (p: string) => boolean): Choice => {
    if (!mod.choose) { const run = there(mod.select(c, a)); return { run, left: there(mod.SUITES).filter((s) => !run.includes(s)), why: '' }; }
    const r = mod.choose(c, a, known);
    const why = a ? 'all were asked for' : r.everything.length ? `${few(r.everything)} changed, which every suite depends on`
      : [r.broad.length ? `${few(r.broad)} changed, which any suite may depend on` : '', r.unknown.length ? `no row covers ${few(r.unknown)}` : ''].filter(Boolean).join('; ');
    return { run: there(r.run), left: there(r.left), why: why && !a && !r.everything.length ? `the broad core as well: ${why}` : why };
  };
  return { suites: there(mod.SUITES), select: (c, a) => there(mod.select(c, a)), skipped, choose };
}

/** For each file under test/ that a suite's script imports (directly or through other files there): the suites that do. */
export function helperUsers(table: Table, dir: string): Map<string, Set<string>> {
  const tp = new Bun.Transpiler({ loader: 'ts' }), deps = new Map<string, string[]>(), users = new Map<string, Set<string>>();
  const of = (f: string): string[] => {
    if (deps.has(f)) return deps.get(f)!;
    let out: string[] = [];
    deps.set(f, out);
    try {
      out = tp.scanImports(readFileSync(join(dir, f), 'utf8')).filter((i) => i.path.startsWith('.')).map((i) => normalize(join(dirname(f), i.path)))
        .map((p) => (existsSync(join(dir, p)) ? p : `${p}.ts`)).filter((p) => p.startsWith('test/') && existsSync(join(dir, p)));
    } catch { /* cannot be read: nothing is known of it */ }
    deps.set(f, out);
    return out;
  };
  for (const s of table.suites) {
    const seen = new Set<string>();
    for (const q = [`test/browser/${s.script}.ts`]; q.length;) for (const d of of(q.pop()!)) if (!seen.has(d)) { seen.add(d); q.push(d); }
    for (const f of seen) users.set(f, (users.get(f) ?? new Set()).add(s.name));
  }
  return users;
}

const TABLE = 'tools/browser-suites.ts', PACKAGE = 'package.json';
const otherThanScripts = (text: string) => { const { scripts: _, ...rest } = JSON.parse(text); return JSON.stringify(rest); };

/** The suites for a change, given how files were before it (`before`: a path's old text, null when unknown).
 *  Registering a test edits the table and package.json's scripts: that runs the new or changed rows, not every
 *  suite. A helper under test/ runs the suites that import it. Whatever cannot be compared, or is the same as before,
 *  counts as changed. `left`: the suites not run, for the tag. */
export async function chooseFor(table: Table, dir: string, changed: string[], all: boolean, before?: (path: string) => string | null): Promise<Choice> {
  let left = changed;
  const rows = new Set<string>();
  const now = (p: string) => readFileSync(join(dir, p), 'utf8');
  if (!all && before) {
    try {
      const old = changed.includes(PACKAGE) ? before(PACKAGE) : null;
      if (old && old !== now(PACKAGE) && otherThanScripts(old) === otherThanScripts(now(PACKAGE))) left = left.filter((p) => p !== PACKAGE);
    } catch { /* not comparable: everything */ }
    const old = changed.includes(TABLE) ? before(TABLE) : null;
    if (old && old !== now(TABLE)) {
      const tmp = mkdtempSync(join(tmpdir(), 'hs-suites-before-'));
      try {
        writeFileSync(join(tmp, 'before.ts'), old);
        const was = new Map((await import(join(tmp, 'before.ts')) as { SUITES: Suite[] }).SUITES.map((s) => [s.name, JSON.stringify(s)]));
        for (const s of table.suites) if (was.get(s.name) !== JSON.stringify(s)) rows.add(s.name);
        left = left.filter((p) => p !== TABLE);
      } catch { /* not comparable: everything */ } finally { rmSync(tmp, { recursive: true, force: true }); }
    }
  }
  // a file under test/ that is not a suite's own: the suites that import it
  const helpers = left.filter((p) => /^test\/.+\.ts$/.test(p) && !/\.test\.ts$/.test(p) && !table.suites.some((s) => p === `test/browser/${s.script}.ts`));
  const users = !all && helpers.length ? helperUsers(table, dir) : new Map<string, Set<string>>();
  for (const p of helpers) for (const n of users.get(p) ?? []) rows.add(n);
  const c = table.choose(left, all, (p) => users.has(p)), chosen = new Set(c.run.map((s) => s.name));
  const run = table.suites.filter((s) => chosen.has(s.name) || rows.has(s.name));
  return { run, left: table.suites.filter((s) => !run.includes(s)), why: c.why };
}
/** `chooseFor(...).run`. */
export async function suitesFor(table: Table, dir: string, changed: string[], all: boolean, before?: (path: string) => string | null): Promise<Suite[]> {
  return (await chooseFor(table, dir, changed, all, before)).run;
}
