// The House tab's "To check" list (#580): a thing moved far off the plot and an upper floor inside the ground floor are
// listed, and the entry of a thing selects it.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.CHECKS_SHOTS ?? join(import.meta.dir, '../../out/house-checks-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['villa', join(import.meta.dir, '../../examples/small-villa')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=villa&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.raw);
    await page.click('#panel-tabs [data-tab=house]');
    assert.equal(await page.locator('.house-checks').count(), 0, 'a good house has nothing to check');
    await page.evaluate(() => {
      const { ed } = (window as any).studio;
      const text = ed.doc.toString().replace('z: 2.7', 'z: 0.5').replace(/(\n\s*furniture:\n)/, '$1      - {type: table, id: stray, at: [500, 500]}\n');
      ed.load(text, ed.source);
    });
    const list = page.locator('.house-checks');
    await list.waitFor();
    assert.match(await list.locator('[data-check=floor-overlap]').innerText(), /overlap in height/);
    const far = list.locator('[data-check=far-off]');
    assert.match(await far.innerText(), /stray at 500\.00 m, 500\.00 m is far off the plot/);
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await list.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, `checks-${width}.png`) });
    await far.click();
    await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'stray');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('house-checks: ok');
} finally {
  await browser.close();
  server.stop(true);
}
