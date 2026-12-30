// The unit tests of a landing run in parts (tools/unit-parts.ts): every test file is in exactly one part, whatever is known of their times.
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { failedFiles, unitFiles, unitParts } from '../tools/unit-parts.ts';

test('every file is in exactly one part; the long ones are spread, and nothing known means parts by count', () => {
  const files = Array.from({ length: 50 }, (_, i) => `test/f${String(i).padStart(2, '0')}.test.ts`);
  const secs = (f: string) => (f.endsWith('f00.test.ts') ? 500 : f.endsWith('f01.test.ts') ? 200 : f.endsWith('f02.test.ts') ? undefined : 10);
  const parts = unitParts(files, secs);
  expect(parts.flat().sort()).toEqual(files);
  expect(parts.length).toBe(5);                                        // 1182 s at about 240 s a part
  expect(parts.find((p) => p.includes(files[0]!))).toEqual([files[0]!]);         // the long one alone
  for (const p of parts) expect(p).toEqual([...p].sort());
  expect(unitParts(files, secs, { max: 2 }).length).toBe(2);
  expect(unitParts(files).map((p) => p.length)).toEqual([50]);         // 2 s each: one part
  expect(unitParts(files, () => 100, { max: 8 }).map((p) => p.length).sort()).toEqual([6, 6, 6, 6, 6, 6, 7, 7]);
  expect(unitParts(['a', 'b'], () => 1000)).toEqual([['a'], ['b']]);   // never more parts than files
  expect(unitParts([])).toEqual([]);
});

test("the files are found by bun's own name patterns, not inside node_modules", () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-parts-'));
  try {
    const put = (f: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), ''); };
    for (const f of ['test/a.test.ts', 'test/deep/b.spec.tsx', 'src/c_test.js', 'test/helper.ts', 'test/browser/editor.ts', 'test/a.test.ts.txt', 'node_modules/x/y.test.ts', 'elsewhere/node_modules/z.test.ts', 'other/m.test.ts']) put(f);
    symlinkSync(join(dir, 'other'), join(dir, 'linked'));
    expect(unitFiles(dir)).toEqual(['other/m.test.ts', 'src/c_test.js', 'test/a.test.ts', 'test/deep/b.spec.tsx']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("this repository's unit tests are all found, so none is left out of a landing", () => {
  const root = join(import.meta.dir, '..'), here = readdirSync(import.meta.dir).filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`);
  const found = new Set(unitFiles(root));
  expect(here.filter((f) => !found.has(f))).toEqual([]);
  expect(here.length).toBeGreaterThan(500);
});

test('the files that failed are read from the report; a report that names none gives none', () => {
  const xml = `<testsuites name="bun test" tests="3" failures="2">
  <testsuite name="test/a.test.ts" file="test/a.test.ts" tests="1" failures="0"><testcase name="a" file="test/a.test.ts" /></testsuite>
  <testsuite name="test/b.test.ts" file="test/b.test.ts" tests="2" failures="1">
    <testsuite name="group" file="test/b.test.ts" tests="1" failures="1"><testcase name="b" file="test/b.test.ts"><failure type="AssertionError" /></testcase></testsuite>
  </testsuite>
  <testsuite name="test/c.test.ts" file="test/c.test.ts" tests="1" failures="1" />
</testsuites>`;
  expect(failedFiles(xml)).toEqual(['test/b.test.ts', 'test/c.test.ts']);
  expect(failedFiles('')).toEqual([]);
  expect(failedFiles('<testsuites failures="1"></testsuites>')).toEqual([]);
});
