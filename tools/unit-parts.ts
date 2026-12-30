// The unit tests of a landing, in parts of one check slot each (#1032): the whole run as one check held three slots for six to
// thirteen minutes, so the long browser suites that started beside it ran out of time, and a time limit meant all of it again.
// A part is `bun test --parallel=2 <files>` (two workers; with --parallel every file gets globals of its own, which a plain
// `bun test` of many files does not give). A part that runs out of time is tried once more alone, the others are not.
import { Glob } from 'bun';
import { openSlots } from './slots.ts';

/** The test files `bun test` finds in a tree: its own name patterns; node_modules (a link) and hidden folders are not entered. */
export function unitFiles(dir: string): string[] {
  return [...new Glob('**/*{.test,.spec,_test,_spec}.{ts,tsx,js,jsx,mjs,cjs,mts,cts}').scanSync({ cwd: dir, onlyFiles: true })].filter((f) => !f.split('/').includes('node_modules')).sort();
}

/** What each test file took when it last passed here, in seconds, from the tests' own times (tools/test-times.ts). */
export function fileTimes(dir?: string): Map<string, number> {
  const by = new Map<string, number>();
  try {
    const db = openSlots(dir);
    try { for (const r of db.query('select name, secs from test_times').all() as { name: string; secs: number }[]) { const f = `test/${r.name.split(' > ')[0]}`; by.set(f, (by.get(f) ?? 0) + r.secs); } } finally { db.close(); }
  } catch { /* nothing is known: parts by count */ }
  return by;
}

/** Splits the files into parts of about `target` seconds (at most `max` parts), longest file first into the lightest part.
 *  A file with no known time counts as `unknown` seconds. Every file is in exactly one part; the order within a part is by name. */
export function unitParts(files: readonly string[], secs: (file: string) => number | undefined = () => undefined, o: { target?: number; max?: number; unknown?: number } = {}): string[][] {
  const t = (f: string) => secs(f) ?? o.unknown ?? 2, total = files.reduce((a, f) => a + t(f), 0);
  const n = Math.max(1, Math.min(o.max ?? 8, files.length, Math.ceil(total / (o.target ?? 240))));
  const parts = Array.from({ length: n }, () => ({ files: [] as string[], secs: 0 }));
  for (const f of [...files].sort((a, b) => t(b) - t(a) || (a < b ? -1 : 1))) { const p = parts.reduce((m, x) => (x.secs < m.secs ? x : m)); p.files.push(f); p.secs += t(f); }
  return parts.filter((p) => p.files.length).map((p) => p.files.sort());
}

/** The test files with a failed test, from the report `bun test --reporter=junit` wrote; empty when it tells of none (a crash). */
export function failedFiles(xml: string): string[] {
  const bad = new Set<string>();
  for (const [, head] of xml.matchAll(/<testsuite\b([^>]*)>/g)) { const file = /\sfile="([^"]*)"/.exec(head!)?.[1], n = Number(/\sfailures="(\d+)"/.exec(head!)?.[1]); if (file && n > 0) bad.add(file); }
  return [...bad].sort();
}
