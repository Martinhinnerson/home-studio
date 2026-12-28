// #796: the tool rail has a heading over the level's tools (Floor, Roof, Plot) and, from a floor, a row to the
// garden's tools; at 1440x900 and 1280x720 the whole rail is in sight, and on a phone the row is in More and the
// heading is only read out. bun test/browser/rail.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(240000);
stepTimeout(60000);
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const house = join(import.meta.dir, '../../examples/small-villa');
const server = serveEditor(() => new Map([['small-villa', house]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

/** What the rail shows: the heading, the buttons in sight and whether any is cut off. */
const rail = (page: Page) => page.evaluate(() => {
  const nav = document.querySelector<HTMLElement>('#tools')!, head = document.querySelector<HTMLElement>('#rail-head')!;
  const shown = [...nav.querySelectorAll<HTMLElement>('button')].filter((b) => b.checkVisibility());
  const box = nav.getBoundingClientRect();
  return {
    head: head.textContent, headWidth: head.getBoundingClientRect().width,
    tools: shown.filter((b) => b.dataset.tool).map((b) => b.dataset.tool!),
    rows: shown.filter((b) => b.classList.contains('to-plot')).map((b) => b.querySelector('.txt')!.textContent!),
    cut: shown.filter((b) => { const r = b.getBoundingClientRect(); return r.bottom > box.bottom + 0.5 || r.right > box.right + 0.5; }).map((b) => b.dataset.tool ?? b.className),
    narrow: shown.filter((b) => b.classList.contains('to-plot') && b.querySelector<HTMLElement>('.txt')!.scrollWidth > b.clientWidth + 0.5).length,
  };
});
const level = (page: Page, want: 'floor' | 'roof' | 'site') => page.waitForFunction((want) => {
  const { vp } = (window as any).studio;
  return (vp.site ? 'site' : vp.roof ? 'roof' : 'floor') === want;
}, want);
/** The roof and the floor, by the floor list's own buttons (behind the chip on a phone). */
async function choose(page: Page, selector: string): Promise<void> {
  if (await page.locator('#floor-current').isVisible()) await page.locator('#floor-current').click();
  await page.locator(`#floors ${selector}`).first().click();
}

try {
  for (const [width, height, language] of [[1440, 900, 'en'], [1440, 900, 'sv'], [1280, 720, 'en'], [1280, 720, 'sv'], [390, 844, 'en'], [390, 844, 'sv']] as const) {
    const phone = width < 500, what = `${width} ${language}`;
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true } : {}) });
    await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
    await page.goto(server.url + '?example=small-villa&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#tools .to-plot')!.disabled && !!document.querySelector('#floors [data-roof]'));
    const words = language === 'sv' ? { floor: 'Våning', roof: 'Tak', site: 'Tomt', row: 'Trädgård och hus' } : { floor: 'Floor', roof: 'Roof', site: 'Plot', row: 'Garden and buildings' };
    const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}-${width}-${language}.png`) }); };
    /** The row, where this screen has it: in the rail, or in More on a phone. */
    const onFloor = async (step: string, head: string) => {
      const now = await rail(page);
      assert.equal(now.head, head, `${what} ${step}: heading`);
      assert.ok(now.tools.includes('walls') && !now.tools.includes('building'), `${what} ${step}: ${now.tools}`);
      if (!phone) {
        assert.deepEqual([now.rows, now.cut, now.narrow], [[words.row], [], 0], `${what} ${step}: row, cut off, too narrow`);
        assert.ok(now.headWidth > 10, `${what} ${step}: heading in sight`);
      } else {
        assert.deepEqual(now.rows, [], `${what} ${step}: no row in the bar`);
        assert.ok(now.headWidth <= 1, `${what} ${step}: heading only read out`);
      }
    };
    await onFloor('floor', words.floor);
    await shot('floor');
    await choose(page, '[data-roof]');
    await level(page, 'roof');
    await onFloor('roof', words.roof);
    await shot('roof');
    if (phone) {
      await page.locator('#tools-more').click();
      assert.deepEqual((await rail(page)).rows, [words.row], `${what}: the row is in More`);
      await shot('roof-more');
    }
    await page.locator('#tools .to-plot:visible').click();
    await level(page, 'site');
    const plot = await rail(page);
    assert.equal(plot.head, words.site, `${what}: heading on the plot`);
    assert.ok(plot.tools.includes('building') && !plot.tools.includes('walls'), `${what}: ${plot.tools}`);
    assert.ok(plot.tools.includes('furniture'), `${what}: Furniture is on the plot too (#853)`);
    assert.deepEqual(plot.rows, [], `${what}: no row on the plot`);
    if (!phone) assert.deepEqual(plot.cut, [], `${what}: cut off on the plot`);
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.tool), 'building', `${what}: the focus went on to the plot's tools`);
    await shot('plot');
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('rail: ok');
} finally {
  await browser.close();
  server.stop(true);
}
