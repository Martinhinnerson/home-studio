// A landing says which unit tests are slow and which became slow (#943).
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { noteTimes, readTimes, slower } from '../tools/test-times.ts';

const xml = (rows: [string, number][]) => `<testsuites><testsuite name="test/a.test.ts">${rows.map(([n, t]) => `<testcase name="${n}" classname="" time="${t}" file="test/a.test.ts" line="3" assertions="1" />`).join('\n')}</testsuite></testsuites>`;

test('the report is read slowest first, with names as written; skipped tests are left out', () => {
  expect(readTimes(xml([['quick', 0.1], ['a &lt; b &amp; &apos;c&apos;', 2]]) + '<testcase name="left out" classname="" time="9" file="test/a.test.ts"><skipped /></testcase>'))
    .toEqual([{ name: "a.test.ts > a < b & 'c'", secs: 2 }, { name: 'a.test.ts > quick', secs: 0.1 }]);
});

test('a test that became slow is told, a machine that is slower for all is not', () => {
  const rows = (k: number, odd = 1): [string, number][] => Array.from({ length: 30 }, (_, i) => [`t${i}`, 0.5 * k * (i === 7 ? odd : 1)]);
  const before = new Map(readTimes(xml(rows(1))).map((t) => [t.name, t.secs]));
  expect(slower(readTimes(xml(rows(5))), before)).toEqual([]);
  expect(slower(readTimes(xml(rows(5, 4))), before).map((t) => t.name)).toEqual(['a.test.ts > t7']);
  expect(slower(readTimes(xml([['new', 30]])), before)).toEqual([]);
});

test('the times are kept from one run to the next', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-test-times-'));
  try {
    expect(noteTimes(xml([['one', 0.5]]), dir)).toEqual(['the slowest unit tests: 0.5s a.test.ts > one']);
    expect(noteTimes(xml([['one', 4]]), dir)[2]).toBe('  0.5s -> 4.0s a.test.ts > one');
    expect(noteTimes(xml([['one', 4]]), dir)).toHaveLength(1);
    expect(noteTimes('', dir)).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
