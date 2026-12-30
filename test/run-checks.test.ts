// What a failed check prints: every failed test is named, also those above the last lines (#615).
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { failedAbove, lastTimes, startOrder, type Job } from '../tools/run-checks.ts';

const noise = Array.from({ length: 30 }, (_, i) => `noise ${i}`);
const text = ['test/a.test.ts:', 'error: expect(received).toBeLessThan(expected)', '', 'Expected: < 16', 'Received: 22.6', '(fail) a keystroke stays under 16 ms [3635.14ms]', ...noise, '(fail) the last one [1ms]', ' 4612 pass', ' 2 fail'];

test('a failure above the tail is printed with its reason, one inside it is not repeated', () => {
  expect(failedAbove(text, 10)).toEqual(['failed above the lines shown:', 'error: expect(received).toBeLessThan(expected)', 'Expected: < 16', 'Received: 22.6', '(fail) a keystroke stays under 16 ms [3635.14ms]']);
});
test('a failure with no reason near it is still named; nothing is added when all of it shows', () => {
  expect(failedAbove(['x', '(fail) alone [1ms]', ...noise], 10)).toEqual(['failed above the lines shown:', '(fail) alone [1ms]']);
  expect(failedAbove(text, 100)).toEqual([]);
  expect(failedAbove(noise, 5)).toEqual([]);
});

test('checks start slowest first by what they took last time, the unit tests before all; a time is kept between runs', () => {
  const job = (name: string, secs: number, first = false): Job => ({ name, cmd: [], secs, limit: 60, first });
  const jobs = [job('a', 5), job('b', 60), job('unit tests', 200, true), job('c', 30)];
  expect(startOrder(jobs).map((j) => j.name)).toEqual(['unit tests', 'b', 'c', 'a']);
  const dir = mkdtempSync(join(tmpdir(), 'hs-times-'));
  try {
    lastTimes(dir).set('a', 227.4);                                  // the table said 5 s
    lastTimes(dir).set('unit tests', 3);
    const kept = lastTimes(dir);
    expect(kept.get('a')).toBe(227.4);
    expect(kept.get('b')).toBeUndefined();
    expect(startOrder(jobs, kept.get).map((j) => j.name)).toEqual(['unit tests', 'a', 'b', 'c']);
    // what failed last time comes before the slow ones, until it passes or a day has gone
    kept.fail('c');
    let clock = Date.now();
    const next = lastTimes(dir, () => clock);
    expect(next.failed('c')).toBe(true);
    expect(startOrder(jobs, next.get, next.failed).map((j) => j.name)).toEqual(['unit tests', 'c', 'a', 'b']);
    clock += 25 * 3600_000;
    expect(lastTimes(dir, () => clock).failed('c')).toBe(false);
    clock -= 25 * 3600_000;
    next.set('c', 12);
    expect(lastTimes(dir, () => clock).failed('c')).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
