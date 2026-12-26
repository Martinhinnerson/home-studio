// The House tab (#626, #630): a room by a curved wall has one area in the list, on the plan and in Properties; "Add a
// floor above" makes an empty floor, one with the same outer walls, or a copy, on top of the house (not the garage).
// Run with bun test/browser/floor-above.ts. Screenshots: FLOOR_ABOVE_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

const dir = mkdtempSync(join(tmpdir(), 'floor-above-')), shots = process.env.FLOOR_ABOVE_SHOTS ?? dir;
mkdirSync(shots, { recursive: true });
cpSync(join(import.meta.dir, '../../examples/small-villa'), dir, { recursive: true });
const server = serveEditor(() => new Map([['villa', dir]])), errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const floors = (p: Page) => p.evaluate(() => ((window as any).studio.ed.raw.floors as any[]).map((f) => ({ id: f.id, z: f.z, walls: f.walls?.length ?? 0, rooms: f.rooms?.length ?? 0, furniture: f.furniture?.length ?? 0 })));
const roofOn = (p: Page) => p.evaluate(() => (window as any).studio.ed.raw.floors.at(-1).roofs[0].floor as string);
const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const open = async (p: Page, floor: string) => {
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${server.url}?example=villa&view=plan&floor=${floor}`);
  await p.waitForFunction(() => (window as any).studio?.ed.ready);
};

try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await open(page, 'ground');
  await page.locator('[data-tab=house]').click();
  // inside the walls (#712): 0.3 m outer and 0.12 m inner walls leave 3.79 x 4.39 = 16.64 m² of the kitchen's 4 x 4.6
  // rectangle, and 1.68 m² of the curved bay (20.20 m² on the outline)
  const row = page.locator('.room-list button', { hasText: 'Kitchen and dining' });
  assert.match(await row.innerText(), /18\.32 m²/);
  await page.waitForFunction(() => /Kitchen and dining\s*18\.32 m²/.test(document.querySelector('#viewport')!.textContent!));
  await page.screenshot({ path: join(shots, 'rooms.png') });
  await row.click();
  await page.waitForFunction(() => /18\.32 m²/.test(document.querySelector('#panel, #side')!.textContent!));
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('[data-tab=house]').click();

  const before = await text(page);
  await page.locator('[data-floor-above=outer]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'buttons.png') });
  const add = async (kind: string) => {
    await page.click(`[data-floor-above=${kind}]`);
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors.length === 5);
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.error), null);
    return { all: await floors(page), roof: await roofOn(page) };
  };
  const back = async () => { await page.click('#undo'); await page.waitForFunction(() => (window as any).studio.ed.raw.floors.length === 4); assert.equal(await text(page), before); };

  const empty = await add('empty');
  assert.deepEqual(empty.all.map((f) => f.id), ['ground', 'upper', 'floor3', 'garage', 'roof']);
  assert.deepEqual([empty.all[2]!.z, empty.all[2]!.walls], [5.3, 0], 'over the upper floor, not over the garage');
  await back();
  const outer = await add('outer');
  assert.deepEqual([outer.all[2]!.walls, outer.all[2]!.rooms, outer.all[2]!.furniture, outer.roof], [4, 1, 0, 'floor3']);
  await page.locator('#floors >> text=Floor 3').click();
  await page.waitForFunction(() => (window as any).studio.vp.floor === 2);
  await page.screenshot({ path: join(shots, 'outer.png') });
  await page.locator('#floors >> text=Upper floor').click();
  await back();
  const all = await add('all');
  assert.ok(all.all[2]!.walls > 4 && all.all[2]!.rooms > 1 && all.all[2]!.furniture > 0, JSON.stringify(all.all[2]));
  await back();

  const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await phone.addInitScript(() => { try { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); } catch { /* none */ } });
  await open(phone, 'garage');
  await phone.locator('[data-tab=house]').tap();
  const copy = phone.locator('[data-floor-above=outer]');
  await copy.scrollIntoViewIfNeeded();
  assert.equal(await copy.innerText(), 'Samma ytterväggar');
  await phone.screenshot({ path: join(shots, 'phone-sv.png') });
  await copy.tap();
  await phone.waitForFunction(() => (window as any).studio.ed.raw.floors.length === 5);
  assert.equal(await phone.evaluate(() => (window as any).studio.ed.raw.floors.filter((f: any) => f.building === 'Garage').length), 2);
  assert.deepEqual(errors, []);
  console.log('floor-above ok');
} finally {
  await browser.close();
  server.stop(true);
}
