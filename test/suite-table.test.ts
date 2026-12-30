import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROAD, choose, CORE, EVERYTHING, select, SUITES } from '../tools/browser-suites.ts';
import { chooseFor, loadSuiteTable, suitesFor, type Table } from '../tools/suite-table.ts';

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
    const sel = (changed: string[], every: boolean) => (every || changed.includes(T) || changed.includes(P) ? suites : suites.filter((s) => changed.includes(s.paths[0]!)));
    const t: Table = { suites, skipped: [], select: sel, choose: (c, e) => ({ run: sel(c, e), left: suites.filter((s) => !sel(c, e).includes(s)), why: '' }) };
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

test('a dependency change runs every suite; what any suite may depend on runs the broad core and leaves the rest for the tag', () => {
  const names = (xs: { name: string }[]) => xs.map((s) => s.name);
  for (const p of EVERYTHING) expect(select([p], false)).toHaveLength(SUITES.length);
  expect(EVERYTHING).toEqual(['package.json', 'bun.lock', 'tsconfig.json']);
  const smoke = names(SUITES.filter((s) => s.smoke));
  for (const p of [...BROAD, 'src/cli/main.ts', 'schema/house.schema.json', 'test/fixtures/made-up/house.yaml', 'tools/land.ts']) {
    const c = choose([p], false);
    for (const n of [...CORE, ...smoke]) expect(names(c.run)).toContain(n);
    expect(c.run.length).toBeLessThan(SUITES.length / 3);              // not every suite
    expect(c.run.length + c.left.length).toBe(SUITES.length);          // and every suite is either run or named as left
    expect(c.broad.length + c.unknown.length).toBe(1);
  }
  // the core is real suites, about 35 of them, of at most twenty minutes of work in all by the table
  expect(CORE.filter((n) => !SUITES.some((s) => s.name === n))).toEqual([]);
  expect(new Set(CORE).size).toBe(CORE.length);
  expect(CORE.length).toBeGreaterThanOrEqual(30); expect(CORE.length).toBeLessThanOrEqual(40);
  expect(SUITES.filter((s) => CORE.includes(s.name)).reduce((t, s) => t + s.secs, 0)).toBeLessThan(1200);
  // a broad path together with others: their rows as well
  const both = choose(['src/core/document.ts', 'src/viewer/core.ts'], false);
  for (const n of ['viewer', 'profiles', 'seasons', ...CORE]) expect(names(both.run)).toContain(n);
  // what no browser reads picks the smoke suites only; a path with rows picks those, without the core
  for (const p of ['docs/testing.md', 'README.md', 'test/passes.test.ts', 'tasks/0001-x.md', '.github/workflows/ci.yml']) expect(names(choose([p], false).run)).toEqual(smoke);
  const one = choose(['src/app/tool-dimension.ts'], false);
  expect(names(one.run)).toContain('dimension');
  expect(one.unknown).toEqual([]);
  expect(names(one.left)).toContain('viewer');
  expect(names(choose([], true).run)).toEqual(names(SUITES));
  expect(choose([], true).left).toEqual([]);
});

// From the landing logs of rounds 21 to 43 (#1032): each suite that failed at a landing for a real reason, and one of the paths
// of that landing (not the suite's own file) whose row picked it. A row that stops covering its path would let the like through.
test('the rows that caught the failures of past landings still pick those suites', () => {
  const caught: [string, string][] = [['underlay-map', 'src/app/underlay-map.ts'], ['auto-save', 'src/app/house-save-api.ts'], ['profiles', 'src/viewer/contract.ts'], ['align-map', 'src/app/main.ts'],
    ['house-search', 'src/app/find.css'], ['size-labels', 'src/app/editor.ts'], ['room-walls', 'src/app/tool-walls.ts'], ['save-home', 'src/app/editor.ts'], ['render', 'src/app/render-mode.ts'],
    ['measure-labels', 'src/app/main.ts'], ['drawing-feedback', 'src/app/style.css'], ['language-start', 'src/app/lang/sv.ts'], ['items', 'src/app/catalogue.ts'], ['garden-things', 'src/app/place.ts'],
    ['dark-canvas', 'src/app/plan-models.ts'], ['canvas-keys', 'src/app/selection-set.ts']];
  for (const [suite, path] of caught) expect([suite, select([path], false).some((s) => s.name === suite)]).toEqual([suite, true]);
});

test('a helper under test/ runs the suites that import it, through other helpers too; one that nothing imports is not known', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-suites-'));
  try {
    const put = (f: string, text: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); };
    put('tools/browser-suites.ts', `
export const SUITES = [{ name: 'a', script: 'a', secs: 1, paths: ['src/a.ts'] }, { name: 'b', script: 'b', secs: 1, paths: ['src/b.ts'] }, { name: 'c', script: 'c', secs: 1, paths: ['src/c.ts'] }, { name: 'wide', script: 'wide', secs: 1, paths: [] }];
const covered = (p) => SUITES.some((s) => s.paths.includes(p) || p === 'test/browser/' + s.script + '.ts');
export const select = (changed, all) => SUITES.filter((s) => all || changed.some((p) => s.paths.includes(p)));
export const choose = (changed, all, known = () => false) => { const unknown = changed.filter((p) => !known(p) && !covered(p)); const run = SUITES.filter((s) => all || (unknown.length && s.name === 'wide') || changed.some((p) => s.paths.includes(p))); return { run, left: SUITES.filter((s) => !run.includes(s)), broad: [], unknown, everything: [] }; };
`);
    put('test/browser/a.ts', "import { ask } from './ask.ts';\nimport '../shared/house';\n"); put('test/browser/b.ts', "import './ask.ts';\n"); put('test/browser/c.ts', "import './guard.ts';\n"); put('test/browser/wide.ts', '');
    put('test/browser/ask.ts', "import './deep.ts';\nimport { chromium } from 'playwright-core';\n"); put('test/browser/deep.ts', ''); put('test/browser/guard.ts', ''); put('test/shared/house.ts', ''); put('test/browser/unused.ts', '');
    const table = await loadSuiteTable(dir, () => {});
    const pick = async (...changed: string[]) => { const c = await chooseFor(table, dir, changed, false); return { run: c.run.map((s) => s.name), left: c.left.map((s) => s.name), why: c.why }; };
    expect((await pick('test/browser/ask.ts')).run).toEqual(['a', 'b']);
    expect((await pick('test/browser/deep.ts')).run).toEqual(['a', 'b']);                // through ask.ts
    expect((await pick('test/shared/house.ts')).run).toEqual(['a']);                     // no extension in the import
    expect((await pick('test/browser/guard.ts', 'src/b.ts')).run).toEqual(['b', 'c']);
    const none = await pick('test/browser/unused.ts');
    expect(none.run).toEqual(['wide']);                                                  // nothing imports it: it may be read some other way
    expect(none.left).toEqual(['a', 'b', 'c']);
    expect(none.why).toContain('test/browser/unused.ts');
    expect((await pick('src/a.ts')).why).toBe('');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
