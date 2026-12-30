// #277: the palette picker filters by palette/vendor (chips, multi-select, remembered) and by collection, and stays quick with
// ~8000 colours. Made-up palettes in a temporary config folder.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const config = mkdtempSync(join(tmpdir(), 'hs-palfilter-'));
mkdirSync(join(config, 'palettes'));
copyFileSync(join(import.meta.dir, '../fixtures/palettes/example.json'), join(config, 'palettes/example.json'));
const hex = (n: number) => '#' + ((n * 2654435761) >>> 0).toString(16).padStart(8, '0').slice(0, 6);
const mk = (vendor: string, label: string, n: number, collections: string[]) => ({
  format: 'home-studio-palette/1', vendor, label,
  colours: Array.from({ length: n }, (_, i) => ({ code: `${vendor.slice(0, 2).toUpperCase()}${i}`, name: `${label} tone ${i}`, hex: hex(i + vendor.length), ...(collections.length ? { collection: collections[i % collections.length] } : {}) })),
});
writeFileSync(join(config, 'palettes/second.json'), JSON.stringify(mk('second', 'Second Paints', 6, ['Interior', 'Exterior'])));
writeFileSync(join(config, 'palettes/zbig.json'), JSON.stringify(mk('zbig', 'Big Paints', 8000, [])));
process.env.HOME_STUDIO_CONFIG = config;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  for (const width of [1280, 375]) {
    const page = await (await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 800 } })).newPage();
    page.on('pageerror', e => errors.push(e.message));
    const open = async () => {
      await page.goto(server.url + '?example=workshop&view=floor');
      await page.waitForFunction(() => (window as any).studio?.ed.ready);
      await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=paint]')!.click());
      await page.locator('.paint-picker').waitFor();
      await page.evaluate(() => { const line = document.querySelector<HTMLDetailsElement>('[data-fold=makers]')!; line.open = true; });      // folded at first (#1003)
      await page.waitForSelector('.palette-picker .pp-swatch');
    };
    const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}-${width}.png`) }); };
    const swatches = () => page.locator('.pp-grid .pp-swatch');
    const chip = (v: string) => page.locator(`.pp-vendors [data-chip="${v}"]`);
    await open();
    assert.equal(await page.locator('.pp-vendors .pp-chip').count(), 4, 'All + three palettes');
    assert.match(await chip('zbig').innerText(), /Big Paints · 8000/);
    assert.equal(await swatches().count(), 60, 'capped, not 8000 nodes');
    assert.match(await page.locator('.pp-more').innerText(), /^7\d{3} more/);
    await shot('01-all');

    await chip('second').click();
    assert.equal(await swatches().count(), 6, 'only the second palette');
    assert.ok((await swatches().allInnerTexts()).every(t => /second /.test(t)));
    assert.equal(await page.locator('.pp-more').count(), 0);
    assert.equal(await page.locator('.pp-collections .pp-chip').count(), 2, 'Interior and Exterior');
    await page.click('.pp-collections [data-chip="Exterior"]');
    assert.equal(await swatches().count(), 3);
    await page.click('.pp-collections [data-chip="Exterior"]');
    await chip('example').click();
    assert.ok(await swatches().count() > 6, 'multi-select: both palettes');
    await chip('example').click();
    await page.fill('.pp-search', 'tone 3');
    assert.equal(await swatches().count(), 1, 'search within the chosen palette');
    await page.fill('.pp-search', 'vagskum');
    assert.equal(await swatches().count(), 0, 'a colour of another palette is not found');
    await page.fill('.pp-search', '');
    await shot('02-second');

    // remembered across a reopen (reload) and when the tool is left and entered again
    await open();
    assert.equal(await chip('second').getAttribute('aria-pressed'), 'true');
    assert.equal(await swatches().count(), 6);
    await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=select]')!.click());
    await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=paint]')!.click());
    await page.waitForSelector('.palette-picker .pp-swatch');
    assert.equal(await swatches().count(), 6);

    // 8000 colours: switching and searching stay quick, "more" shows more
    await page.click('.pp-vendors [data-chip="all"]');
    assert.equal(await swatches().count(), 60);
    const t0 = Date.now();
    await chip('zbig').click();
    await page.fill('.pp-search', 'tone 79');
    await page.waitForFunction(() => document.querySelectorAll('.pp-grid .pp-swatch').length > 0);
    assert.ok(Date.now() - t0 < 3000, `filter and search over 8000 colours took ${Date.now() - t0} ms`);
    await page.fill('.pp-search', '');
    await page.click('.pp-more');
    assert.equal(await swatches().count(), 300, 'more shows the next batch');
    await shot('03-big');
    const overflow = await page.evaluate(() => { const p = document.querySelector<HTMLElement>('.palette-picker')!; const c = document.querySelector<HTMLElement>('.pp-vendors')!; return { page: document.documentElement.scrollWidth - innerWidth, picker: p.scrollWidth - p.clientWidth, chips: c.scrollWidth > c.clientWidth }; });
    assert.ok(overflow.page <= 0 && overflow.picker <= 0, `no sideways overflow: ${JSON.stringify(overflow)}`);
    if (width < 600) assert.ok(overflow.chips, 'the chips row scrolls sideways');
    await page.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('palette-filter: ok');
} finally {
  await browser.close();
  server.stop(true);
}
