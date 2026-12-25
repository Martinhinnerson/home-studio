// What a failed check prints: every failed test is named, also those above the last lines (#615).
import { expect, test } from 'bun:test';
import { failedAbove } from '../tools/run-checks.ts';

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
