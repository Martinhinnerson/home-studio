import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { pressInShow } from './show-open.ts';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(server.url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
    await ready();
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 0, 'floor'], 'herringbone')));
    await ready();
    const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString());
    const before = await yaml();
    const paper = page.locator('#plan-paper');
    await paper.waitFor({ state: 'visible' });
    assert.match(await paper.locator('[data-room-index]').first().getAttribute('fill') ?? '', /^#[0-9a-f]{6}$/i);
    await pressInShow(page, '#drawing');
    await paper.waitFor({ state: 'hidden' });
    assert(await page.evaluate(() => {
      let found = false;
      (window as any).studio.vp.model.traverse((node: any) => {
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          if (material?.map && material.userData.pattern === 'herringbone') found = true;
        }
      });
      return found;
    }));
    await pressInShow(page, '#drawing');
    await paper.waitFor({ state: 'visible' });
    assert.equal(await yaml(), before);
    await page.close();
  }
  console.log('Drawing and rendered floor finishes passed at 1280px and 375px');
} finally {
  await browser.close();
  server.stop(true);
}
