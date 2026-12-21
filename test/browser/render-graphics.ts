import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.locator('#render-button').click();
  await page.waitForFunction(() => (window as any).studio.render.shown);
  const graphics = page.getByLabel('Graphics', { exact: true });
  const state = () => page.evaluate(() => {
    const { render, ed } = (window as any).studio;
    return {
      build: render.shown,
      mounts: render.mounts,
      text: ed.doc.toString(),
      floor: render.viewer.getCamera().floor,
      simulated: render.sim.settings,
    };
  });
  const before = await state();
  for (const [i, preset] of ['Low', 'Medium', 'High'].entries()) {
    await graphics.selectOption(preset);
    await page.waitForFunction(n => {
      const r = (window as any).studio.render;
      return r.mounts === n && document.querySelector<HTMLElement>('.render-msg')?.hidden;
    }, before.mounts + i + 1);
    assert.deepEqual(await state(), { ...before, mounts: before.mounts + i + 1 });
    const pipeline = await page.evaluate(() => {
      const core = (window as any).studio.render.viewer.core;
      return { low: core._low, ao: Boolean(core._ao) };
    });
    assert.deepEqual(pipeline, { low: preset === 'Low', ao: preset === 'High' });
  }
  await page.reload();
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.locator('#render-button').click();
  assert.equal(await graphics.inputValue(), 'High');
  assert.deepEqual(errors, []);
  console.log('Chrome passed Render graphics switching, camera floor, state and persistence.');
} finally {
  await browser.close();
  server.stop(true);
}
