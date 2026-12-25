import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { indexKey, openPasses, stagedFiles } from '../tools/passes.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hs-passes-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const a = { name: 'browser a', cmd: ['bun', 'a.ts'] }, b = { name: 'browser b', cmd: ['bun', 'b.ts'] };

test('a pass counts for the same files, command and settings only, and for a day', () => {
  let t = 1e12;
  const open = (files: string | null, job: { name: string; cmd: string[]; env?: Record<string, string> } = a, env: Record<string, string> = {}) => openPasses(files, [job, b], { dir, env, now: () => t });
  expect(open('one').has(a.name)).toBe(false);
  open('one').add(a.name);
  expect(open('one').has(a.name)).toBe(true);
  expect(open('one', a, { HS_APP_DIR: '/tmp/x', EDITOR: 'vi' }).has(a.name)).toBe(true);      // does not matter to a suite
  expect(open('one').has(b.name)).toBe(false);
  expect(open('two').has(a.name)).toBe(false);
  expect(open(null).has(a.name)).toBe(false);
  expect(open('one', { ...a, cmd: ['bun', 'other.ts'] }).has(a.name)).toBe(false);
  expect(open('one', { ...a, env: { VIEWER_REPS: '20' } }).has(a.name)).toBe(false);
  expect(open('one', a, { VIEWER_QUALITY: 'high' }).has(a.name)).toBe(false);
  expect(open('one', a, { CHECKPOINT_FRESH: '1' }).has(a.name)).toBe(false);
  expect(open('one').has('unit tests')).toBe(false);                                          // not one of the jobs given
  open('one').add('unit tests');
  expect(open('one').has('unit tests')).toBe(false);
  t += 25 * 3600_000;
  expect(open('one').has(a.name)).toBe(false);
});

test('a store that cannot be opened remembers nothing and stops nothing', () => {
  writeFileSync(join(dir, 'file'), '');
  const p = openPasses('one', [a], { dir: join(dir, 'file/sub'), env: {} });
  p.add(a.name);
  expect(p.has(a.name)).toBe(false);
});

test('the key follows what is staged, not the notes or unstaged edits', () => {
  const git = (...x: string[]) => { const r = spawnSync('git', x, { cwd: dir, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
  const put = (f: string, s: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); };
  expect(indexKey(dir)).toBeNull();
  git('init', '-q');
  put('src/x.ts', '1'); put('docs/handoffs/1.md', '1'); git('add', '-A');
  const first = indexKey(dir);
  expect(first).toMatch(/^[0-9a-f]{64}$/);
  put('src/x.ts', '2');
  expect(indexKey(dir)).toBe(first);
  put('docs/handoffs/1.md', '2'); git('add', 'docs');
  expect(indexKey(dir)).toBe(first);
  git('add', 'src');
  const second = indexKey(dir);
  expect(second).not.toBe(first);
  put('src/y.ts', ''); git('add', 'src');
  expect(indexKey(dir)).not.toBe(second);
});

test("a suite's key leaves out other tests' own files, unless a browser test names them", () => {
  const git = (...x: string[]) => { const r = spawnSync('git', x, { cwd: dir, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
  const put = (f: string, s: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); git('add', '-A'); };
  git('init', '-q');
  put('src/x.ts', '1'); put('test/u.test.ts', '1'); put('test/browser/guard.ts', '1'); put('test/browser/b.ts', "import './guard.ts';");
  put('test/browser/a.ts', "import { x } from './guard.ts';"); put('test/browser/help.ts', '1'); put('test/browser/c.ts', "import './help';"); put('test/fixtures/h.yaml', '1');
  const key = () => stagedFiles(dir)!.suite('test/browser/a.ts', dir);
  let was = key();
  const same = (f: string, s: string) => { put(f, s); expect(key()).toBe(was); };
  const other = (f: string, s: string) => { put(f, s); expect(key()).not.toBe(was); was = key(); };
  same('test/browser/b.ts', "import './guard.ts'; // more");
  same('test/u.test.ts', '2');
  other('test/browser/a.ts', "import { x } from './guard.ts'; // more");
  other('test/browser/guard.ts', '2');
  other('test/browser/help.ts', '2');
  other('test/fixtures/h.yaml', '2');
  other('src/x.ts', '2');
});
