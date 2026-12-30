// #1003: the Paint panel has the colours first. In a house without any palette the colour in use, the house's colours and
// the recent ones are seen without scrolling, the import only when its line is opened; the arrow keys go among the
// squares; a maker's code works in the field; names from the file are text. On a phone (#1008) it is a low sheet with one
// row of colours, upright and sideways. Pictures go to SHOT_DIR.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const shots = process.env.SHOT_DIR, root = join(import.meta.dir, '../..');
const config = mkdtempSync(join(tmpdir(), 'hs-paintpanel-'));
process.env.HOME_STUDIO_CONFIG = config;
const server = serveEditor(() => new Map([['workshop', join(root, 'test/fixtures/editor')], ['city', join(root, 'examples/city-apartment')]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(width: number, height: number, o: { sv?: boolean; dark?: boolean; example?: string; view?: string; touch?: boolean } = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: !!o.touch, colorScheme: o.dark ? 'dark' : 'light' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((sv) => {
    indexedDB.deleteDatabase('home-studio');
    if (sv) localStorage.setItem('home-studio:language', 'sv');
    if (!localStorage.getItem('studio-recent-colours')) localStorage.setItem('studio-recent-colours', JSON.stringify(['#b5533c', '#8fae9c', '#f7f5f0', '#263e48']));
  }, !!o.sv);
  await page.goto(`${server.url}?example=${o.example ?? 'workshop'}&view=${o.view ?? 'plan'}`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return page;
}
const paint = async (page: Page) => {
  await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=paint]')!.click());
  await page.locator('.paint-picker').waitFor();
};
const armed = (page: Page) => page.evaluate(() => (window as any).studio.tools.paint.material as string);
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).dataset.material);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
/** The parts of the panel that are wholly on the screen and that nothing covers. */
const seen = (page: Page, list: string[]) => page.evaluate((list) => list.filter((s) => {
  const e = document.querySelector<HTMLElement>(s), r = e?.getBoundingClientRect(), p = document.querySelector('#panel')!.getBoundingClientRect();
  return !!e && !!r && r.width > 0 && r.height > 0 && r.top >= p.top && r.bottom <= p.bottom && !!document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12))?.closest(s);
}), list);

try {
  const page = await open(1280, 800);
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('palettes'))), false, 'nothing is asked for before Paint');
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.edit((d: any) => {
      d.set(['materials'], { sage: { name: 'Sage <i>one</i>', color: '#8fae9c' }, spare: { color: '#334455' } });
      d.set(['floors', 0, 'furniture', 0, 'material'], 'sage');
      d.set(['floors', 0, 'walls', 0, 'finish'], { s: 'sage' });
    });
  });
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await paint(page);
  const needed = ['.pk-now', '#paint-swap', '.pk-far', '[data-fold=ways] summary', '#paint-mat', '#paint-sample', '.pk-house .pk-sq', '.pk-recent .pk-sq', '[data-fold=sets] summary', '[data-fold=patterns] summary', '[data-fold=makers] summary'];
  assert.deepEqual(await seen(page, needed), needed, 'all of it without scrolling');
  assert.equal(await page.locator('.pp-import-btn').count(), 0, 'the import is not there until its line is opened');
  const house = page.locator('.pk-house .pk-sq');
  assert.deepEqual(await house.evaluateAll((l) => l.map((b) => (b as HTMLElement).dataset.material)), ['', 'sage', 'wood_floor', 'wall', 'spare'], 'the original, then the most used');
  assert.equal(await house.nth(1).getAttribute('aria-label'), 'Sage <i>one</i> #8fae9c · used in 2 places');

  // a click paints with it; the keyboard goes among the squares and Enter chooses
  await house.nth(1).click();
  assert.equal(await armed(page), 'sage');
  assert.equal(await page.locator('.pk-name b').innerText(), 'Sage <i>one</i>', 'a name from the file is text');
  assert.equal(await page.locator('.pk-name span').innerText(), '#8fae9c · used in 2 places');
  await page.keyboard.press('ArrowRight');
  assert.equal(await focused(page), 'wood_floor');
  await page.keyboard.press('End');
  assert.equal(await focused(page), 'spare');
  await page.keyboard.press('Home');
  assert.equal(await focused(page), '', 'the original is the first of them');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal(await armed(page), 'wood_floor');
  assert.equal(await focused(page), 'wood_floor', 'the focus stays where it is');
  assert.equal(await page.locator('.pk-house .pk-sq[tabindex="0"]').count(), 1, 'one Tab stop for the row');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => !!document.activeElement!.closest('.pk-recent')), true, 'Tab goes on to the recent ones');

  // a recent one: chosen, and the squares stay where they are
  const recent = page.getByRole('group', { name: 'Recent' }).getByRole('button'), order = () => recent.evaluateAll((l) => l.map((b) => (b as HTMLElement).dataset.material));
  const before = await order();
  await page.locator('.pk-recent [data-material="#263e48"]').click();
  assert.equal(await armed(page), '#263e48');
  assert.deepEqual(await order(), before);
  assert.equal(await page.locator('.pk-name b').innerText(), 'Jewel', 'a colour of a set says which');

  // the folded lines: sets, patterns, makers' colours with the import; what was open is open the next time
  await page.locator('[data-fold=sets] summary').click();
  await page.locator('.pk-sets .pk-sq').first().waitFor();
  assert.equal(await page.locator('.pk-sets .pk-sq').count(), 30);
  await page.getByRole('button', { name: 'Clay #c57353' }).click();
  assert.equal(await armed(page), '#c57353');
  await page.locator('[data-fold=sets] summary').click();
  await page.locator('[data-fold=patterns] summary').click();
  await page.locator('[data-fold=patterns] [data-material=wall_tiles]').click();
  assert.equal(await armed(page), 'wall_tiles');
  await page.locator('[data-fold=patterns] summary').click();
  await page.locator('[data-fold=makers] summary').click();
  await page.waitForFunction(() => /No paint colours yet/.test(document.querySelector('.pp-note')?.textContent ?? ''));
  assert.ok(await page.locator('.pp-import-btn').isVisible());

  // a maker's code in the field, once there is a palette: it becomes a material of the house, in one step
  mkdirSync(join(config, 'palettes'), { recursive: true });
  copyFileSync(join(root, 'test/fixtures/palettes/example.json'), join(config, 'palettes/example.json'));
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('palettes-changed')));
  await page.locator('.pp-grid .pp-swatch').first().waitFor();
  const field = page.locator('#paint-mat');
  const came = page.waitForResponse((r) => r.url().includes('api/palettes'));
  await field.click();
  await (await came).finished();
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  assert.ok(await page.locator('#paint-mat-list [role=option]').count() > 20, 'opened, it lists every material, also once the palettes have come');
  await field.fill('0101');
  await page.locator('#paint-mat-list [data-value="paint:example:0101"]').waitFor();
  await field.press('Enter');
  assert.equal(await armed(page), 'example_0101');
  assert.equal(await field.inputValue(), 'Vågskum');
  assert.match(await page.locator('.pk-name').innerText(), /Vågskum\s+example 0101 · not used yet/);
  await page.waitForFunction(() => (window as any).studio.ed.ready && document.querySelector('.pk-house [data-material=example_0101]'));
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.waitForFunction(() => (window as any).studio.ed.ready && !document.querySelector('.pk-house [data-material=example_0101]'));
  await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=select]')!.click());
  await paint(page);
  assert.equal(await page.locator('[data-fold=makers]').getAttribute('open'), '', 'the opened line is open again');
  await page.close();

  // it leaves nothing behind when another tool is chosen before it has come
  const quick = await open(1280, 800);
  await quick.evaluate(() => { for (const t of ['paint', 'measure']) document.querySelector<HTMLElement>(`#tools [data-tool=${t}]`)!.click(); });
  await quick.evaluate(() => new Promise((ok) => setTimeout(ok, 300)));
  assert.equal(await quick.locator('.paint-picker').count(), 0);
  await quick.close();

  // --- on a phone (#1008) ---
  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    const p = await open(width, height, { touch: true, example: 'city', view: 'floor' }), what = `${width}x${height}`;
    await paint(p);
    const box = async (s: string) => (await p.locator(s).first().boundingBox())!;
    const low = () => p.waitForFunction(() => { const q = document.querySelector('.paint-picker.low'), r = document.querySelector('#panel')!.getBoundingClientRect(), b = q?.getBoundingClientRect(); return !!b && b.height > 0 && b.bottom <= r.bottom + 0.5 && b.top >= r.top && (document.querySelector<HTMLElement>('#sheet-handle')!.hidden || r.height > 100); });
    await low();
    const sheet = await box('#panel');
    assert.ok(height < width ? sheet.width <= width / 2 && sheet.height <= 0.6 * height : sheet.height <= height / 3, `${what}: the sheet is low: ${JSON.stringify(sheet)}`);
    const shown = ['.pk-now', '#paint-sample', '#paint-swap', '[data-reach=this]', '[data-reach=house]', '.pk-recent .pk-sq', '.pk-more'];
    assert.deepEqual(await seen(p, shown), shown, `${what}: all of it in sight`);
    const small = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('.paint-picker :is(button, label)')].filter((e) => e.checkVisibility()).map((e) => ({ is: e.className || e.id, w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height })).filter((b) => b.w < 44 || b.h < 44));
    assert.deepEqual(small, [], `${what}: targets of 44 px`);
    const row = await p.evaluate(() => { const r = document.querySelector<HTMLElement>('.pk-rows')!, tops = new Set([...r.querySelectorAll('.pk-sq')].map((b) => Math.round(b.getBoundingClientRect().top))); return { lines: tops.size, scrolls: r.scrollWidth > r.clientWidth, page: document.documentElement.scrollWidth - innerWidth, panel: document.querySelector<HTMLElement>('#panel-body')!.scrollWidth - document.querySelector<HTMLElement>('#panel-body')!.clientWidth }; });
    assert.deepEqual(row, { lines: 1, scrolls: true, page: 0, panel: 0 }, `${what}: one row that scrolls sideways, nothing else does`);
    await shot(p, `${what}-light`);

    // a colour is picked: the sheet stays low; the message is over it, not on it
    await p.locator('.pk-recent [data-material="#8fae9c"]').tap();
    assert.equal(await armed(p), '#8fae9c');
    await low();
    const toast = await box('#toast'), now = await box('#panel');
    assert.ok(toast.y + toast.height <= now.y, `${what}: the message is above the sheet: ${JSON.stringify({ toast, now })}`);
    await p.locator('.pk-house .pk-sq').last().scrollIntoViewIfNeeded();
    await shot(p, `${what}-picked`);

    // a tap in what is left of the drawing paints
    const before = await p.evaluate(() => (window as any).studio.ed.doc.toString());
    const spot = await p.evaluate(() => {
      const { vp, ed } = (window as any).studio, v = vp.el.getBoundingClientRect();
      for (let y = v.top + 70; y < v.bottom - 30; y += 12) for (let x = v.left + 20; x < v.right - 20; x += 12) {
        if (document.elementFromPoint(x, y) !== vp.renderer.domElement) continue;
        const hit = vp.pick({ clientX: x, clientY: y });
        if (hit && ed.selectionFrom(hit.extras, hit.point)?.kind === 'room') return { x, y };
      }
      return null;
    });
    assert.ok(spot, `${what}: a floor is in sight`);
    await p.touchscreen.tap(spot.x, spot.y);
    await p.waitForFunction((b) => (window as any).studio.ed.ready && (window as any).studio.ed.doc.toString() !== b, before);
    await low();
    await shot(p, `${what}-painted`);

    // More… is the whole panel; a colour picked there brings the low sheet back
    await p.locator('.pk-more').tap();
    await p.locator('[data-fold=sets] summary').scrollIntoViewIfNeeded();
    assert.ok(await p.locator('#panel-tabs').isVisible(), `${what}: the tabs are back`);
    await shot(p, `${what}-more`);
    assert.equal(await p.locator('.pk-more').getAttribute('aria-expanded'), 'true');
    await p.locator('.pk-house .pk-sq').nth(1).tap();
    await low();
    await p.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=select]')!.click());
    await p.waitForFunction(() => !document.querySelector('.paint-picker'));
    await p.context().close();
    if (shots) for (const [name, o] of [['dark', { dark: true }], ['sv', { sv: true }]] as const) {
      const q = await open(width, height, { ...o, touch: true, example: 'city', view: 'floor' });
      await paint(q);
      await q.locator('.pk-recent .pk-sq').first().tap();
      await shot(q, `${what}-${name}`);
      await q.context().close();
    }
  }

  if (shots) for (const [name, o] of [['light', {}], ['dark', { dark: true }], ['sv', { sv: true }]] as const) {
    const p = await open(1280, 800, { ...o, example: 'city', view: 'floor' });
    await paint(p);
    await p.locator('.pk-recent .pk-sq').first().click();
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    await shot(p, `1280-${name}`);
    for (const f of ['sets', 'patterns']) await p.locator(`[data-fold=${f}] summary`).click();
    await shot(p, `1280-${name}-open`);
    await p.close();
  }
  assert.deepEqual(errors, []);
  console.log('paint-panel: ok');
} finally {
  await browser.close();
  server.stop(true);
}
