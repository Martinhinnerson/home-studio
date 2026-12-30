// What a failed check prints: every failed test is named, also those above the last lines (#615).
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { busyStepTimeout, failedAbove, lastTimes, startOrder, type Job } from '../tools/run-checks.ts';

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

test("a step of Playwright's that ran out of time on a busy machine is tried again; an assertion, or a quiet machine, never", () => {
  const click = 'something\nTimeoutError: click: Timeout 8000ms exceeded.\nCall log:\n  - waiting for locator';
  const shot = 'page.screenshot: Timeout 45000ms exceeded.\nTimeoutError: screenshot: Timeout 45000ms exceeded.';
  expect(busyStepTimeout(click, 20, 8)).toBe(true);
  expect(busyStepTimeout(shot, 6, 8)).toBe(true);
  expect(busyStepTimeout(click, 2, 8)).toBe(false);                    // nothing else was running: it is the test or the app
  expect(busyStepTimeout('AssertionError: the wall is 3 m\n  code: "ERR_ASSERTION"', 20, 8)).toBe(false);
  expect(busyStepTimeout(click + '\nAssertionError [ERR_ASSERTION]: later', 20, 8)).toBe(false);
  expect(busyStepTimeout('it said: Timeout 8000ms exceeded', 20, 8)).toBe(false);   // not an error of that kind
  expect(busyStepTimeout('', 20, 8)).toBe(false);
});
