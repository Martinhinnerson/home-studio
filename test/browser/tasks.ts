// Browser check of the task drawer: bun test/browser/tasks.ts (installed Chrome or CHROME_PATH).
// Adds a task with a screenshot and context, checks the files and that the PNG is not blank, changes the status.
import { strict as assert } from 'node:assert';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from './guard.ts';
import { serveEditor } from './guard.ts';

const tasks = join(mkdtempSync(join(tmpdir(), 'tasks-browser-')), 'tasks');
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]), 0, true, tasks);
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  for (const view of ['floor', 'plan']) {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${server.url}?example=workshop&view=${view}`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.click('#tasks-button');
    await page.waitForSelector('#tasks-drawer:not(.hidden)');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'task-title');
    // what is on the screen is shown in words before it is sent, without the house's name (#873)
    const shown = await page.locator('#task-screen-text').innerText();
    assert.match(shown, /Open tab: House/);
    assert.match(shown, /Window 1280 × 800, language en/);
    assert(!shown.includes(await page.evaluate(() => (window as any).studio.ed.raw.house)), 'no house name');
    await page.fill('#task-title', `Wall drag snaps wrong (${view})`);
    await page.fill('#task-body', 'Dragging the south wall jumps 5 cm.');
    await page.click('#tasks-drawer .chip:text("bug")');
    await page.click('[data-kind="rect"]');
    const box = (await page.locator('.task-marks').boundingBox())!;
    const x = box.x + box.width*.45, y = box.y + box.height*.55;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x+55,y+45,{steps:5});
    await page.mouse.up();
    await page.waitForSelector('.task-marks polygon', { timeout: 5000 });
    // a reload in the middle of writing (the dev server reloads on source changes) keeps the draft
    await page.reload();
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.waitForSelector('#tasks-drawer:not(.hidden)');
    assert.equal(await page.inputValue('#task-title'), `Wall drag snaps wrong (${view})`);
    assert.equal(await page.inputValue('#task-body'), 'Dragging the south wall jumps 5 cm.');
    assert.equal(await page.getAttribute('#tasks-drawer .chip:text("bug")', 'aria-pressed'), 'true');
    await page.waitForSelector('.task-marks polygon');
    assert.equal(await page.isChecked('#task-shot'), true);
    assert.equal(await page.isChecked('#task-ctx'), true);
    await page.focus('#task-title');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#tasks-drawer .task-row');
    const n = view === 'floor' ? 1 : 2;
    const md = readdirSync(tasks).filter(f => f.endsWith('.md'));
    assert.equal(md.length, n);
    const file = readFileSync(join(tasks, md.at(-1)!), 'utf8');
    assert.match(file, /labels:\n\s+- bug/);
    assert.match(file, new RegExp(`view: ${view}`));
    assert.match(file, /house: workshop/);
    assert.match(file, /On the screen:/);
    assert.match(file, /screenshot: files\/\d-1\.png/);
    const png = join(tasks, 'files', `${n}-1.png`);
    assert(existsSync(png), 'screenshot written');
    // Not blank: the stored PNG must hold many distinct colours.
    const colours = await page.evaluate(async (id) => {
      const bmp = await createImageBitmap(await (await fetch(`/api/tasks/files/${id}-1.png`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, seen = new Set<number>();
      for (let i = 0; i < d.length; i += 4 * 7) seen.add((d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3);
      return { w: bmp.width, h: bmp.height, colours: seen.size };
    }, n);
    console.log(view, 'PNG', colours, png);
    assert(colours.w > 300 && colours.colours > 8, 'screenshot is blank');
    if (process.env.KEEP_PNG) copyFileSync(png, join(process.env.KEEP_PNG, `task-${view}.png`));
    // Open the task, change its status, add a note.
    assert(existsSync(join(tasks,'files',n+'-sketch.json')));
    await page.click('#tasks-drawer .task-close');
    assert.equal(await page.locator('.task-marks button, .task-marks polygon').count(), 0);
    await page.reload();
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    assert.equal(await page.locator('.task-marks button, .task-marks polygon').count(), 0);
    await page.click('#tasks-button');
    await page.click('.task-marks button:enabled');
    await page.waitForSelector('#tasks-drawer .task-detail:not(.hidden)');
    await page.selectOption('.task-detail select', 'done');
    await page.waitForFunction((id) => document.querySelector('.task-detail h3')?.textContent?.startsWith('#' + id) && document.body.textContent?.includes('status: done'), n);
    // Labels of an existing task can be changed from the detail view.
    await page.click('.task-detail .task-labels .chip:text("idea")');
    await page.waitForFunction(() => document.querySelector('.task-detail .task-labels .chip.on:not(:empty)')?.textContent !== undefined && [...document.querySelectorAll('.task-detail .task-labels .chip.on')].some(c => c.textContent === 'idea'));
    assert.match(readFileSync(join(tasks, md.at(-1)!), 'utf8'), /labels:\n\s+- bug\n\s+- idea/);
    await page.click('.task-detail .task-labels .chip:text("bug")');
    await page.waitForFunction(() => ![...document.querySelectorAll('.task-detail .task-labels .chip.on')].some(c => c.textContent === 'bug'));
    assert.doesNotMatch(readFileSync(join(tasks, md.at(-1)!), 'utf8'), /- bug/);
    await page.fill('.task-detail input[type=text]', 'checked in browser');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.task-detail')?.textContent?.includes('checked in browser'));
    assert.match(readFileSync(join(tasks, md.at(-1)!), 'utf8'), /status: done/);
    await page.keyboard.press('Escape');
    assert(await page.locator('#tasks-drawer').evaluate(e => e.classList.contains('hidden')));
    await page.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('Task drawer passed');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(join(tasks, '..'), { recursive: true, force: true });
}
