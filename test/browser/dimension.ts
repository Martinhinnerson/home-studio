// Run with bun test/browser/dimension.ts
import { strict as assert } from 'node:assert';
import { chromium } from './guard.ts';
import { serveEditor } from './guard.ts';

const server = serveEditor(() => new Map([['workshop', process.cwd() + '/test/fixtures/editor']]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', console.error);
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 5000 });
  await ready();
  if (await page.isVisible('#tools-more')) await page.click('#tools-more');
  await page.click('[data-tool=dimension]', { timeout: 3000 });
  const point = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio;
    const rect = vp.el.getBoundingClientRect();
    const [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + rect.left, v + rect.top] as [number, number];
  }, [x, y]);
  const list = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].plan_dimensions ?? []);
  const click = async (x: number, y: number) => page.mouse.click(...await point(x, y));
  await click(1, 1);
  await click(5, 1);
  await page.keyboard.press('Escape');
  assert.equal((await list()).length, 0);
  await click(1, 1);
  await click(5, 1);
  await click(3, 2);
  await ready();
  const [first] = await list();
  assert(Math.abs(first.offset - 1) < 0.05);
  await page.mouse.move(...await point(3, 2));
  await page.mouse.down();
  await page.mouse.move(...await point(3, 3), { steps: 4 });
  await page.mouse.up();
  await ready();
  const [moved] = await list();
  assert(Math.abs(moved.offset - 2) < 0.05);
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString(), null);
  });
  await ready();
  assert.deepEqual(await list(), [moved]);
  if (await page.isVisible('#tools-more')) await page.click('#tools-more');
  await page.click('[data-tool=dimension]', { timeout: 3000 });
  await click(3, 3);
  await page.keyboard.press('Delete');
  assert.equal((await list()).length, 0);
  await page.evaluate(() => (window as any).studio.ed.undo());
  assert.deepEqual(await list(), [moved]);
  // the Select tool picks it too (#920): its bar says how long it is, Delete removes it
  await page.click('[data-tool=select]', { timeout: 3000 });
  await click(2, 3);
  await page.waitForSelector('#autodim-bar:not([hidden]) input[data-act=offset]', { timeout: 3000 });
  assert.match(await page.textContent('#autodim-bar') ?? '', /4/);
  await page.keyboard.press('Delete');
  await ready();
  assert.equal((await list()).length, 0);
} finally {
  await browser.close();
  server.stop(true);
}
