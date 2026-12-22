// #129: the House tab's "House & site" group: house name, language (with the id-rename warning), defaults and site
// scalars, through house.set and site.set; each edit is one undo step.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  const dialogs: string[] = [];
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const settle = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.click('#panel-tabs [data-tab=house]');
  const sec = page.locator('[data-house-site]');
  await sec.waitFor();

  await sec.getByLabel('Name', { exact: true }).fill('Barn');
  await sec.getByLabel('Name', { exact: true }).blur();
  await settle();
  assert.equal((await raw()).house, 'Barn');
  await sec.getByLabel('Grade', { exact: true }).fill('-0.8');
  await sec.getByLabel('Grade', { exact: true }).blur();
  await settle();
  assert.equal((await raw()).site.grade, -0.8);
  assert.equal((await raw()).site.ground, false, 'other site settings are kept');
  if (shots) await page.screenshot({ path: join(shots, 'house-1280.png') });

  await page.evaluate(() => (window as any).studio.ed.undo()); await settle();
  assert.equal((await raw()).site.grade, undefined, 'one undo removes the grade');
  assert.equal((await raw()).house, 'Barn');
  await page.evaluate(() => (window as any).studio.ed.undo()); await settle();
  assert.equal((await raw()).house, 'Workshop', 'one undo restores the name');

  // the language asks first, with the warning
  await page.selectOption('[name=house-language]', 'sv');
  await settle();
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0], /renamed/);
  assert.equal((await raw()).language, 'sv');
  await page.evaluate(() => (window as any).studio.ed.undo()); await settle();
  assert.equal((await raw()).language, undefined);

  await page.setViewportSize({ width: 375, height: 800 });
  if (shots) await page.screenshot({ path: join(shots, 'house-375.png') });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.stop(true);
}
