// Where the time goes (docs/performance.md): the editor's stages add their milliseconds and count their runs here.
// Always on: a stage costs two clock reads. `bun run perf <house>` prints them per action (tools/perf.ts), the work
// guard (test/perf-work.test.ts, test/browser/perf-guard.ts) holds the counts, and in the editor's console
// `studio.perf.read()` shows what ran since `studio.perf.reset()`. No names or values of the house are kept.

const ms: Record<string, number> = {};
const count: Record<string, number> = {};
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Add `took` ms to a stage and count one run of it. */
export function note(name: string, took: number): void {
  ms[name] = (ms[name] ?? 0) + took;
  count[name] = (count[name] ?? 0) + 1;
}

/** Run `fn` as one run of the stage `name`. Stages may nest: an inner one is also in the outer one's time. */
export function stage<T>(name: string, fn: () => T): T {
  const t = now();
  try { return fn(); } finally { note(name, now() - t); }
}

/** Count something that is not timed (a build asked for, a floor sent). */
export function tally(name: string, by = 1): void {
  count[name] = (count[name] ?? 0) + by;
}

const marks: Record<string, number> = {};

/** A moment of opening a house (docs/performance.md, Opening): ms since the page was asked for, the first time only,
 *  so the first house opened in a page is the one described. `reset` leaves these alone. */
export function mark(name: string): void {
  marks[name] ??= now();
}

export function reset(): void {
  for (const k of Object.keys(ms)) delete ms[k];
  for (const k of Object.keys(count)) delete count[k];
}

export function read(): { ms: Record<string, number>; count: Record<string, number>; marks: Record<string, number> } {
  return { ms: { ...ms }, count: { ...count }, marks: { ...marks } };
}

export const perf = { note, stage, tally, mark, reset, read };
