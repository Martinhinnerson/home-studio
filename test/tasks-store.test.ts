import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addNote, createTask, getTask, listTasks, nextTask, parseTask, saveAttachment, serialize, slugify, takeTask, TaskError, updateTask } from '../src/tasks/store.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tasks-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('concurrent creates get distinct ids and files', async () => {
  const made = await Promise.all(Array.from({ length: 25 }, (_, i) => createTask(dir, { title: `Task ${i}` })));
  expect(new Set(made.map((t) => t.id)).size).toBe(25);
  expect(listTasks(dir).map((t) => t.id)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  expect(readdirSync(dir).filter((n) => n.endsWith('.md')).length).toBe(25);
  expect(readdirSync(dir).some((n) => n.endsWith('.tmp'))).toBe(false);
});

test('concurrent creates from several processes get distinct ids', async () => {
  const script = `import { createTask } from ${JSON.stringify(join(import.meta.dir, '../src/tasks/store.ts'))};
    for (let i = 0; i < 8; i++) await createTask(${JSON.stringify(dir)}, { title: 'p' + process.pid + '-' + i });`;
  const procs = Array.from({ length: 4 }, () => Bun.spawn([process.execPath, '-e', script], { stdout: 'ignore', stderr: 'inherit' }));
  await Promise.all(procs.map((p) => p.exited));
  const ids = listTasks(dir).map((t) => t.id);
  expect(ids.length).toBe(32);
  expect(new Set(ids).size).toBe(32);
});

test('file names, front matter and round trip', async () => {
  const t = await createTask(dir, { title: 'Wall drag snaps wrong', body: 'Line one\n\n## Log\nsneaky', labels: ['Bug', 'bug', 'agent-ready'], by: 'owner',
    context: { house: 'small-villa', view: 'plan', camera: { position: [1, 2, 3.14159], target: [0, 0, 0] } } });
  expect(t.file).toBe('0001-wall-drag-snaps-wrong.md');
  expect(t.labels).toEqual(['bug', 'agent-ready']);
  const text = readFileSync(join(dir, t.file), 'utf8');
  expect(text).toMatch(/^---\nid: 1\ntitle: Wall drag snaps wrong\nstatus: open\n/);
  const back = parseTask(text, t.file);
  expect(back).toEqual(t);
  expect(back.body).toContain('### Log');
  expect(serialize(back)).toBe(text);
  expect(slugify('Ünï  cøde / ../x!')).toMatch(/^[a-z0-9-]+$/);
});

test('notes append with author and time, multi-line survives', async () => {
  const t = await createTask(dir, { title: 'A' });
  await addNote(dir, t.id, 'claude', 'first');
  const after = await addNote(dir, t.id, 'codex', 'second\nline');
  expect(after.log.map((e) => [e.author, e.text])).toEqual([['claude', 'first'], ['codex', 'second\nline']]);
  expect(after.log[0].time).toMatch(/^\d{4}-\d\d-\d\dT/);
  expect(getTask(dir, t.id).log).toEqual(after.log);
  expect(readFileSync(join(dir, t.file), 'utf8')).toContain('## Log');
});

test('take is compare-and-set', async () => {
  const t = await createTask(dir, { title: 'A' });
  const results = await Promise.allSettled(['a', 'b', 'c', 'd', 'e'].map((by) => takeTask(dir, t.id, by)));
  expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
  for (const r of results) if (r.status === 'rejected') expect((r.reason as TaskError).code).toBe('taken');
  const winner = getTask(dir, t.id).taken_by!;
  expect((await takeTask(dir, t.id, 'z', true)).taken_by).toBe('z');
  expect(winner).toMatch(/^[a-e]$/);
});

test('next takes the oldest agent-ready task and skips needs-owner', async () => {
  await createTask(dir, { title: 'plain' });
  await createTask(dir, { title: 'owner only', labels: ['agent-ready', 'needs-owner'] });
  const a = await createTask(dir, { title: 'ready 1', labels: ['agent-ready'] });
  const b = await createTask(dir, { title: 'ready 2', labels: ['agent-ready'] });
  const got = await Promise.all([nextTask(dir, 'x'), nextTask(dir, 'y'), nextTask(dir, 'z')]);
  expect(got.filter(Boolean).map((t) => t!.id).sort()).toEqual([a.id, b.id]);
  expect(got.filter((t) => !t).length).toBe(1);
  await expect(takeTask(dir, 2, 'x')).rejects.toMatchObject({ code: 'forbidden' });
});

test('status, labels, commit and validation', async () => {
  const t = await createTask(dir, { title: 'A' });
  await takeTask(dir, t.id, 'claude');
  const done = await updateTask(dir, t.id, { by: 'claude', status: 'done', commit: 'abc1234', note: 'fixed' });
  expect(done.status).toBe('done');
  expect(done.log.map((e) => e.text)).toEqual(['taken', 'status: done (commit abc1234)', 'fixed']);
  await expect(takeTask(dir, t.id, 'x')).rejects.toMatchObject({ code: 'conflict' });
  await expect(updateTask(dir, t.id, { status: 'bogus' })).rejects.toMatchObject({ code: 'invalid' });
  await expect(updateTask(dir, t.id, { labels: ['../x'] })).rejects.toMatchObject({ code: 'invalid' });
  await expect(createTask(dir, { title: '   ' })).rejects.toMatchObject({ code: 'invalid' });
  expect(() => getTask(dir, 99)).toThrow('no task 99');
  expect((await updateTask(dir, t.id, { by: 'owner', status: 'open' })).taken_by).toBeUndefined();
});

test('attachments must be PNGs and get numbered names', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 1]);
  expect(saveAttachment(dir, 3, png)).toBe('files/3-1.png');
  expect(saveAttachment(dir, 3, png)).toBe('files/3-2.png');
  expect(() => saveAttachment(dir, 3, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow('not a PNG');
});

test('priority replaces only priority labels and keeps the label limit', async () => {
  const t = await createTask(dir, { title: 'Priority task', labels: ['bug', 'p3', 'p2'], priority: 'P1' });
  expect(t.labels).toEqual(['bug', 'p1']);
  expect(listTasks(dir, { label: 'p1' }).map(task => task.id)).toEqual([t.id]);
  expect((await updateTask(dir, t.id, { priority: 'P1' })).log).toEqual([]);
  await expect(updateTask(dir, t.id, { priority: 'P4' })).rejects.toMatchObject({ code: 'invalid' });
  expect((await updateTask(dir, t.id, { priority: null })).labels).toEqual(['bug']);

  const labels = Array.from({ length: 20 }, (_, i) => `label-${i}`);
  const full = await createTask(dir, { title: 'Full task', labels });
  await expect(createTask(dir, { title: 'Over the limit', labels, priority: 'P0' })).rejects.toMatchObject({ code: 'invalid' });
  await expect(updateTask(dir, full.id, { priority: 'P0' })).rejects.toMatchObject({ code: 'invalid' });
  expect(getTask(dir, full.id).labels).toEqual(labels);
});
