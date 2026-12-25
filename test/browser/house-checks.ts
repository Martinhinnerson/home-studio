// The House tab's "To check" list (#580): a thing moved far off the plot and an upper floor inside the ground floor are
// listed, and the entry of a thing selects it. And "Worth a look" (#584): the count on the tab, its list, leaving one out.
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
    assert.equal(await page.locator('.house-checks:not(.house-health)').count(), 0, 'a good house has nothing to check');
    assert.equal(await page.locator('.health-count').isVisible(), false);
    await page.evaluate(() => {
      const { ed } = (window as any).studio;
      const text = ed.doc.toString().replace('z: 2.7', 'z: 0.5').replace(/(\n\s*furniture:\n)/, '$1      - {type: table, id: stray, at: [500, 500]}\n      - {type: table, id: twin-a, at: [3, 3]}\n      - {type: desk, id: twin-b, at: [3.2, 3]}\n');
      ed.load(text, ed.source);
    });
    const list = page.locator('.house-checks:not(.house-health)');
    await list.waitFor();
    assert.match(await list.locator('[data-check=floor-overlap]').innerText(), /overlap in height/);
    const far = list.locator('[data-check=far-off]');
    assert.match(await far.innerText(), /stray at 500\.00 m, 500\.00 m is far off the plot/);
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await list.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, `checks-${width}.png`) });
    await far.click();
    await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'stray');
    // worth a look (#584): counted on the tab once the house stands, each entry selects its thing, and one can be left out
    const count = page.locator('.health-count'), health = page.locator('.house-health');
    await page.click('#panel-tabs [data-tab=house]');
    await page.waitForFunction(() => Number(document.querySelector('.health-count')?.textContent) > 0);
    const n = Number(await count.innerText()), rows = health.locator('[data-health]');
    assert.equal(await rows.count(), Math.min(n, 12));
    const row = await page.locator('#panel-tabs').evaluate((e) => new Set([...e.querySelectorAll('[data-tab]')].map((x) => Math.round(x.getBoundingClientRect().top))).size);
    assert.equal(row, 1, 'the count leaves the tabs on one row');
    await health.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, `health-${width}.png`) });
    const cross = (await health.locator('.health-off').first().boundingBox())!, frame = (await page.locator('#properties').boundingBox())!;
    assert.ok(cross.x + cross.width <= frame.x + frame.width, 'the cross is inside the panel');
    for (const text of await rows.allInnerTexts()) assert.doesNotMatch(text, /\[\d+\]|:\w+:/, `names, not ids: ${text}`);
    await rows.first().click();
    await page.waitForFunction(() => (window as any).studio.ed.selection);
        await page.click('#panel-tabs [data-tab=house]');
    const first = await rows.first().getAttribute('data-health');
    await health.locator('.health-off').first().click();
    await page.waitForFunction((n) => Number(document.querySelector('.health-count')?.textContent) === n - 1, n);
    assert.notEqual(await rows.first().getAttribute('data-health'), first);
    assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.inspect.ignore), [first]);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('house-checks: ok');
} finally {
  await browser.close();
  server.stop(true);
}
