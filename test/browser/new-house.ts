// #425: New house opens a dialog. The empty house is one click and as before; a template takes a few answers, draws
// them as they change and opens the house; a bad value is said beside its field; Cancel and unsaved changes keep the
// open house; keyboard and phone width work.
// bun test/browser/new-house.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map());
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const DIALOG = '.new-house-dialog';
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio.ed.ready);
const raw = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw ?? {});
const closed = (page: Page) => page.waitForSelector(DIALOG, { state: 'detached' });
const picture = (page: Page) => page.locator(`${DIALOG} img`).getAttribute('src');
const changed = (page: Page, before: string | null) => page.waitForFunction((src) => document.querySelector('.new-house-dialog img')!.getAttribute('src') !== src, before);
/** The outer size of the lowest floor, from its walls. */
const size = (house: any) => {
  const floor = house.floors.find((f: any) => f.id === 'ground') ?? house.floors[0];
  const points = floor.walls.flatMap((w: any) => [w.from, w.to]);
  return [0, 1].map((i) => Math.max(...points.map((p: any) => p[i])) - Math.min(...points.map((p: any) => p[i])));
};
const start = async (page: Page) => {
  await page.goto(String(server.url));
  await page.locator('#start-lesson').waitFor();
};
const fromMenu = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#menu-new');
  await page.waitForSelector(`${DIALOG}[open]`);
};
const card = (page: Page, name: string) => page.locator(`${DIALOG} .nh-card`).filter({ has: page.getByText(name, { exact: true }) }).click();

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => errors.push(e.message));
  const ask = await answerAsks(page, false);
  await start(page);

  // Cancel and Escape open nothing
  await page.click('#new-house');
  await page.waitForSelector(`${DIALOG}[open]`);
  assert.equal(await page.getByRole('dialog', { name: 'New house' }).count(), 1);
  assert.equal(await page.locator(`${DIALOG} [name=template]:checked`).inputValue(), 'empty-house');
  await shot(page, '01-empty');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await closed(page);
  await page.click('#new-house');
  await page.keyboard.press('Escape');
  await closed(page);
  assert.equal((await raw(page)).floors, undefined);

  // the empty house: one click more, the same house as before
  await page.click('#new-house');
  await page.getByRole('button', { name: 'Create' }).click();
  await closed(page);
  await ready(page);
  const empty = await raw(page);
  assert.equal(empty.house, 'New house');
  assert.deepEqual(empty.site.plot, [-12, -10, 12, 10]);
  assert.equal(empty.floors.length, 1);
  assert.equal(empty.floors[0].walls, undefined);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty), false);

  // a house from a template is unsaved work: its draft survives a reload without one edit
  {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await answerAsks(p);
    await p.goto(page.url());
    await p.click('#new-house');
    await p.locator('.nh-card input[value=cottage]').check();
    await p.fill('.new-house-dialog [name=name]', 'Kept cottage');
    await p.getByRole('button', { name: 'Create' }).click();
    await closed(p);
    await ready(p);
    assert.equal(await p.evaluate(() => (window as any).studio.ed.dirty), true);
    await p.evaluate(() => (window as any).studio.ed.drafts.flush());
    await p.goto(p.url().split('?')[0]!);
    await p.waitForFunction(() => /Kept cottage|unsaved/i.test(document.body.innerText) && !!document.querySelector('#new-house'));
    const found = await p.evaluate(() => new Promise<string>((done) => {
      const open = indexedDB.open('home-studio');
      open.onsuccess = () => { const db = open.result, all: Promise<unknown>[] = [...db.objectStoreNames].map((n) => new Promise((ok) => { const r = db.transaction(n).objectStore(n).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); })); void Promise.all(all).then((v) => done(JSON.stringify(v))); };
    }));
    assert.match(found, /Kept cottage/, 'the draft is kept');
    await p.context().close();
  }

  // keyboard: focus on the chosen card, arrows choose another, Enter creates; focus returns to File on Escape
  await fromMenu(page);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement).value), 'empty-house');
  await page.keyboard.press('Escape');
  await closed(page);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'file-button');
  await fromMenu(page);
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator(`${DIALOG} [name=template]:checked`).inputValue(), 'villa');
  await page.keyboard.press('Enter');
  await closed(page);
  await ready(page);
  assert.deepEqual(size(await raw(page)), [14, 9]);

  // a template with other answers: the picture and notes follow, and the house is that size
  await fromMenu(page);
  await page.locator(`${DIALOG} [name=name]`).fill('Test: "house" #1');
  await card(page, 'Two-storey house');
  let before = await picture(page);
  await page.locator(`${DIALOG} [name=width]`).fill('12,5 m');
  await changed(page, before);
  before = await picture(page);
  await page.locator(`${DIALOG} [name=depth]`).fill('900 cm');
  await changed(page, before);
  before = await picture(page);
  await page.locator(`${DIALOG} [name=roof]`).selectOption('flat');
  assert.equal(await page.locator(`${DIALOG} [name=pitch]`).isDisabled(), true);
  await page.getByRole('button', { name: 'Upper floor' }).click();
  await changed(page, before);
  await shot(page, '02-two-storey');
  before = await picture(page);
  await page.getByRole('button', { name: 'Plot', exact: true }).click();
  await changed(page, before);
  await shot(page, '03-plot');
  // answers are kept while looking at another template
  await card(page, 'Cottage');
  await card(page, 'Two-storey house');
  assert.equal(await page.locator(`${DIALOG} [name=width]`).inputValue(), '12,5 m');
  await page.locator(`${DIALOG} [name=bedrooms]`).fill('8');
  await page.waitForFunction(() => /bedrooms? fits?, not 8/.test(document.querySelector('.new-house-dialog .nh-notes')!.textContent!));
  await shot(page, '04-notes');

  // bad values: said beside the field, and Create does nothing but go there
  for (const [value, message] of [['60', /At most 24 m/], ['2', /At least 6 m/], ['wide', /"wide" is not a number/]] as const) {
    await page.locator(`${DIALOG} [name=width]`).fill(value);
    await page.getByRole('button', { name: 'Create' }).click();
    assert.match((await page.locator(`${DIALOG} .ctl-error:not(:empty)`).textContent())!, message);
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement).name), 'width');
    assert.equal(await page.locator(DIALOG).count(), 1);
  }
  await page.locator(`${DIALOG} [name=storeys]`).fill('1.5');
  await page.waitForFunction(() => document.querySelector('.new-house-dialog [name=storeys]')!.getAttribute('aria-invalid'));
  await shot(page, '05-bad-value');
  await page.locator(`${DIALOG} [name=storeys]`).fill('2');
  await page.locator(`${DIALOG} [name=width]`).fill('12,5');
  await page.locator(`${DIALOG} [name=bedrooms]`).fill('3');
  ask.answer = true;
  await page.getByRole('button', { name: 'Create' }).click();
  await closed(page);
  await ready(page);
  const made = await raw(page);
  assert.equal(made.house, 'Test: "house" #1');
  assert.deepEqual(size(made), [12.5, 9]);
  assert.equal(made.floors.filter((f: any) => f.kind !== 'roof').length, 2, 'two storeys (roofs sit on their own roof level, #469)');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.error ?? null), null);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.house.floors.filter((f: any) => f.kind !== 'roof').length), 2);
  assert.equal(ask.asked.length, 1, 'the open template house was unsaved');
  ask.asked.length = 0;
  ask.answer = false;

  // unsaved changes: asked when the house is to be replaced; saying no keeps it and the dialog
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Mine')));
  await fromMenu(page);
  assert.equal(ask.asked.length, 0);
  await page.getByRole('button', { name: 'Create' }).click();
  await ask.until(1);
  assert.equal(ask.asked.length, 1);
  assert.equal(await page.locator(DIALOG).count(), 1);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await closed(page);
  assert.equal((await raw(page)).house, 'Mine');
  ask.answer = true;
  await fromMenu(page);
  await card(page, 'Empty plot');
  await shot(page, '06-empty-plot');
  await page.getByRole('button', { name: 'Create' }).click();
  await closed(page);
  await ready(page);
  assert.equal(ask.asked.length, 2);
  assert.equal((await raw(page)).house, 'New house');

  // the small cottage (#696): its plan, and the area limit said in words
  await page.setViewportSize({ width: 1440, height: 900 });
  await fromMenu(page);
  await card(page, 'Small cottage');
  await shot(page, '10-small-cottage-1440');
  await page.locator(`${DIALOG} [name=width]`).fill('8');
  await page.locator(`${DIALOG} [name=depth]`).fill('8');
  await page.waitForFunction(() => /at most 40/.test(document.querySelector('.new-house-dialog form > [role=alert]')!.textContent!));
  await shot(page, '11-small-cottage-too-big-1440');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await closed(page);

  // a phone: one column, nothing wider than the screen, Create always in reach
  await page.setViewportSize({ width: 390, height: 740 });
  await start(page);
  await page.click('#new-house');
  await page.waitForSelector(`${DIALOG}[open]`);
  await shot(page, '07-phone-empty');
  await card(page, 'Small cottage');
  await shot(page, '12-phone-small-cottage');
  await card(page, 'Hillside house');
  const fits = () => page.evaluate(() => {
    const d = document.querySelector('.new-house-dialog')!, body = d.querySelector('.nh-body')!;
    const b = d.getBoundingClientRect(), go = d.querySelector('[type=submit]')!.getBoundingClientRect();
    return b.left >= 0 && b.right <= innerWidth && body.scrollWidth <= body.clientWidth && go.bottom <= innerHeight;
  });
  assert.equal(await fits(), true);
  await shot(page, '08-phone-hillside');
  await page.locator(`${DIALOG} .nh-picture`).scrollIntoViewIfNeeded();
  await shot(page, '09-phone-picture');
  await page.getByRole('button', { name: 'Create' }).click();
  await closed(page);
  await ready(page);
  assert.deepEqual(size(await raw(page)), [11, 8]);

  // Swedish (#710): the preview's tabs and the house's own names are Swedish, the ids and keys as in English
  for (const [width, height] of [[1280, 800], [390, 740]] as const) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
    const sv = await context.newPage();
    sv.on('pageerror', (e) => errors.push(e.message));
    await answerAsks(sv);
    await start(sv);
    await sv.click('#new-house');
    await card(sv, 'Liten stuga');
    assert.deepEqual(await sv.locator(`${DIALOG} .nh-tabs button`).allTextContents(), ['Bottenvåning', 'Tomt']);
    await sv.locator(`${DIALOG} .nh-picture`).scrollIntoViewIfNeeded();
    await shot(sv, `13-swedish-dialog-${width}`);
    await sv.getByRole('button', { name: 'Skapa' }).click();
    await closed(sv);
    await ready(sv);
    const house = await raw(sv);
    assert.equal(house.floors[0].name, 'Bottenvåning');
    assert.deepEqual(house.floors[0].rooms.map((r: any) => [r.key, r.name]), [['room', 'Stugrum'], ['bath', 'Badrum']]);
    await shot(sv, `14-swedish-house-${width}`);
    await context.close();
  }

  // the 1½-storey house (#891): both floors and the plot drawn, in Swedish on a dark phone, and the house it opens
  for (const [width, height, scheme] of [[1280, 800, 'light'], [390, 740, 'dark']] as const) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
    await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
    const sv = await context.newPage();
    sv.on('pageerror', (e) => errors.push(e.message));
    await answerAsks(sv);
    await start(sv);
    await sv.click('#new-house');
    await card(sv, '1½-planshus');
    const tabs = sv.locator(`${DIALOG} .nh-tabs button`);
    assert.equal(await tabs.count(), 3);
    await shot(sv, `15-half-storey-dialog-${width}`);
    const before = await picture(sv);
    await tabs.nth(1).click();
    await changed(sv, before);
    await sv.locator(`${DIALOG} .nh-picture`).scrollIntoViewIfNeeded();
    await shot(sv, `16-half-storey-upper-${width}`);
    await sv.getByRole('button', { name: 'Skapa' }).click();
    await closed(sv);
    await ready(sv);
    const house = await raw(sv);
    assert.deepEqual(house.floors.filter((f: any) => f.kind !== 'roof').map((f: any) => f.rooms.length), [6, 5]);
    assert.equal(await sv.evaluate(() => (window as any).studio.ed.error ?? null), null);
    await shot(sv, `17-half-storey-house-${width}`);
    await context.close();
  }

  assert.deepEqual(errors, []);
  console.log('new-house: ok');
} finally {
  await browser.close();
  server.stop(true);
}
