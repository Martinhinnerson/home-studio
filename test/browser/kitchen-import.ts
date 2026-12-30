// #1028: a kitchen planner's project opened over a house. It is shown where it fits (the cabinet backs on the walls)
// without changing the house; Turn, the arrow keys and Replace change the preview; "Put it in" is one step of undo;
// Escape leaves the house as it was. Without a house it says to open one. Swedish on a phone. Made-up files only.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KITCHEN_HOUSE, PROJECT } from '../fixtures/kitchen-planner.ts';
import { chromium, serveEditor } from './guard.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-kitchen-')), houses = new Map<string, string>();
mkdirSync(join(tmp, 'made-up'));
writeFileSync(join(tmp, 'made-up', 'house.yaml'), KITCHEN_HOUSE);
houses.set('made-up', join(tmp, 'made-up'));
const plan = join(tmp, 'Test kitchen.bmproj');
writeFileSync(plan, JSON.stringify(PROJECT));
const shots = process.env.SHOTS ?? '';
const shot = async (page: any, name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `kitchen-${name}.png`) }); } };
const server = serveEditor(() => houses), errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
try {
  const open = async (house: string, o: { width?: number; lang?: string } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 900 } });
    await ctx.addInitScript(({ lang }) => {
      for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete (window as any)[k];
      if (lang) localStorage.setItem('home-studio:language', lang);
    }, { lang: o.lang ?? '' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}${house ? `?example=${house}&view=plan` : ''}`);
    if (house) await page.waitForFunction(() => (window as any).studio?.ed.ready);
    else await page.waitForSelector('#start-open');
    const pick = async () => {
      if (house) await page.click('#file-button');
      const [c] = await Promise.all([page.waitForEvent('filechooser'), page.click(house ? '#open' : '#start-open')]);
      await c.setFiles(plan);
    };
    const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const shown = () => page.evaluate(() => ((window as any).studio.ed.drawnHouse.floors[0].furniture as any[]).filter((i) => i.type === 'kitchen_unit').map((i) => `${i.uid} ${i.at.join(',')}`));
    const hint = () => page.innerText('#kitchen-said');
    // the preview is drawn on the next frame
    const until = async (ok: (s: string[]) => boolean, why: string) => {
      for (let i = 0; i < 40; i++) { const s = await shown(); if (ok(s)) return s; await page.waitForTimeout(50); }
      assert.fail(`${why}: ${(await shown()).join(' | ')}`);
    };
    return { ctx, page, pick, text, shown, hint, until };
  };

  const a = await open('made-up');
  const before = await a.text();
  await a.pick();
  await a.page.waitForSelector('#kitchen-put');
  assert.equal(await a.text(), before, 'nothing changes before Put it in');
  assert.match(await a.hint(), /6 pieces from Test kitchen\.bmproj; 5 of 5 cabinets have their back against a wall/);
  await a.until((s) => s.length === 6 && s.includes('kitchen-1 0.5,2.29') && !s.some((x) => x.startsWith('old-unit')), 'the kitchen in the preview, the old unit replaced');
  await shot(a.page, '1280-preview');
  // Replace off: the old one stays in the preview
  await a.page.click('#kitchen-replace');
  await a.until((s) => s.some((x) => x.startsWith('old-unit')), 'Replace off keeps the old unit');
  await a.page.click('#kitchen-replace');
  // turned a quarter: the best place for that turn
  await a.page.click('#kitchen-turn button[data-value="90"]');
  assert.match(await a.hint(), /4 of 5 cabinets/);
  await a.page.click('#kitchen-turn button[data-value="0"]');
  assert.match(await a.hint(), /5 of 5 cabinets/);
  assert.doesNotMatch(await a.hint(), /in a wall/);
  // the arrow keys move it a centimetre
  await a.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await a.page.keyboard.press('ArrowRight');
  await a.until((s) => s.includes('kitchen-1 0.51,2.29'), 'moved a centimetre');
  assert.match(await a.hint(), /placed by hand/);
  await a.page.keyboard.press('Shift+ArrowUp');
  assert.match(await a.hint(), /pieces stand in a wall here/);
  await a.page.keyboard.press('Shift+ArrowDown');
  await a.page.keyboard.press('ArrowLeft');
  assert.doesNotMatch(await a.hint(), /in a wall/);
  assert.equal(await a.text(), before);
  await a.page.click('#kitchen-put');
  await a.page.waitForFunction(() => /The kitchen is in/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.match(await a.page.innerText('#toast'), /Left out: an accessory/);
  await shot(a.page, '1280-in');
  const after = await a.text();
  for (const x of ['id: kitchen-1', 'name: Sink cabinet', 'sink: true', 'unit: tall_fridge', 'name: Worktop in the corner']) assert.ok(after.includes(x), x);
  assert.ok(!after.includes('old-unit'));
  assert.equal(await a.page.locator('#kitchen-put').count(), 0, 'the bar is gone');
  await a.page.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await a.text(), before, 'one step of undo');
  // Escape: as it was
  await a.pick();
  await a.page.waitForSelector('#kitchen-put');
  await a.page.keyboard.press('Escape');
  await a.page.waitForSelector('#kitchen-put', { state: 'detached' });
  assert.equal(await a.text(), before);
  await a.until((s) => s.length === 1, 'only the old unit after Escape');
  await a.ctx.close();

  // no house: it says what to do
  const b = await open('');
  await b.pick();
  await b.page.waitForFunction(() => /open the house first/.test(document.querySelector('#toast')?.textContent ?? ''));
  await b.ctx.close();

  // Swedish on a phone: the bar fits and speaks Swedish
  const c = await open('made-up', { width: 390, lang: 'sv' });
  await c.pick();
  const put = c.page.locator('#kitchen-put');
  await put.waitFor();
  assert.equal((await put.innerText()).trim(), 'Sätt in');
  const box = await put.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
  assert.match(await c.hint(), /6 delar från Test kitchen\.bmproj/);
  await shot(c.page, '390-sv');
  await put.click();
  assert.ok((await c.text()).includes('name: Diskbänksskåp'));
  await c.ctx.close();

  assert.deepEqual(errors, []);
  console.log('kitchen-import: ok');
} finally {
  await browser.close();
  server.stop(true);
}
