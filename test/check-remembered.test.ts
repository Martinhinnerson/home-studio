// A pass counts wherever it ran (#1032): `bun run check:land` in one worktree, then the same files on another branch in another
// folder run nothing again; a changed file runs it all. On a made-up repository with its own small checks.
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseCheck } from '../tools/check.ts';

test('check: flags and suite names', () => {
  expect(parseCheck([])).toEqual({ all: false, base: 'main', only: [] });
  expect(parseCheck(['--all', '--base', 'round'])).toEqual({ all: true, base: 'round', only: [] });
  expect(parseCheck(['show', 'around']).only).toEqual(['show', 'around']);
  expect(parseCheck(['--all', 'show']).bad).toBeTruthy();
  expect(parseCheck(['--fast']).bad).toContain('--fast');
  expect(parseCheck(['--base']).bad).toBeTruthy();
  expect(parseCheck(['--for', '240']).startFor).toBe(240);
  expect(parseCheck(['--for', 'long']).bad).toBeTruthy();
});

test('what passed in one worktree is not run again on the same files in another; a changed file runs it again; a run can be given a time', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'hs-check-')), repo = join(tmp, 'repo'), other = join(tmp, 'other');
  try {
    const git = (cwd: string, ...x: string[]) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...x], { cwd, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
    const put = (f: string, s: string) => { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), s); };
    put('package.json', JSON.stringify({ name: 'made-up', scripts: { typecheck: 'true' } }));
    put('tools/browser-suites.ts', "export const SUITES = [{ name: 'one', script: 'one', secs: 1, paths: ['src/**'] }];\nexport const select = (changed, all) => SUITES;\n");
    put('test/browser/one.ts', "console.log('suite one ran');\n");
    put('test/a.test.ts', "import { expect, test } from 'bun:test';\ntest('a', async () => { await Bun.sleep(600); expect(1).toBe(1); });\n");
    put('test/b.test.ts', "import { expect, test } from 'bun:test';\nimport { readFileSync } from 'node:fs';\ntest('b', () => expect(readFileSync('src/x.txt', 'utf8')).toContain('x'));\n");
    put('src/x.txt', 'x');
    git(tmp, 'init', '-q', '-b', 'main', 'repo'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'one');
    const env = { ...process.env, HOME_STUDIO_CONFIG: '', HOME_STUDIO_SLOTS_DIR: join(tmp, 'slots'), CHROME_PATH: join(tmp, 'no-chrome'), CHECKPOINT_FRESH: '', CHECKPOINT_JOBS: '1' };
    const check = (cwd: string, ...args: string[]) => { const r = spawnSync(process.execPath, [join(import.meta.dir, '../tools/check.ts'), ...args], { cwd, env, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
    // with a time to keep: the unit tests start first and take longer than it, so the two others are left for the next run
    const short = check(repo, '--for', '0.5');
    expect(short.out).toContain('unit tests: 2 of 2 files to run');
    expect(short.out).toContain('2 of 3 not run');
    expect(short.out).not.toContain('ok     browser one');
    expect(short.code).toBe(4);
    const first = check(repo);
    expect(first.out).toContain('unit tests: 0 of 2 files to run');
    expect(first.out).toContain('ok     browser one');
    expect(first.out).toContain('ok     typecheck');
    expect(first.code).toBe(0);
    // the same files on another branch, in another folder
    git(repo, 'worktree', 'add', '-q', '-b', 'side', other);
    const again = check(other);
    expect(again.out).toContain('unit tests: 0 of 2 files to run');
    expect(again.out).toContain('2 already passed on the same files');
    expect(again.out).toContain('2 of 2 other checks already passed on the same files');
    expect(again.out).not.toContain('ok     ');
    expect(again.code).toBe(0);
    // a file a test reads by path, known to no import: everything runs again, and the failure is not remembered as a pass
    writeFileSync(join(other, 'src/x.txt'), 'y'); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'two');
    const changed = check(other);
    expect(changed.out).toContain('unit tests: 2 of 2 files to run');
    expect(changed.out).toContain('FAILED  unit tests');
    expect(changed.code).toBe(1);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}, 120_000);
