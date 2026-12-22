// Run with bun test/browser/task-priority.ts.
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTask, getTask } from '../../src/tasks/store.ts';
import { chromium, serveEditor } from './guard.ts';

const dir = mkdtempSync(join(tmpdir(), 'task-priority-'));
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]), 0, true, dir);
const existing = await createTask(dir, { title: 'Existing task', labels: ['bug', 'p1'], body: 'Existing details' });
const unprioritized = await createTask(dir, { title: 'Unprioritized task' });
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(error => { server.stop(true); rmSync(dir, { recursive: true, force: true }); throw error; });
try {
  for (const width of [1280, 375]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${server.url}?example=workshop&view=plan`);
    await page.locator('#tasks-button').click();
    const rows = page.locator('.task-row');
    const existingRow = rows.filter({ hasText: existing.title });
    assert.match(await rows.first().innerText(), /Existing task[\s\S]*P1/);
    await existingRow.click();
    assert.equal(await page.inputValue('#task-detail-priority'), 'P1');
    await page.getByRole('button', { name: '← List' }).click();

    const title = `New task at ${width}px`;
    await page.fill('#task-title', title);
    await page.selectOption('#task-priority', 'P0');
    await page.reload();
    assert.equal(await page.inputValue('#task-priority'), 'P0');
    await page.uncheck('#task-shot');
    await page.getByRole('button', { name: 'Add task' }).click();
    const row = rows.filter({ hasText: title });
    await row.waitFor();
    assert.match(await rows.first().innerText(), /New task.*\nP0/);
    assert.equal(await page.inputValue('#task-priority'), '');
    await row.click();
    const id = Number((await page.locator('.task-detail h3').innerText()).match(/^#(\d+)/)![1]);
    assert.deepEqual(getTask(dir, id).labels, ['p0']);
    await page.selectOption('#task-detail-priority', 'P2');
    await page.getByText('priority: P2', { exact: true }).waitFor();
    assert.deepEqual(getTask(dir, id).labels, ['p2']);
    await page.selectOption('#task-detail-priority', '');
    await page.getByText('priority: (none)', { exact: true }).waitFor();
    assert.deepEqual(getTask(dir, id).labels, []);
    await page.getByRole('button', { name: '← List' }).click();
    await existingRow.waitFor();
    assert.match(await rows.first().innerText(), /Existing task[\s\S]*P1/);
    assert.doesNotMatch(await rows.filter({ hasText: unprioritized.title }).innerText(), /P[0-3]/);

    await existingRow.click();
    await page.selectOption('#task-detail-priority', 'P3');
    await page.getByText('priority: P3', { exact: true }).waitFor();
    const updated = getTask(dir, existing.id);
    assert.deepEqual(updated.labels, ['bug', 'p3']);
    assert.equal(updated.body, 'Existing details');
    assert.equal(updated.status, 'open');
    await page.selectOption('#task-detail-priority', 'P1');
    await page.getByText('priority: P1', { exact: true }).last().waitFor();
    await context.close();
  }
  console.log('Task priority passed at 1280px and 375px');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}
