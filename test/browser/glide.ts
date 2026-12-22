// bun test/browser/glide.ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 840 } });
    page.setDefaultTimeout(5000);
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    const view = (mode: string) => page.locator(`#views [data-view="${mode}"]`).click();
    const pose = () => page.evaluate(() => {
      const { vp } = (window as any).studio;
      return [...vp.camera.position.toArray(), ...vp.controls.target.toArray(), vp.metresPerPixel()]
        .map(n => n.toFixed(7));
    });
    const glide = page.locator('#viewport.gliding');
    const settle = async () => {
      await glide.waitFor({ state: 'visible' });
      await glide.waitFor({ state: 'detached' });
    };
    await page.evaluate(() => (window as any).studio.vp.panBy(1, 2));
    const plan = await pose();
    await view('floor');
    await settle();
    const floor = await pose();
    await view('plan');
    await settle();
    assert.deepEqual(await pose(), plan);
    await view('floor');
    await glide.waitFor({ state: 'visible' });
    await view('plan');
    await glide.waitFor({ state: 'detached' });
    assert.deepEqual(await pose(), plan);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await view('floor');
    assert.equal(await page.evaluate(() => (window as any).studio.vp.glide), null);
    assert.deepEqual(await pose(), floor);
    await page.close();
    console.log('Glide passed', width);
  }
} finally {
  await browser.close();
  server.stop(true);
}
