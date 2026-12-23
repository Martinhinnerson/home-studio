// Browser check of the instructions for agents (#314): bun test/browser/annotations.ts (installed Chrome or CHROME_PATH).
// Draws a circle on the workshop's cabinet in the plan, checks the sidecar (text, camera, target, revision), moves
// away and shows it again (the cabinet is selected and framed), deletes the cabinet: Show reports it gone, selects
// nothing else and goes to the recorded camera.
import { strict as assert } from 'node:assert';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, serveEditor } from './guard.ts';

const dir = mkdtempSync(join(tmpdir(), 'annotations-browser-'));
cpSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), join(dir, 'house.yaml'));
const server = serveEditor(() => new Map([['workshop', dir]]), 0, true, join(dir, 'tasks'));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${server.url}?example=workshop&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.click('#tasks-button');
  await page.waitForSelector('#tasks-drawer:not(.hidden) .annotations');
  await page.fill('#annotation-text', 'Move the cabinet 30 cm east');
  await page.click('.annotations button:text("Circle")');
  const at = async (p: number[]) => {
    const box = (await page.locator('.annotation-marks').boundingBox())!;
    const [x, y] = await page.evaluate((q) => (window as any).studio.vp.toScreen(q), p);
    return [box.x + x, box.y + y];
  };
  const [x, y] = await at([3, 2, 0]);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 4 });
  await page.mouse.up();
  await page.waitForSelector('.annotation-row');
  await page.waitForSelector('.annotation-marks polyline');
  const saved = JSON.parse(readFileSync(join(dir, 'house.annotations.json'), 'utf8')).annotations[0];
  assert.equal(saved.id, 'a1');
  assert.equal(saved.kind, 'circle');
  assert.equal(saved.text, 'Move the cabinet 30 cm east');
  assert.deepEqual(saved.targets.map((t: any) => t.ref), ['cabinet']);
  assert.equal(saved.view, 'plan');
  assert(saved.camera.ortho > 0, 'plan camera kept');
  assert.equal(saved.revision.length, 43);
  assert(Math.abs(saved.points[0][0] - 3) < .2 && Math.abs(saved.points[0][1] - 2) < .2, 'centre on the cabinet');

  // move away, then Show: the cabinet is selected and framed
  await page.evaluate(() => { const s = (window as any).studio; s.ed.select(null); s.vp.panBy(20, 20); });
  await page.click('.annotation-row button:text("Show")');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'cabinet');
  const target = await page.evaluate(() => { const t = (window as any).studio.vp.controls.target; return [t.x, -t.z]; });
  assert(Math.hypot(target[0] - 3, target[1] - 2) < .5, `framed the cabinet, target ${target}`);
  assert.match(await page.textContent('.annotations .task-message') ?? '', /framed cabinet/);

  // delete the cabinet: Show reports it and selects nothing in its place
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => !(window as any).studio.ed.raw.floors[0].furniture?.length);
  await page.evaluate(() => { const s = (window as any).studio; s.ed.select(null); s.vp.panBy(20, 20); });
  await page.click('.annotation-row button:text("Show")');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection), null);
  assert.match(await page.textContent('.annotations .task-message') ?? '', /cabinet: missing .* Not retargeted/);
  assert.match(await page.textContent('.annotation-row') ?? '', /cabinet: missing/);
  const back = await page.evaluate(() => { const t = (window as any).studio.vp.controls.target; return [t.x, -t.z]; });
  assert(Math.hypot(back[0] - saved.camera.target[0], back[1] - saved.camera.target[1]) < .01, 'recorded camera shown');

  // Done hides it from the view and from the CLI's default list
  await page.click('.annotation-row button:text("Done")');
  await page.waitForSelector('.annotation-row.done');
  assert.equal(await page.locator('.annotation-marks polyline').count(), 0);
  assert.equal(JSON.parse(readFileSync(join(dir, 'house.annotations.json'), 'utf8')).annotations[0].status, 'done');
  assert.deepEqual(errors, []);
  console.log('Annotations passed');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}
