import { strict as assert } from 'node:assert';
import type { Browser } from 'playwright-core';

export async function deviceEditing(browser: Browser, url: URL): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
    const point = (x: number, y: number) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio;
      const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return { x: u + r.left, y: v + r.top };
    }, [x, y]);
    const place = async (x: number, y: number) => {
      const p = await point(x, y);
      await page.mouse.click(p.x, p.y);
      await ready();
    };
    const floor = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
    const category = page.getByLabel('Device category');
    await ready();
    await page.keyboard.press('b');
    await category.waitFor({ state: 'visible' });
    await place(1, 1);
    assert.deepEqual((await floor()).lamps[0].at, [1, 1]);
    await page.getByLabel('Kind', { exact: true }).selectOption('pendant');
    await ready();
    const entity = page.locator('input.ha-field[data-domain="light"]');
    await entity.fill('light.workshop');
    await entity.press('Tab');
    await ready();
    assert.deepEqual((await floor()).lamps[0], { kind: 'pendant', at: [1, 1], entity: 'light.workshop' });

    await category.selectOption('device');
    await place(4, 1);
    assert.equal((await floor()).devices[0].kind, 'screen');

    await category.selectOption('motion');
    await place(1, 2);
    assert.equal((await floor()).motion[0].room, 'studio');
    const from = await point(1, 2), to = await point(2, 2);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
    await ready();
    assert.deepEqual((await floor()).motion[0].at, [2, 2]);
    await page.keyboard.press('Control+z');
    await ready();
    assert.deepEqual((await floor()).motion[0].at, [1, 2]);

    await category.selectOption('leak');
    await place(4, 3);
    await category.selectOption('power');
    await place(1, 3);
    assert.deepEqual((await floor()).leaks[0].at, [4, 3]);
    assert.deepEqual((await floor()).power[0].at, [1, 3]);
    assert(await page.locator('#plan-paper .plan-devices circle').count() >= 5);
    console.log('Device placement, kind changes, HA binding, drag and undo passed');
  } finally { await page.close(); }
}

if (import.meta.main) {
  const { chromium } = await import('playwright-core');
  const { join } = await import('node:path');
  const { serveEditor } = await import('../../src/app/server.ts');
  const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  try { await deviceEditing(browser, server.url); }
  finally { await browser.close(); server.stop(); }
}
