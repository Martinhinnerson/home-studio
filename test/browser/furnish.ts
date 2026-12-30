// #977: a room furnished from a home style. In Home styles a card is chosen and "Furnish a room…" opens the layouts: worked
// out in a worker, stepped through with the buttons and the arrow keys while the drawing shows each and the house is as it
// was; what is there stays unless Replace is ticked; Use this layout is one step of undo; Keep as an alternative writes a
// file beside the house; closing puts the drawing back; and a phone 390 px wide in Swedish. A made-up house.
// bun test/browser/furnish.ts (installed Chrome or CHROME_PATH). Screenshots: FURNISH_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const HOUSE = `house: Furnish flat   # made up
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [5.4, 0], outer: true, openings: [{id: win, type: window, offset: 2, width: 1.4}]}
      - {from: [5.4, 0], to: [5.4, 4.2], outer: true, openings: [{id: door, type: door, offset: 3, width: 0.9}]}
      - {from: [5.4, 4.2], to: [0, 4.2], outer: true}
      - {from: [0, 4.2], to: [0, 0], outer: true}
      - {from: [5.4, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 4.2], outer: true}
      - {from: [8, 4.2], to: [5.4, 4.2], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 5.4, 4.2]], floor: wood_floor}
      - {key: kitchen, name: Kitchen, rects: [[5.4, 0, 8, 4.2]], floor: floor_tiles}
    furniture:
      - {id: old-sofa, type: sofa, at: [2.7, 3.6], rot: 180, size: [2, 0.9], name: Old sofa}
      - {id: old-chair, type: armchair, at: [0.6, 3.6], rot: 225, name: Old armchair, confirmed: [size]}
`;
const shots = process.env.FURNISH_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-furnish-')), example = join(temp, 'flat');
mkdirSync(example);
writeFileSync(join(example, 'house.yaml'), HOUSE);

const server = serveEditor(() => new Map([['flat', example]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const pickers = () => {
  const w = window as any, root = () => navigator.storage.getDirectory();
  w.showDirectoryPicker = async () => (await root()).getDirectoryHandle('flat', { create: true });
  const p = (w.FileSystemHandle ?? {}).prototype;
  if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
};
const put = (page: Page) => page.evaluate(async (text) => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('flat', { create: true });
  const out = await (await dir.getFileHandle('house.yaml', { create: true })).createWritable();
  await out.write(text);
  await out.close();
}, HOUSE);
const kept = (page: Page, name: string) => page.evaluate(async (name) => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('flat');
  return (await (await (await dir.getDirectoryHandle('house.alts')).getFileHandle(name)).getFile()).text();
}, name);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const drawn = (page: Page) => page.evaluate(() => (window as any).studio.ed.drawnHouse.floors[0].furniture.map((i: any) => `${i.name} ${i.at.map((v: number) => v.toFixed(2))}`).join('; ') as string);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.steps.done.length as number);
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/\/api\/(annotations\?|ha\/)/.test(m.location().url)) errors.push(`${m.text()} ${m.location().url}`); });
};
/** Home styles, a card, and the layouts open with an answer. */
const open = async (page: Page, style = 'white-oak') => {
  await page.click('#panel-tabs [data-tab=house]');
  if (!await page.locator('#properties details.alts[open]').count()) await page.click('#alts-heading');
  if (!await page.locator('#properties details.styles[open]').count()) await page.click('#styles-heading');
  const card = `#properties details.styles .style-card[data-style="${style}"]`;
  await page.waitForSelector(card);
  if (await page.getAttribute(card, 'aria-pressed') !== 'true') await page.click(card);
  await page.click('#properties .style-furnish');
  await answered(page);
};
const answered = (page: Page) => page.waitForSelector('#fits[data-kind=furnish] .fits-out[data-engine]');
const changes = (page: Page, from: string) => page.waitForFunction((from) => (window as any).studio.ed.drawnHouse.floors[0].furniture.map((i: any) => `${i.name} ${i.at.map((v: number) => v.toFixed(2))}`).join('; ') !== from, from);

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(pickers);
  const page = await context.newPage();
  watch(page);
  const ask = await answerAsks(page);
  await page.goto(server.url.href);
  await put(page);
  await page.click('#file-button');
  await page.click('#open-folder');
  await ready(page);
  const house = await text(page), bare = await drawn(page);

  // --- what is there stays, and the rest is added round it
  await open(page);
  assert.equal(await page.getAttribute('#fits .fits-out', 'data-engine'), 'worker', 'worked out off the page');
  let said = (await page.textContent('#fits .fits-out'))!;
  assert.match(said, /Added round what is there/);
  assert.match(said, /Your furniture: Old sofa/);
  assert.match(said, /Marked confirmed: Old armchair/);
  await changes(page, bare);
  assert.match(await drawn(page), /Old sofa/);
  assert.equal(await text(page), house, 'a preview changes nothing');

  // --- a kitchen has no layouts, and it is said how to go on
  await page.selectOption('#furnish-room', { label: 'Kitchen' });
  await page.waitForFunction(() => /Choose what to furnish this room as/.test(document.querySelector('#fits .fits-out')?.textContent ?? ''));
  await page.selectOption('#furnish-room', { label: 'Living room' });

  // --- whole new layouts, one at a time
  await page.check('#furnish-replace');
  await page.waitForFunction(() => /Layout 1 of [2-5]/.test(document.querySelector('#fits .fits-out')?.textContent ?? ''));
  said = (await page.textContent('#fits .fits-out'))!;
  assert.match(said, /Taken away: Old sofa/);
  await page.waitForFunction(() => !(window as any).studio.ed.drawnHouse.floors[0].furniture.some((i: any) => i.name === 'Old sofa'));
  const first = await drawn(page);
  await shot(page, '1-layout');
  await page.click('#fits [data-act=next]');
  await changes(page, first);
  assert.match((await page.textContent('#fits .fits-step'))!, /Layout 2 of/);
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => /Layout 1 of/.test(document.querySelector('#fits .fits-step')?.textContent ?? ''));
  assert.equal(await text(page), house, 'stepping changes nothing');

  // --- Keep as an alternative: a file beside the house
  ask.text = 'Cosy';
  await page.click('#fits [data-act=keep]');
  await page.waitForFunction(() => /Kept “Cosy”/.test(document.querySelector('#toast')?.textContent ?? ''));
  ask.text = null;
  assert.match(await kept(page, 'cosy.yaml'), /lib:/);
  await page.waitForSelector('#fits', { state: 'detached' });
  await page.waitForFunction((b) => (window as any).studio.ed.drawnHouse.floors[0].furniture.map((i: any) => `${i.name} ${i.at.map((v: number) => v.toFixed(2))}`).join('; ') === b, bare);
  assert.equal(await text(page), house, 'the house is as it was');

  // --- Use this layout: one step of undo
  await open(page);
  await page.check('#furnish-replace');
  await page.waitForFunction(() => /Layout 1 of [2-5]/.test(document.querySelector('#fits .fits-out')?.textContent ?? ''));
  const before = await steps(page);
  await page.click('#fits [data-act=use]');
  await page.waitForFunction((h) => (window as any).studio.ed.doc.toString() !== h, house);
  assert.equal(await steps(page), before + 1, 'one step');
  const now = await text(page);
  assert.match(now, /# made up/);
  assert.match(now, /id: old-chair, type: armchair, at: \[0\.6, 3\.6\], rot: 225, name: Old armchair, confirmed: \[size\]/);
  assert.doesNotMatch(now, /old-sofa/);
  assert.equal(await page.locator('#fits').count(), 0);
  await shot(page, '2-used');
  // the house changes behind an open card: its layouts are of another house, so it goes
  await open(page);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((h) => (window as any).studio.ed.doc.toString() === h, house);
  await page.waitForSelector('#fits', { state: 'detached' });

  // --- Escape closes and puts the drawing back
  await open(page);
  await changes(page, bare);
  await page.focus('#fits');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#fits', { state: 'detached' });
  await page.waitForFunction((b) => (window as any).studio.ed.drawnHouse.floors[0].furniture.map((i: any) => `${i.name} ${i.at.map((v: number) => v.toFixed(2))}`).join('; ') === b, bare);
  assert.deepEqual(errors, []);
  await context.close();

  // --- a phone, in Swedish
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await phone.addInitScript(pickers);
  await phone.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const p = await phone.newPage();
  watch(p);
  await p.goto(server.url.href);
  await put(p);
  await p.evaluate(() => (document.querySelector('#open-folder') as HTMLElement).click());
  await ready(p);
  await open(p, 'greige-linen');
  await p.check('#furnish-replace');
  await p.waitForFunction(() => /Möblering 1 av [2-5]/.test(document.querySelector('#fits .fits-out')?.textContent ?? ''));
  assert.match((await p.textContent('#fits .fits-out'))!, /Soffa/);
  const box = await p.evaluate(() => { const r = document.querySelector('#fits')!.getBoundingClientRect(); return { page: document.documentElement.scrollWidth, left: r.left, right: r.right, bottom: r.bottom, tall: Math.min(...[...document.querySelectorAll('#fits button')].map((b) => b.getBoundingClientRect().height)) }; });
  assert.ok(box.page <= 390 && box.left >= 0 && box.right <= 390 && box.bottom <= 844, `the card is in view ${JSON.stringify(box)}`);
  assert.ok(box.tall >= 32, `buttons are ${box.tall} tall for a finger`);
  await shot(p, '3-phone');
  assert.deepEqual(errors, []);
  await phone.close();
  console.log('furnish: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
