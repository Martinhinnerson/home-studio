// The editor in Swedish (#405): choose it in Settings, the page reloads, a room by dimensions is added with
// Swedish words in the tools, the panel and the lesson, and switching back gives the same YAML as English. Then a
// first visit with a Swedish browser (#701), the words for types (#706), a room without Home Assistant (#707) and a file
// that cannot be opened (#703).
// SHOTS=<dir> saves screenshots.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const shots = process.env.SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const text = async (page: Page, sel: string) => (await page.locator(sel).first().textContent())!.trim();
/** Tool buttons whose label or key does not fit inside them. */
const cut = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tools button, #tools button .txt, #views button, #toolbar button')]
  .filter((b) => b.offsetParent && (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1))
  .map((b) => `${b.closest('button')!.id || b.closest('button')!.dataset.tool || b.closest('button')!.dataset.view}: ${b.textContent!.trim()}`));

async function language(page: Page, lang: 'en' | 'sv'): Promise<void> {
  await page.locator('#settings-button').click();
  const reloaded = page.waitForEvent('load');
  await page.locator('#language-choice').selectOption(lang);
  await reloaded;
  await page.waitForFunction(() => (window as any).studio);
}
async function addRoom(page: Page): Promise<string> {
  await page.locator('#new-house').click();
  await page.locator('.new-house-dialog [type=submit]').click();
  await ready(page);
  await page.locator('#first-room button').click();
  await page.locator('#room-size-name').fill('Studio');
  await page.locator('#room-size-width').fill('4,2');
  await page.locator('#room-size-dialog button[type=submit]').click();
  await ready(page);
  return yaml(page);
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await answerAsks(page);
  await page.goto(String(server.url));
  await page.locator('#start-lesson').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  const english = await addRoom(page);
  await page.goto(String(server.url));
  await page.locator('#start-lesson').waitFor();

  await language(page, 'sv');
  assert.equal(await page.locator('html').getAttribute('lang'), 'sv');
  assert.equal(await text(page, '#empty h2'), 'Börja med ett hus');
  assert.equal(await text(page, '#new-house'), 'Nytt hus');
  await shot(page, '01-start');
  const swedish = await addRoom(page);
  const noIds = (yaml: string) => yaml.replace(/, id: [a-z]-\w+/g, '');      // made from the file's text, so the names change them
  assert.equal(noIds(swedish), noIds(english).replace('house: New house', 'house: Nytt hus').replace('name: Ground floor', 'name: Bottenvåning'),
    'only the names a new house starts with differ');
  assert.equal(await text(page, '#tools [data-tool=walls] .txt'), 'Väggar');
  assert.equal(await text(page, '#panel-tabs [data-tab=properties]'), 'Egenskaper');
  await page.evaluate(() => (window as any).studio.setView('plan'));
  assert.match((await page.locator('#properties').textContent())!, /Ytskikt[\s\S]*Golv/);
  await page.waitForTimeout(600);
  assert.deepEqual(await cut(page), [], 'no label is cut off at 1280 px');
  await shot(page, '02-plan-room');
  await page.locator('#tools [data-tool=rooms]').click();
  assert.match(await text(page, '#tool-options'), /Rum[\s\S]*Med mått…/);
  await shot(page, '03-rooms-tool');
  await page.locator('#views [data-view=floor]').click();
  await page.waitForTimeout(1200);
  await shot(page, '04-3d');
  await page.locator('#render-button').click();
  await page.waitForFunction(() => document.querySelector<HTMLElement>('.render-msg')?.offsetParent === null || !document.querySelector('.render-msg')?.textContent);
  await page.waitForTimeout(1500);
  assert.match((await page.locator('.render-panel').textContent())!, /Sol och tid[\s\S]*Väder/);
  await shot(page, '05-render');
  await page.keyboard.press('Escape');

  await page.locator('#help-button').click();
  await shot(page, '06-shortcuts');
  await page.locator('#help-lesson').click();
  await ready(page);
  await page.locator('#lesson').waitFor();
  assert.equal(await text(page, '#lesson li[data-step=room] b'), 'Lägg till ett rum');
  await page.locator('#lesson-show').click();
  assert.equal(await text(page, '#room-size-title'), 'Lägg till rum med mått');
  await shot(page, '07-lesson-dialog');
  await page.keyboard.press('Escape');
  await shot(page, '08-lesson');

  await language(page, 'en');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await text(page, '#tools [data-tool=walls] .txt'), 'Walls');
  // the lesson and Render above leave their own marks in the browser (the camera among them); only the language matters here
  await page.evaluate(() => { const l = localStorage.getItem('home-studio:language')!; localStorage.clear(); localStorage.setItem('home-studio:language', l); });
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-lesson').waitFor();
  assert.equal(await addRoom(page), english);
  assert.deepEqual(errors, []);
  await context.close();

  // a phone: the longer words still fit
  const small = await browser.newContext({ viewport: { width: 375, height: 760 }, hasTouch: true });
  await small.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const phone = await small.newPage();
  await phone.goto(String(server.url));
  await phone.locator('#start-lesson').waitFor();
  await shot(phone, '09-start-phone');
  await addRoom(phone);
  assert.deepEqual(await cut(phone), [], 'no label is cut off at 375 px');
  await shot(phone, '10-room-phone');
  // #701: a Swedish browser starts in Swedish with nothing stored, and nothing is stored until the person chooses
  const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'sv-SE' });
  const first = await fresh.newPage();
  const stored = () => first.evaluate(() => localStorage.getItem('home-studio:language'));
  await first.goto(String(server.url));
  await first.locator('#start-lesson').waitFor();
  assert.equal(await first.locator('html').getAttribute('lang'), 'sv');
  assert.equal(await text(first, '#new-house'), 'Nytt hus');
  assert.equal(await stored(), null);
  await shot(first, '11-first-visit');
  await first.goto(String(server.url) + '?example=workshop&view=plan');
  await ready(first);
  const choose = (ref: Record<string, unknown>) => first.evaluate((r) => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom(r)); }, ref);
  // #706: the file's `type: box` reads as a word; #707: no Home Assistant, so the room says nothing about its area
  await choose({ uid: await first.evaluate(() => (window as any).studio.ed.house.floors[0].furniture[0].uid) });
  assert.match((await first.locator('#properties').textContent())!, /Typ\s*Låda/);
  await shot(first, '12-item');
  await choose({ src: 'main.rooms[0]' });
  await first.locator('.room-details').waitFor();
  assert.doesNotMatch(await text(first, '.room-details'), /Home Assistant/);
  assert.equal(await first.locator('#properties input[placeholder="områdes-id"]').count(), 1, 'the area field is still there');
  await shot(first, '13-room');
  // #703: a file that cannot be opened is said in Swedish, stays until closed and keeps the technical line small
  await first.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['just words'], 'ritning.lhzd'));
    document.querySelector('#viewport')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  const told = first.locator('dialog[data-file-problem]');
  await told.waitFor();
  await first.waitForTimeout(4000);                  // longer than a toast stays
  assert.match((await told.textContent())!, /Filen öppnades inte[\s\S]*ritning\.lhzd: Det här är inget Live Home 3D-projekt[\s\S]*spara den igen/);
  assert.match((await told.locator('p.detail').textContent())!, /zip/);
  await shot(first, '14-file-refused');
  await first.setViewportSize({ width: 390, height: 844 });
  await shot(first, '15-file-refused-phone');
  await told.locator('[data-ask=cancel]').click();
  await first.setViewportSize({ width: 1440, height: 900 });
  // the stored choice wins over the browser's language
  await language(first, 'en');
  assert.equal(await stored(), 'en');
  assert.equal(await first.locator('html').getAttribute('lang'), 'en');
  await first.reload();
  await first.waitForFunction(() => (window as any).studio);
  assert.equal(await first.locator('html').getAttribute('lang'), 'en');
  await fresh.close();
  console.log('swedish: ok');
} finally {
  await browser.close();
  server.stop(true);
}
