// How long each unit test took, from the report `bun test --reporter=junit` writes: a landing prints the slowest and those
// that take much longer than when they last passed here (#943). A note, never a failure: the tests have long limits, since a
// short one measures how busy the machine is, so this is what tells that a test, or the code under it, became slow.
import { openSlots } from './slots.ts';

export interface TestTime { name: string; secs: number }
const plain = (s: string) => s.replace(/&(?:lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+)|amp);/gi, (m, d, x) => (d ? String.fromCodePoint(Number(d)) : x ? String.fromCodePoint(parseInt(x, 16)) : ({ '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' } as Record<string, string>)[m.toLowerCase()] ?? m));

/** Every test in the report that ran, slowest first; of several with one name in one file the slowest. */
export function readTimes(xml: string): TestTime[] {
  const by = new Map<string, number>();
  for (const [, head, end, rest] of xml.matchAll(/<testcase\b([^>]*?)(\/?)>(\s*<skipped)?/g)) {
    if (!end && rest) continue;
    const at = (k: string) => plain(new RegExp(`\\s${k}="([^"]*)"`).exec(head!)?.[1] ?? ''), secs = Number(at('time'));
    const name = [at('file').replace(/^test\//, ''), at('classname'), at('name')].filter(Boolean).join(' > ');
    if (Number.isFinite(secs)) by.set(name, Math.max(secs, by.get(name) ?? 0));
  }
  return [...by].map(([name, secs]) => ({ name, secs })).sort((a, b) => b.secs - a.secs);
}

/** How much slower the machine was than last time: the middle of what the tests of 20 ms and more took against before. */
export function pace(now: readonly TestTime[], before: ReadonlyMap<string, number>): number {
  const r = now.flatMap(({ name, secs }) => { const b = before.get(name); return b && b >= 0.02 ? [secs / b] : []; }).sort((a, b) => a - b);
  return r.length < 20 ? 1 : r[r.length >> 1]!;
}
/** The tests that took three times as long as before and a second more, after what the machine itself was slower. */
export function slower(now: readonly TestTime[], before: ReadonlyMap<string, number>): (TestTime & { was: number })[] {
  const by = Math.max(1, pace(now, before));
  return now.flatMap((t) => { const was = before.get(t.name); return was !== undefined && t.secs > 3 * was * by && t.secs > was * by + 1 ? [{ ...t, was }] : []; });
}

/** The lines to print for a run that passed; its times are then what the next run is held against. `dir`: another store, for tests. */
export function noteTimes(xml: string, dir?: string): string[] {
  const now = readTimes(xml); if (!now.length) return [];
  let before = new Map<string, number>();
  try {
    const db = openSlots(dir);
    try {
      db.exec('create table if not exists test_times (name text primary key, secs real)');
      before = new Map((db.query('select name, secs from test_times').all() as TestTime[]).map((r) => [r.name, r.secs]));
      db.transaction(() => { const put = db.prepare('insert or replace into test_times values (?, ?)'); for (const t of now) put.run(t.name, t.secs); })();
    } finally { db.close(); }
  } catch { /* nothing is remembered; the slowest are still told */ }
  const s = (n: number) => `${n.toFixed(1)}s`, late = slower(now, before), by = pace(now, before);
  return [
    `the slowest unit tests: ${now.slice(0, 10).map((t) => `${s(t.secs)} ${t.name}`).join('; ')}`,
    ...(late.length ? [`NOTE: ${late.length} unit test${late.length > 1 ? 's' : ''} took much longer than last time${by > 1.2 ? ` (the machine itself was ${by.toFixed(1)} times slower)` : ''}; has something become slow?`, ...late.slice(0, 20).map((t) => `  ${s(t.was)} -> ${s(t.secs)} ${t.name}`)] : []),
  ];
}
