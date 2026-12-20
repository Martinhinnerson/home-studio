import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTask } from '../src/cli/task.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tasks-cli-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await runTask(argv, dir, (s) => out.push(s), (s) => err.push(s));
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('add, list, show, note, done', async () => {
  expect((await run('add', 'Fix the roof', '-l', 'bug', '-l', 'agent-ready', '-d', 'details here')).out).toBe('added #1 [open] Fix the roof  (bug, agent-ready)');
  expect((await run('list')).out).toBe('#1 [open] Fix the roof  (bug, agent-ready)');
  expect((await run('list', '--status', 'done')).out).toBe('(no tasks)');
  const show = await run('show', '1');
  expect(show.out).toContain('details here');
  expect(JSON.parse((await run('show', '1', '--json')).out).id).toBe(1);
  expect((await run('note', '1', 'looking', '--by', 'claude')).code).toBe(0);
  const done = await run('done', '1', '--by', 'claude', '--note', 'fixed', '--commit', 'abc1234');
  expect(done.code).toBe(0);
  expect(done.out).toContain('status: done (commit abc1234)');
  expect(JSON.parse((await run('list', '--json')).out)[0].status).toBe('done');
});

test('take, exit codes, next', async () => {
  await run('add', 'one', '-l', 'agent-ready');
  await run('add', 'two', '-l', 'agent-ready', '-l', 'needs-owner');
  expect((await run('take', '1', '--by', 'claude')).code).toBe(0);
  const again = await run('take', '1', '--by', 'codex');
  expect(again.code).toBe(3);
  expect(again.err).toContain('already taken by claude');
  expect((await run('take', '1', '--by', 'codex', '--force')).code).toBe(0);
  expect((await run('take', '2', '--by', 'codex')).code).toBe(5);
  expect((await run('take', '9', '--by', 'codex')).code).toBe(2);
  expect((await run('next', '--by', 'codex')).code).toBe(4);       // 1 taken, 2 needs-owner
  await run('add', 'three', '-l', 'agent-ready');
  const next = await run('next', '--by', 'codex');
  expect(next.code).toBe(0);
  expect(next.out).toContain('#3 [taken codex] three');
});

test('usage errors', async () => {
  expect((await run('take', '1')).code).toBe(1);
  expect((await run('drop', '1', '--by', 'x')).code).toBe(1);
  expect((await run('add')).code).toBe(1);
  expect((await run('bogus')).code).toBe(1);
  expect((await run('list', '--wat')).code).toBe(1);
  expect((await run('--help')).out).toContain('usage:');
});
