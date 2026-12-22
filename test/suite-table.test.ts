import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSuiteTable } from '../tools/suite-table.ts';

test('the suite table comes from the given tree and skips rows without a test file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-suites-'));
  try {
    mkdirSync(join(dir, 'tools'), { recursive: true });
    mkdirSync(join(dir, 'test/browser'), { recursive: true });
    // the fake tree's own table (a copy of the real selector is not needed: it only has to export SUITES and select)
    writeFileSync(join(dir, 'tools/browser-suites.ts'), `
export const SUITES = [
  { name: 'real', script: 'real', secs: 1, paths: ['src/**'] },
  { name: 'unfinished', script: 'unfinished', secs: 1, paths: ['src/**'] },
];
export const select = (changed, all) => SUITES.filter((s) => all || changed.some((p) => p.startsWith('src/')));
`);
    writeFileSync(join(dir, 'test/browser/real.ts'), '');
    const notes: string[] = [];
    const t = await loadSuiteTable(dir, (s) => notes.push(s));
    expect(t.suites.map((s) => s.name)).toEqual(['real']);
    expect(t.select(['src/a.ts'], false).map((s) => s.name)).toEqual(['real']);
    expect(t.select([], true).map((s) => s.name)).toEqual(['real']);
    expect(t.skipped).toEqual(['unfinished']);
    expect(notes.join('\n')).toContain('unfinished');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
