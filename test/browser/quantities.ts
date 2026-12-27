// Quantities (House tab ▸ This house, #795): the list by room and the shopping list, what a row selects, how it follows
// an edit and an alternative, copy and CSV, search, Swedish and a phone.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { chromium, serveEditor } from './guard.ts';

const house = (prices: boolean) => `house: Quantities
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 4]}
      - {from: [8, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
      - {from: [4, 0], to: [4, 4]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 4, 4]], floor: wood_floor} # keep
      - {key: study, name: Study, rects: [[4, 0, 8, 4]], floor: floor_tiles}
    furniture:
      - {id: sofa1, type: sofa, at: [1.5, 1]}
      - {id: c1, type: chair, at: [2.5, 2.5]}
      - {id: c2, type: chair, at: [3.2, 2.5]}
      - {id: c3, type: chair, at: [6, 2]}
${prices ? `prices:
  currency: SEK
  coverage: 8
  materials:
    wood_floor: {price: 320, waste: 10, pack: 2.2}
    wall: {name: Wall paint, price: 140, unit: l, pack: 3}
  items:
    chair: {price: 600}
` : ''}`;
const dirs = Object.fromEntries([true, false].map((p) => {
  const dir = mkdtempSync(join(tmpdir(), 'quantities-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'house.yaml'), house(p));
  return [p ? 'priced' : 'plain', dir];
}));
const server = serveEditor(() => new Map(Object.entries(dirs)));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const shots = process.env.SHOTS;
const errors: string[] = [];
const panel = '#quantities-panel';

async function open(example: string, width: number, language = 'en', units = 'm'): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 800 }, hasTouch: width < 500, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([l, u]) => { localStorage.setItem('home-studio:language', l!); localStorage.setItem('home-studio:units', u!); }, [language, units]);
  await page.goto(`${server.url}?example=${example}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.house && (window as any).studio.ed.ready && document.querySelector('#properties .this-house'));
  return page;
}
const press = async (page: Page, sel: string) => { await page.click('#panel-tabs [data-tab=house]'); await page.click(sel); };
const text = (page: Page) => page.locator(`${panel} .q-body`).innerText();
const has = (page: Page, s: string) => page.waitForFunction((s) => document.querySelector('#quantities-panel .q-body')?.textContent?.includes(s), s);
const selected = (page: Page) => page.evaluate(() => { const ed = (window as any).studio.ed; return ed.selected.map((s: any) => s.uid ?? s.src); });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

try {
  // --- without prices ---------------------------------------------------------------------------------------------
  const page = await open('plain', 1440);
  await press(page, '#menu-quantities');
  await page.waitForSelector(panel);
  assert.equal(await page.locator(`${panel} .q-note`).first().innerText(), 'This house has no prices, so only quantities are shown.');
  assert.equal(await page.locator(`${panel} .q-section .q-cost:not(:empty)`).count(), 0);
  assert.match(await text(page), /Living room[\s\S]*Floor: Wood floor[\s\S]*Chair\s+2 pcs[\s\S]*Study[\s\S]*Total/);
  await shot(page, 'plain-1440');

  // --- a row selects what it counts; the list stays ---------------------------------------------------------------
  await page.click(`${panel} button.q-room >> text=Study`);
  assert.deepEqual(await selected(page), ['main.rooms[1]']);
  await page.locator(`${panel} button.q-row`, { hasText: 'Chair' }).first().click();
  assert.deepEqual(await selected(page), ['c1', 'c2']);
  assert.equal(await page.locator(panel).count(), 1);

  // --- it follows an edit, and undo -------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 1, 'name'], 'Office')));
  await has(page, 'Office');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await has(page, 'Study');

  // --- the room filter starts at the selected room ----------------------------------------------------------------
  await page.click(`${panel} [data-act=close]`);
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom({ src: 'main.rooms[1]' })); });
  await press(page, '#menu-quantities');
  assert.equal(await page.locator(`${panel} select`).inputValue(), 'main/study');
  assert.equal(await page.locator(`${panel} .q-section`).count(), 1);
  await page.selectOption(`${panel} select`, '');
  assert.equal(await page.locator(`${panel} .q-section`).count(), 2);

  // --- an alternative: the list is for what is on screen ----------------------------------------------------------
  await page.evaluate(() => { const ed = (window as any).studio.ed; void ed.showAlternative('Bigger study', ed.doc.toString().replace('name: Study', 'name: Library')); });
  await has(page, 'Library');
  assert.equal(await page.locator(`${panel} .q-what`).innerText(), 'Alternative shown: Bigger study');
  assert.equal(await page.locator(`${panel} button[data-pick]`).count(), 0);
  await page.evaluate(() => (window as any).studio.ed.leaveAlternative());
  await has(page, 'Study');
  assert.equal(await page.locator(`${panel} .q-what`).innerText(), '');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(panel).count(), 0);
  await page.context().close();

  // --- with prices, the shopping list, CSV and copy ---------------------------------------------------------------
  const p = await open('priced', 1440);
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await press(p, '#menu-quantities');
  await has(p, 'SEK');
  await shot(p, 'rooms-1440');
  await p.click(`${panel} [data-act=part-shopping]`);
  assert.equal(await p.locator(`${panel} select`).isVisible(), false);
  assert.match(await text(p), /Floor: Wood floor\s+17\.6 m²\s+need 16\.56 m², 8 × 2\.2 m²[\s\S]*Chair\s+3 pcs[\s\S]*Sofa\s+1 pcs[\s\S]*no price[\s\S]*Wall: Wall paint\s+21 l[\s\S]*Total\s+[\d.]+ SEK/);
  await shot(p, 'shopping-1440');
  const [download] = await Promise.all([p.waitForEvent('download'), p.click(`${panel} [data-act=csv]`)]);
  assert.equal(download.suggestedFilename(), 'quantities-shopping.csv');
  const csv = readFileSync(await download.path(), 'utf8');
  assert.match(csv, /^source,kind,ref,name,need,unit,pack,packs,buy,price,cost,rooms\nbase,/);
  await p.click(`${panel} [data-act=copy]`);
  await p.waitForFunction(async () => (await navigator.clipboard.readText()).includes('Wall paint'));
  await p.locator(`${panel} button.q-row`, { hasText: 'Chair' }).click();
  assert.deepEqual(await selected(p), ['c1', 'c2', 'c3']);
  assert.equal(await p.evaluate(() => (window as any).studio.ed.doc.toString().includes('# keep') && !(window as any).studio.ed.history.canUndo), true, 'nothing in the house changed');
  await p.context().close();

  // --- search, in Swedish -----------------------------------------------------------------------------------------
  for (const [word, part] of [['hur mycket färg', 'part-rooms'], ['inköpslista', 'part-shopping']] as const) {
    const s = await open('priced', 1440, 'sv');
    await s.keyboard.press('Control+k');
    await s.locator('#find-input').fill(word);
    const row = s.locator('#find .cmd-row[data-command]').first();
    await row.waitFor();
    assert.equal(await row.getAttribute('data-command'), part === 'part-rooms' ? 'menu-quantities' : 'shopping-list', word);
    await row.click();
    await s.waitForSelector(panel);
    assert.equal(await s.locator(`${panel} [aria-pressed=true]`).getAttribute('data-act'), part, word);
    assert.match(await s.locator(`${panel} h2`).innerText(), /Mängder/);
    if (part === 'part-shopping') await shot(s, 'shopping-1440-sv');
    await s.context().close();
  }

  // --- the editor's display units ----------------------------------------------------------------------------------
  const feet = await open('plain', 1440, 'en', 'ft');
  await press(feet, '#menu-quantities');
  await has(feet, 'ft²');
  assert.doesNotMatch(await text(feet), /m²/);
  await feet.click(`${panel} [data-act=part-shopping]`);
  await has(feet, 'ft²');
  await feet.context().close();

  const words = await open('priced', 1440);
  await words.keyboard.press('Control+k');
  for (const [word, id] of [['shopping list', 'shopping-list'], ['how much paint', 'menu-quantities'], ['floor area', 'menu-quantities'], ['mängder', 'menu-quantities']]) {
    await words.locator('#find-input').fill(word!);
    await words.waitForFunction((id) => document.querySelector('#find .cmd-row[data-command]')?.getAttribute('data-command') === id, id);
  }
  await words.context().close();

  // --- a phone ----------------------------------------------------------------------------------------------------
  const phone = await open('priced', 390, 'sv');
  await press(phone, '#menu-quantities');
  await has(phone, 'SEK');
  for (const part of ['rooms', 'shopping']) {
    await phone.tap(`${panel} [data-act=part-${part}]`);
    const at = await phone.locator(panel).evaluate((e) => { const r = e.getBoundingClientRect(), b = e.querySelector('.q-body')!; return { on: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight + 0.5, sideways: b.scrollWidth - b.clientWidth, low: Math.min(...[...e.querySelectorAll<HTMLElement>('button, select')].filter((x) => x.offsetWidth).map((x) => x.offsetHeight)) >= 40 }; });
    assert.deepEqual(at, { on: true, sideways: 0, low: true }, part);
    await shot(phone, `${part}-390-sv`);
  }
  await phone.tap(`${panel} [data-act=close]`);
  assert.equal(await phone.locator(panel).count(), 0);
  await phone.context().close();

  assert.deepEqual(errors, []);
  console.log('ok quantities');
} finally {
  await browser.close();
  server.stop(true);
}
