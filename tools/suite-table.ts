// Reads the browser-suite table from a checked-out tree (checkpoint's isolated copy), not from the working tree:
// another worker's unfinished row must not block a commit that does not include its files.
// A row whose test/browser/<script>.ts is missing in that tree is skipped, with a printed note.
import { existsSync } from 'node:fs';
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
