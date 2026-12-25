// #394: "Suggest layouts…" on a room. Step through the suggestions with the buttons and the arrow keys, drawn on the plan;
// close and nothing is left; use one (one undo step); keep one as an alternative (the house untouched); a room with
// something left over; one with nothing to move; while an alternative is shown it is not offered; feet; a 390 px phone in
// Swedish. Run with bun test/browser/layouts.ts. Screenshots: LAYOUT_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'layouts-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.LAYOUT_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const house = join(dir, 'house.yaml');
await writeFile(house, `house: Reuse   # keep me
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [9, 0], outer: true, openings: [{type: door, offset: 2.4, width: 0.9, door: {name: Garden door}}]}
      - {from: [9, 0], to: [9, 5], outer: true}
      - {from: [9, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true, openings: [{type: window, offset: 1.5, width: 1.4, sill: 0.8}]}
      - {from: [6, 0], to: [6, 5]}
      - {from: [6, 2.8], to: [9, 2.8]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 6, 5]]}
      - {key: box, name: Box room, rects: [[6, 0, 9, 2.8]]}
      - {key: bath, name: Bathroom, rects: [[6, 2.8, 9, 5]]}
    furniture:
      - {type: sofa, id: sofa, name: Grey sofa, at: [2.9, 0.65], size: [2.2, 0.9, 0.8]}
      - {type: table, id: coffee, name: Coffee table, at: [2.9, 1.7], size: [1, 0.5, 0.4]}
      - {type: bookcase, id: books, name: Bookcase, at: [0.33, 2.8], rot: -90, size: [1, 0.35, 2]}
      - {type: radiator, id: fire, name: Radiator, at: [5.3, 4.88], rot: 180, size: [1, 0.1, 0.6]}
      - {type: bed, id: bed, name: Guest bed, at: [7.4, 1.6], rot: 180, size: [1.8, 2.2, 0.75]}
      - {type: wardrobe, id: ward, name: Wardrobe, at: [7.4, 2.4], rot: 180, size: [1.6, 0.6, 2.2]}
      - {type: sofa, id: old, name: Old sofa, at: [7.5, 0.6], size: [2.2, 0.9, 0.8]}
      - {type: toilet, id: wc, name: Toilet, at: [8.6, 4.6], rot: 180}
`);
const server = serveEditor(() => new Map([['reuse', dir]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

async function open(size: { width: number; height: number }, language = 'en', touch = false, units = '') {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript(([l, u]) => { localStorage.setItem('home-studio:language', l!); if (u) localStorage.setItem('home-studio:units', u); }, [language, units]);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=reuse&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
try {
  const page = await open({ width: 1280, height: 860 }), ask = await answerAsks(page);
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const select = async (room: number) => { await page.evaluate((n) => { const { ed } = (window as any).studio; ed.select(null); ed.select(ed.selectionFrom({ src: `ground.rooms[${n}]` })); }, room); await settle(); };
  const labels = () => page.evaluate(() => [...document.querySelectorAll('.dim')].map((x) => x.textContent ?? '').filter((x) => /sofa|Bookcase|bed/i.test(x)));
  const card = page.locator('#fits[data-kind=layouts]'), out = () => card.innerText();
  const suggest = async (room: number) => { await select(room); await page.locator('[data-act=suggest-layouts]').click(); await card.locator('.fits-out[data-engine]').waitFor({ timeout: 60000 }); await settle(); };
  const start = await text();

  // --- the suggestions, one at a time: buttons, then arrow keys -----------------------------------------------------
  await suggest(0);
  assert.equal(await card.locator('.fits-out').getAttribute('data-engine'), 'worker');
  const first = await out();
  assert.match(first, /Layouts for Living room[\s\S]*Layout 1 of [23][\s\S]*Everything passes the checks\. Uses all 3 things[\s\S]*Grey sofa and 1 thing with it: [\d.]+ m/);
  assert.match(first, /In the way now:[\s\S]*Grey sofa is in the way of a door\.[\s\S]*Bookcase stands in front of a window\./);
  assert.match(first, /does not know which walls carry load, or the building rules/);
  assert.ok(!/ground[.:]|walls\[/.test(first), 'no internal ids');
  assert.ok((await labels()).length > 0, 'drawn on the plan');
  await card.locator('.fits-stays summary').click();
  assert.match(await out(), /Built in: Radiator/);
  await card.locator('.fits-stays summary').click();
  await page.screenshot({ path: join(shots, 'desktop-layout-1.png') });
  await card.locator('[data-act=next]').click();
  assert.match(await out(), /Layout 2 of/);
  await settle();
  await page.screenshot({ path: join(shots, 'desktop-layout-2.png') });
  await page.keyboard.press('ArrowLeft');
  assert.match(await out(), /Layout 1 of/);
  await page.keyboard.press('ArrowRight');
  assert.match(await out(), /Layout 2 of/);
  assert.equal(await text(), start, 'read only until it is used');

  // --- close: nothing left behind ---------------------------------------------------------------------------------------
  await page.keyboard.press('Escape');
  assert.equal(await card.count(), 0);
  await settle();
  assert.deepEqual(await labels(), []);
  assert.equal(await text(), start);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty), false);

  // --- kept as an alternative: the house is as it was; the alternative has the moves ----------------------------------
  await suggest(0);
  ask.answer = false;
  await card.locator('[data-act=keep]').click();
  await ask.until(1);
  assert.equal(await card.count(), 1, 'cancelling the name keeps the card');
  assert.deepEqual(await readdir(join(dir, 'house.alts')).catch(() => []), []);
  ask.answer = true; ask.text = 'Sofa moved';
  await card.locator('[data-act=keep]').click();
  await ask.until(2);
  await card.waitFor({ state: 'detached' });
  assert.equal(await text(), start);
  const kept = await readFile(join(dir, 'house.alts', 'sofa-moved.yaml'), 'utf8');
  assert.match(kept, /Grey sofa/);
  assert.ok(!kept.includes('name: Grey sofa, at: [2.9, 0.65]'), 'the alternative has the sofa moved');
  assert.equal(await readFile(house, 'utf8'), start, 'the house file is untouched');

  // --- not while an alternative is shown ---------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab=house]').click();
  const alts = page.locator('.alts');
  if (!await alts.locator('[data-act=show]').count()) await alts.locator('summary').first().click();
  await alts.locator('[data-act=show]').click();
  await page.waitForFunction(() => (window as any).studio.ed.alternative !== null);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.rooms[0]' })); });
  await settle();
  assert.equal(await page.locator('[data-act=suggest-layouts]').count(), 0);
  await page.evaluate(() => (window as any).studio.ed.leaveAlternative());
  await ready();

  // --- used: one undo step -------------------------------------------------------------------------------------------------
  await suggest(0);
  await card.locator('[data-act=use]').click();
  await ready();
  assert.equal(await card.count(), 0);
  const used = await text();
  assert.notEqual(used, start);
  assert.match(used, /# keep me/);
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal(await text(), start, 'one undo step');

  // --- one thing too many: left over by name, not dropped; nothing to move ------------------------------------------------
  await suggest(1);
  assert.match(await out(), /Uses \d of the 3 things[\s\S]*Left over: (Old sofa|Guest bed|Wardrobe)[^.]*\. It finds no place here/);
  await page.screenshot({ path: join(shots, 'desktop-left-over.png') });
  await suggest(2);
  assert.match(await out(), /There is nothing to move here\.[\s\S]*Stays where it is · 1/);
  assert.equal(await card.locator('[data-act=use]').count(), 0);

  // --- a phone, in Swedish, dark, in feet and inches ----------------------------------------------------------------------------------------------
  const phone = await open({ width: 390, height: 800 }, 'sv', true, 'ft-in');
  await phone.emulateMedia({ colorScheme: 'dark' });
  await phone.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.rooms[0]' })); });
  await phone.locator('#sheet-line').tap();
  await phone.locator('[data-act=suggest-layouts]').tap();
  await phone.locator('#fits .fits-out[data-engine]').waitFor({ timeout: 60000 });
  assert.match(await phone.locator('#fits').innerText(), /Möbleringar för Living room[\s\S]*Möblering 1 av [23][\s\S]*Allt klarar kontrollerna/);
  await phone.locator('#fits [data-act=next]').tap();
  assert.match(await phone.locator('#fits').innerText(), /Möblering 2 av/);
  assert.match(await phone.locator('#fits .fits-layout').innerText(), /\d+′|\d+″|\d+'|\d+"/);
  assert.doesNotMatch(await phone.locator('#fits .fits-layout').innerText(), /\d m\b/);
  await phone.screenshot({ path: join(shots, 'phone-layout-sv.png') });
  const seen = await phone.evaluate(() => {        // the whole room is above the card and the sheet
    const { ed } = (window as any).studio, low = Math.min(document.querySelector('#fits')!.getBoundingClientRect().top, document.querySelector('#panel')!.getBoundingClientRect().top);
    const at = ed.vp.toScreen([0, 0, 0]), box = ed.vp.el.getBoundingClientRect();
    return { bottom: at[1] + box.top, low };
  });
  assert.ok(seen.bottom <= seen.low, `the room ends at ${seen.bottom}, the card starts at ${seen.low}`);
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `page is ${wide}px wide`);

  assert.deepEqual(errors, []);
  console.log('layouts: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
