import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { select, SUITES } from '../tools/browser-suites.ts';
import { loadSuiteTable, suitesFor } from '../tools/suite-table.ts';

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

test('registering a suite runs that suite and the affected ones; a real dependency change runs every suite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-suites-'));
  const row = (name: string, secs: number) => ({ name, script: name, secs, paths: [`src/${name}.ts`] });
  const table = (...rows: object[]) => `export const SUITES = ${JSON.stringify(rows)};\n`;
  const pkg = (scripts: object, dependencies: object) => JSON.stringify({ name: 'x', scripts, dependencies });
  const T = 'tools/browser-suites.ts', P = 'package.json';
  try {
    mkdirSync(join(dir, 'tools'), { recursive: true });
    const suites = [row('a', 1), row('b', 1), row('c', 1), row('new', 1)];
    writeFileSync(join(dir, T), table(...suites));
    writeFileSync(join(dir, P), pkg({ 'test:new': 'n' }, { three: '1' }));
    const all = suites.map((s) => s.name);
    const t = { suites, skipped: [], select: (changed: string[], every: boolean) => (every || changed.includes(T) || changed.includes(P) ? suites : suites.filter((s) => changed.includes(s.paths[0]!))) };
    const pick = async (changed: string[], before?: Record<string, string>, every = false) => (await suitesFor(t, dir, changed, every, before && ((p) => before[p] ?? null))).map((s) => s.name);
    const old = { [T]: table(row('a', 1), row('b', 9), row('c', 1)), [P]: pkg({}, { three: '1' }) };
    expect(await pick([T, P, 'src/a.ts'], old)).toEqual(['a', 'b', 'new']);           // b's row changed
    expect(await pick([T, P], { ...old, [P]: pkg({}, { three: '2' }) })).toEqual(all);  // a dependency
    expect(await pick([T, P])).toEqual(all);                                            // nothing to compare with
    expect(await pick([T], { [T]: 'not a table (' })).toEqual(all);
    expect(await pick([T], {})).toEqual(all);                                           // the file is new
    expect(await pick([P], { [P]: pkg({ 'test:new': 'n' }, { three: '1' }) })).toEqual(all);  // "as if it had changed"
    expect(await pick([P, 'src/c.ts'], old, true)).toEqual(all);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('what every browser test shares still selects every suite', () => {
  for (const p of ['test/browser/guard.ts', 'test/browser/build.ts', 'bun.lock', 'tsconfig.json', 'package.json', 'src/core/document.ts', 'src/core/document-entries.ts']) expect(select([p], false)).toHaveLength(SUITES.length);
});
