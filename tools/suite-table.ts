// Reads the browser-suite table from a checked-out tree (checkpoint's isolated copy), not from the working tree:
// another worker's unfinished row must not block a commit that does not include its files.
// A row whose test/browser/<script>.ts is missing in that tree is skipped, with a printed note.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Suite } from './browser-suites.ts';

export type Table = { suites: Suite[]; select: (changed: string[], all: boolean) => Suite[]; skipped: string[] };

export async function loadSuiteTable(dir: string, log: (s: string) => void = console.log): Promise<Table> {
  const mod = await import(join(dir, 'tools/browser-suites.ts')) as { SUITES: Suite[]; select: (changed: string[], all: boolean) => Suite[] };
  const missing = (s: Suite) => !existsSync(join(dir, `test/browser/${s.script}.ts`));
  const skipped = mod.SUITES.filter(missing).map((s) => s.name);
  for (const n of skipped) log(`checkpoint: skipping browser suite ${n}: test/browser/${mod.SUITES.find((s) => s.name === n)!.script}.ts is not in the checked tree`);
  return { suites: mod.SUITES.filter((s) => !missing(s)), select: (c, a) => mod.select(c, a).filter((s) => !skipped.includes(s.name)), skipped };
}

const TABLE = 'tools/browser-suites.ts', PACKAGE = 'package.json';
const otherThanScripts = (text: string) => { const { scripts: _, ...rest } = JSON.parse(text); return JSON.stringify(rest); };

/** The suites for a change, given how files were before it (`before`: a path's old text, null when unknown).
 *  Registering a test edits the table and package.json's scripts: that runs the new or changed rows, not every
 *  suite. Whatever cannot be compared, or is the same as before, counts as a change to everything. */
export async function suitesFor(table: Table, dir: string, changed: string[], all: boolean, before?: (path: string) => string | null): Promise<Suite[]> {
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
  const chosen = new Set(table.select(left, all).map((s) => s.name));
  return table.suites.filter((s) => chosen.has(s.name) || rows.has(s.name));
}
