import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { indexKey, openPasses, outside, stagedFiles, watchCopy } from '../tools/passes.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hs-passes-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const a = { name: 'browser a', cmd: ['bun', 'a.ts'] }, b = { name: 'browser b', cmd: ['bun', 'b.ts'] };

test('a pass counts for the same files, command and settings only, and for two weeks', () => {
  let t = 1e12;
  const open = (files: string | null, job: { name: string; cmd: string[]; env?: Record<string, string> } = a, env: Record<string, string> = {}) => openPasses(files, [job, b], { dir, env, now: () => t, outside: 'o' });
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
  t += 13 * 24 * 3600_000;
  expect(open('one').has(a.name)).toBe(true);
  t += 2 * 24 * 3600_000;
  expect(open('one').has(a.name)).toBe(false);
});

test('a store that cannot be opened remembers nothing and stops nothing', () => {
  writeFileSync(join(dir, 'file'), '');
  const p = openPasses('one', [a], { dir: join(dir, 'file/sub'), env: {}, outside: 'o' });
  p.add(a.name); p.fail(a.name);
  expect(p.has(a.name)).toBe(false);
  expect(p.unsteady()).toEqual([]);
});

test('a broken store means run it: a pass is never read out of a damaged file', () => {
  const open = () => openPasses('one', [a], { dir, env: {}, outside: 'o' });
  open().add(a.name);
  expect(open().has(a.name)).toBe(true);
  writeFileSync(join(dir, 'slots-v1.sqlite'), 'not a database, '.repeat(400));
  expect(open().has(a.name)).toBe(false);
  open().add(a.name);                                                  // cannot be written either, and nothing throws
  expect(open().has(a.name)).toBe(false);
});

test('a pass counts in any folder, and not when Chrome or a checkout beside this one has changed', () => {
  const open = (o: string) => openPasses('one', [a], { dir, env: {}, outside: o });
  open('chrome 1').add(a.name);
  expect(open('chrome 1').has(a.name)).toBe(true);                     // nothing of the branch or the worktree is in the key
  expect(open('chrome 2').has(a.name)).toBe(false);
  // what is outside the tree: the Chrome that would start, and the checkouts beside this one
  const home = join(dir, 'home'), chrome = join(dir, 'Chrome.app/Contents/MacOS/chrome'), put = (f: string, s: string) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, s); };
  put(chrome, 'binary'); put(join(dir, 'Chrome.app/Contents/Info.plist'), 'version 1'); utimesSync(chrome, 1000, 1000);
  const env = { CHROME_PATH: chrome }, first = outside(env, home);
  expect(outside(env, home)).toBe(first);
  put(join(dir, 'Chrome.app/Contents/Info.plist'), 'version 2');
  const updated = outside(env, home);
  expect(updated).not.toBe(first);
  expect(outside({ CHROME_PATH: join(dir, 'other') }, home)).not.toBe(updated);
  const side = join(home, 'Projects/ha-home-studio'), git = (...x: string[]) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...x], { cwd: side, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
  put(join(side, 'examples/a/house.yaml'), '1');
  const plain = outside(env, home);                                    // a folder that is no checkout: by its own time only
  expect(plain).not.toBe(updated);
  git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'one');
  const committed = outside(env, home);
  expect(committed).not.toBe(plain);
  expect(outside(env, home)).toBe(committed);
  put(join(side, 'examples/a/house.yaml'), '22');                      // an edit that is not committed
  const edited = outside(env, home);
  expect(edited).not.toBe(committed);
  put(join(side, 'examples/b/house.yaml'), '1');                       // a new file
  const added = outside(env, home);
  expect(added).not.toBe(edited);
  git('add', '-A'); git('commit', '-q', '-m', 'two');
  expect(outside(env, home)).not.toBe(added);
});

test('settings the tests never see are not in the key; a config folder of the caller remembers nothing', () => {
  const open = (env: Record<string, string>) => openPasses('one', [a], { dir, env, outside: 'o' });
  open({}).add(a.name);
  expect(open({ HOME_STUDIO_CONFIG: '/somewhere/not/temporary', HA_URL: 'http://homeassistant.example:8123', HA_TOKEN: 'x' }).has(a.name)).toBe(true);   // test/no-home.ts replaces and drops these
  expect(open({ HA_URL: 'http://localhost:8123' }).has(a.name)).toBe(false);          // a fake one on this computer is passed on
  expect(open({ HOME_STUDIO_EXAMPLES: '/other/examples' }).has(a.name)).toBe(false);
  const own = open({ HOME_STUDIO_CONFIG: join(dir, 'config') });                      // a temporary folder is passed on, whatever is in it
  own.add(a.name);
  expect(own.has(a.name)).toBe(false);
});

test('a pass after a failure on the same files counts for a landing, not for a tag, and is listed', () => {
  const jobs = [a, b, { name: 'browser c', cmd: ['bun', 'c.ts'] }], open = (files = 'one') => openPasses(files, jobs, { dir, env: {}, outside: 'o' });
  open().fail(a.name);
  expect(open().has(a.name)).toBe(false);                              // a failure is never a pass
  open().add(a.name);
  expect(open().has(a.name)).toBe(true);
  expect(open().has(a.name, true)).toBe(false);
  open().add(a.name);                                                  // passing once more does not make it steady
  expect(open().has(a.name, true)).toBe(false);
  open().add(b.name, 'ran out of time first');
  expect(open().has(b.name)).toBe(true);
  expect(open().has(b.name, true)).toBe(false);
  open().add('browser c');
  expect(open().has('browser c', true)).toBe(true);
  expect(open().unsteady()).toEqual(['browser a (failed first)', 'browser b (ran out of time first)']);
  open().fail('browser c');                                            // it passed, then failed on the same files
  expect(open().has('browser c', true)).toBe(false);
  expect(open().unsteady()).toContain('browser c (failed after it had passed)');
  expect(open('two').unsteady()).toEqual([]);                          // other files: a new start
  open('two').add(a.name);
  expect(open('two').has(a.name, true)).toBe(true);
});

test('a copy that a test wrote into, or that was edited, is seen: by content, not by time', () => {
  const git = (...x: string[]) => { const r = spawnSync('git', x, { cwd: dir, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout; };
  const put = (f: string, s: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); };
  git('init', '-q'); put('src/x.ts', 'one'); put('library/m.json', '{}'); put('docs/handoffs/n.md', 'note'); symlinkSync('x.ts', join(dir, 'src/link.ts')); git('add', '-A');
  const copy = join(dir, 'copy');
  git('checkout-index', '-a', `--prefix=${copy}/`);
  const moved = watchCopy(copy, stagedFiles(dir)!.lines);
  const apart = watchCopy(copy, stagedFiles(dir)!.lines, (p) => p.startsWith('library/'));
  expect(moved()).toEqual([]);
  writeFileSync(join(copy, 'library/m.json'), '{}');                   // built again, the same bytes
  utimesSync(join(copy, 'src/x.ts'), 5, 5);
  writeFileSync(join(copy, 'docs/handoffs/n.md'), 'other');            // a note is not part of the key
  writeFileSync(join(copy, 'out.txt'), 'new');
  expect(moved()).toEqual([]);
  writeFileSync(join(copy, 'library/m.json'), '{ }');
  expect(moved()).toEqual(['library/m.json']);
  rmSync(join(copy, 'src/link.ts')); writeFileSync(join(copy, 'src/link.ts'), 'one');
  expect(moved().sort()).toEqual(['library/m.json', 'src/link.ts']);
  expect(apart()).toEqual(['src/link.ts']);                            // files a test builds again in place can be left out
  writeFileSync(join(copy, 'library/m.json'), '{}');
  rmSync(join(copy, 'src/x.ts'));
  expect(moved().sort()).toEqual(['src/link.ts', 'src/x.ts']);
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
