import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { BASELINE_PATH, SCENARIOS, compare, diffPaths, runScenario } from '../tools/bench-agent.ts';

// The agent-modelling benchmarks (P6): scripted CLI sessions on public fixtures, compared to the stored
// baseline: correctness, unintended edits, calls, ops and previews exactly; response bytes within 10%; time never.
const base = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));

test('the baseline covers every scenario', () => {
  expect(existsSync(BASELINE_PATH)).toBe(true);
  expect(Object.keys(base).sort()).toEqual(Object.keys(SCENARIOS).sort());
});

test('diffPaths finds added, removed and changed leaves', () => {
  expect(diffPaths({ a: [1, { b: 2 }], c: 1 }, { a: [1, { b: 3 }, 4], d: 1 })).toEqual(['a[1].b', 'a[2]', 'c', 'd']);
  expect(diffPaths({ a: 1 }, { a: 1 })).toEqual([]);
});

test('a result that drifts from the baseline is reported', () => {
  const r = { scenario: 'x', correct: true, failed: [], unintended: 0, unintendedPaths: [], calls: 5, ops: 2, bytes: 1000, previews: 1, ms: 1 };
  const b = { correct: true, failed: [], unintended: 0, unintendedPaths: [], calls: 5, ops: 2, bytes: 1000, previews: 1 };
  expect(compare(r, b)).toEqual([]);
  expect(compare({ ...r, bytes: 1090 }, b)).toEqual([]);
  expect(compare({ ...r, bytes: 1200, ops: 3, unintended: 1 }, b).length).toBe(3);
});

test('every scenario ends correct, with no unintended edit, and matches the baseline', async () => {
  const results = await Promise.all(Object.keys(SCENARIOS).map(runScenario));
  for (const r of results) {
    expect({ scenario: r.scenario, failed: r.failed, unintended: r.unintendedPaths }).toEqual({ scenario: r.scenario, failed: [], unintended: [] });
    expect(compare(r, base[r.scenario])).toEqual([]);
  }
  // the delta is smaller than re-reading every row for the same change
  const by = Object.fromEntries(results.map((r) => [r.scenario, r]));
  expect(by['villa-since'].bytes).toBeLessThan(by['villa'].bytes);
}, 90000);
