// bun run tag (#1032): a tag only when every check passed on one fixed commit, named in order, with the landings since the
// tag before as its notes, never pushed; on a failure no tag, and the landing that brought it. On a made-up repository.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CheckReport } from '../tools/check-tree.ts';
import { land, LandError } from '../tools/land.ts';
import { firstBad, nextName, tag, TagError, tagNotes, type TagCheck } from '../tools/tag.ts';

let dir: string, repo: string, remote: string;
const git = (cwd: string, ...x: string[]) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...x], { cwd, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
const landing = (file: string, text: string, message: string) => { writeFileSync(join(repo, file), text); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', message); return git(repo, 'rev-parse', 'HEAD'); };
const pass: CheckReport = { ok: true, failed: [], unsteady: [], ran: 3, remembered: 2, notRun: 0 };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hs-tag-test-')); repo = join(dir, 'repo'); remote = join(dir, 'remote.git');
  git(dir, 'init', '-q', '--bare', remote); git(dir, 'init', '-q', '-b', 'main', 'repo'); git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'config', 'user.name', 't'); git(repo, 'config', 'user.email', 't@example.com');      // the tag command and land make their own commits; GitHub's computer has no name of its own
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'made-up', version: '0.1.0' }));
  landing('a.txt', '1', 'The first thing');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const run = async (o: Partial<Parameters<typeof tag>[0]> & { check: TagCheck }) => { const said: string[] = []; try { return { ...(await tag({ root: repo, log: (s) => said.push(s), ...o })), said: said.join('\n'), code: 0 }; } catch (e) { if (!(e instanceof TagError)) throw e; return { name: '', sha: '', tagged: false, said: said.join('\n') + '\n' + e.message, code: e.code }; } };

test('names go by rounds: the next minor, or a patch on top; other tags are not counted', () => {
  expect(nextName([])).toBe('v0.2.0');
  expect(nextName([], false, '1.4.2')).toBe('v1.5.0');
  expect(nextName(['v0.2.0'])).toBe('v0.3.0');
  expect(nextName(['v0.2.0', 'v0.10.0', 'v0.9.3', 'viewer-1.20.0', 'v2', 'nightly'])).toBe('v0.11.0');
  expect(nextName(['v0.2.0', 'v0.2.1'], true)).toBe('v0.2.2');
  expect(nextName(['v0.2.3'])).toBe('v0.3.0');
  expect(nextName([], true)).toBe('v0.1.1');
});

test('all checks pass: an annotated tag on that commit, local only, with the landings since the tag before', async () => {
  const seen: string[] = [];
  const first = await run({ check: async (tree) => { seen.push(readFileSync(join(tree, 'a.txt'), 'utf8')); landing('a.txt', 'moved', 'A landing while the tag is checked'); return pass; } });
  expect(first.code).toBe(0);
  expect(first.name).toBe('v0.2.0');
  expect(seen).toEqual(['1']);                                         // the commit main was at when it started
  expect(git(repo, 'rev-list', '-n', '1', 'v0.2.0')).toBe(first.sha);
  expect(git(repo, 'rev-parse', 'main')).not.toBe(first.sha);          // main went on meanwhile
  expect(git(repo, 'cat-file', '-t', 'v0.2.0')).toBe('tag');           // annotated
  expect(git(repo, 'tag', '-l', '--format=%(contents)', 'v0.2.0')).toContain('The first thing');
  expect(git(remote, 'tag')).toBe('');                                 // nothing was pushed
  expect(git(repo, 'worktree', 'list').split('\n').length).toBe(1);    // its worktree is gone
  landing('b.txt', '1', 'Windows that open (#7)');
  const second = await run({ check: async () => ({ ...pass, unsteady: ['browser show (failed first)'] }) });
  expect(second.name).toBe('v0.3.0');
  const notes = git(repo, 'tag', '-l', '--format=%(contents)', 'v0.3.0');
  expect(notes).toContain('2 landings since v0.2.0');
  expect(notes.indexOf('Windows that open (#7)')).toBeLessThan(notes.indexOf('A landing while the tag is checked'));   // newest first
  expect(notes).not.toContain('The first thing');
  expect(notes).toContain('5 checks passed');
  expect(notes).toContain('browser show (failed first)');
  expect(second.said).toContain('browser show (failed first)');
  // the same commit is not tagged twice; a fix gets a patch name; a name can be given
  expect((await run({ check: async () => pass })).code).toBe(3);
  landing('b.txt', '2', 'A fix');
  expect((await run({ check: async () => pass, patch: true })).name).toBe('v0.3.1');
  landing('b.txt', '3', 'More');
  expect((await run({ check: async () => pass, name: 'v0.3.1' })).code).toBe(3);
  expect((await run({ check: async () => pass, name: 'next' })).code).toBe(2);
  expect((await run({ check: async () => pass, dry: true })).tagged).toBe(false);
  expect(git(repo, 'tag')).toBe('v0.2.0\nv0.3.0\nv0.3.1');
  expect(git(remote, 'tag')).toBe('');
});

test('a failure before any tag: the search goes back to the first commit of all, and says that it may be older', async () => {
  landing('b.txt', '1', 'Two');
  const r = await run({ check: async (_tree, only) => ({ ok: false, failed: ['unit test/x.test.ts'], unsteady: [], ran: 1, remembered: 0, notRun: 0 }) });
  expect(r.code).toBe(1);
  expect(git(repo, 'tag')).toBe('');
  expect(r.said).toContain('The first thing');
  expect(r.said).toContain('or it failed before the landings looked at');
});

test('a failed check: no tag, and the landing that brought it, by paths and by trying the check on landings in between', async () => {
  await run({ check: async () => pass });
  const shas = [landing('b.txt', '1', 'One'), landing('src.txt', 'fine', 'Two'), landing('src.txt', 'broken', 'Three: the fault'), landing('c.txt', '1', 'Four'), landing('d.txt', '1', 'Five')];
  const tried: string[] = [];
  const check: TagCheck = async (tree, only) => {
    const bad = existsSync(join(tree, 'src.txt')) && readFileSync(join(tree, 'src.txt'), 'utf8') === 'broken';
    if (only) tried.push(only.join('+'));
    return { ok: !bad, failed: bad ? ['browser show'] : [], unsteady: [], ran: 1, remembered: 0, notRun: 0 };
  };
  const r = await run({ check, covers: (c, files) => c === 'browser show' && files.includes('src.txt') });
  expect(r.code).toBe(1);
  expect(git(repo, 'tag')).toBe('v0.2.0');
  expect(r.said).toContain('1 check failed');
  expect(r.said).toContain('2 of the 5 landings changed files it covers');
  expect(r.said).toContain(`most likely brought by ${shas[2]!.slice(0, 7)}`);
  expect(r.said).toContain('Three: the fault');
  expect(tried.length).toBeGreaterThan(0);
  expect(tried.length).toBeLessThanOrEqual(3);                         // five landings: two or three tries
  expect(new Set(tried)).toEqual(new Set(['browser show']));           // only that check
  expect(git(repo, 'worktree', 'list').split('\n').length).toBe(1);
  // by paths only
  tried.length = 0;
  const plain = await run({ check, search: false, covers: (c, files) => files.includes('src.txt') });
  expect(plain.code).toBe(1);
  expect(tried).toEqual([]);
  expect(plain.said).not.toContain('most likely brought by');
  expect(plain.said).toContain('Three: the fault');
});

test('the time was up before all had run: no tag, and how to go on with the same commit', async () => {
  const r = await run({ check: async () => ({ ok: false, failed: [], unsteady: [], ran: 2, remembered: 0, notRun: 7 }), patch: true });
  expect(r.code).toBe(4);
  expect(r.said).toContain('7 checks not run');
  expect(r.said).toContain(`bun run tag --at ${git(repo, 'rev-parse', 'main').slice(0, 12)} --patch`);
  expect(git(repo, 'tag')).toBe('');
});

test('the search: the first landing that fails, in few tries; unknown ground is said', async () => {
  const from = (bad: number) => async (i: number) => i < bad;
  for (const n of [2, 5, 16, 40]) for (const bad of [0, 1, n >> 1, n - 1]) expect((await firstBad(n, from(bad), true))!.at).toBe(bad);
  expect((await firstBad(40, from(17), true))!.tries).toBeLessThanOrEqual(6);
  expect((await firstBad(1, from(0), true))).toEqual({ at: 0, orEarlier: false, tries: 0 });
  expect((await firstBad(8, from(0), false))!.orEarlier).toBe(true);   // no tag before: it may have failed all along
  expect((await firstBad(8, from(3), false))!.orEarlier).toBe(false);
  expect(await firstBad(200, from(77), true, 3)).toBeNull();
});

test('the notes say what landed and what was checked', () => {
  const n = tagNotes('v0.4.0', 'v0.3.0', [{ sha: 'a'.repeat(40), subject: 'Older', date: '2026-01-01' }, { sha: 'b'.repeat(40), subject: 'Newer', date: '2026-01-02' }], 'Checked on bbbbbbb: 9 checks passed.');
  expect(n.split('\n')[0]).toBe('Home Studio v0.4.0');
  expect(n).toContain('2 landings since v0.3.0:');
  expect(n.indexOf('Newer')).toBeLessThan(n.indexOf('Older'));
  expect(n).toContain('- Older (aaaaaaa, 2026-01-01)');
  expect(tagNotes('v0.2.0', null, [], 'x', [], 12)).toContain('… and 12 earlier commits.');
});

test('land --if-main: a branch checked on one main is not landed, or checked again unasked, on another', async () => {
  const was = git(repo, 'rev-parse', 'main');
  git(repo, 'branch', 'work'); git(repo, 'worktree', 'add', '-q', join(dir, 'work'), 'work');
  writeFileSync(join(dir, 'work', 'w.txt'), '1'); git(join(dir, 'work'), 'add', '-A'); git(join(dir, 'work'), 'commit', '-q', '-m', 'work');
  let checks = 0;
  const go = async (ifMain: string) => { try { await land({ root: repo, branches: ['work'], message: 'Work', ifMain, check: async () => { checks++; return true; }, log: () => {} }); return 0; } catch (e) { if (!(e instanceof LandError)) throw e; return e.code; } };
  landing('other.txt', '1', 'Main moves');
  expect(await go(was)).toBe(3);
  expect(checks).toBe(0);                                              // nothing was run
  expect(existsSync(join(repo, 'w.txt'))).toBe(false);
  expect(await go('no-such-commit')).toBe(2);
  expect(await go(git(repo, 'rev-parse', 'main'))).toBe(0);
  expect(checks).toBe(1);
  expect(existsSync(join(repo, 'w.txt'))).toBe(true);
});
