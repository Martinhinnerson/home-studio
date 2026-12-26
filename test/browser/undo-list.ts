// #583: the undo history list. Several edits and a save, back 3 and forward 2 from the list: the same text as single
// undos give, one rebuild, a new edit drops the undone steps; the keyboard, right click and hold; 1440 px in
// English and 390 px by touch in Swedish.
// bun test/browser/undo-list.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import type { Page } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'undo-list-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Steps
site:
  ground: false
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:   # keep this comment
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
      - {id: table, type: table, name: Dining table, at: [5, 4], rot: 0}
`);
const server = serveEditor(() => new Map([['steps', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(width: number, height: number, opts: { language?: string; touch?: boolean } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...(opts.touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), opts.language ?? 'en');
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + '?example=steps&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio.ed.ready);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
type Doc = { set(path: (string | number)[], v: unknown): void; remove(path: (string | number)[]): void };
const edit = async (page: Page, change: string) => {
  assert.ok(await page.evaluate((c) => (window as any).studio.ed.edit(new Function('d', c) as (d: Doc) => void), change));
  await ready(page);
};
const EDITS = [
  "d.set(['floors', 0, 'furniture', 0, 'at'], [3, 2])",
  "d.set(['floors', 0, 'furniture', 2], { id: 'chair', type: 'chair', at: [6.5, 1.5], rot: 0 })",
  "d.set(['floors', 0, 'furniture', 1, 'rot'], 90)",
  "d.set(['floors', 0, 'furniture', 1, 'at'], [5, 3])",
  "d.remove(['floors', 0, 'furniture', 0])",
];
const save = (page: Page) => page.evaluate(() => {
  const ed = (window as any).studio.ed;
  return ed.save(false, async (source: any) => ({ kind: 'written', handle: source.handle }));
});
const rows = (page: Page) => page.$$eval('#undo-list li button', (list) => list.map((b) => ({
  pos: Number((b as HTMLElement).dataset.pos), label: b.querySelector('.hl-label')!.textContent!, cls: b.className,
  name: b.textContent!, saved: !!b.querySelector('.hl-saved'), current: b.getAttribute('aria-current'), about: b.getAttribute('aria-description')!,
})));
const openList = async (page: Page) => { await page.click('#undo-list-button'); await page.waitForSelector('#undo-list:not([hidden])'); };
const hidden = (page: Page) => page.evaluate(() => document.getElementById('undo-list')!.hidden);
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).dataset.pos ?? document.activeElement!.id);
const revision = (page: Page) => page.evaluate(() => (window as any).studio.ed.revision as number);
/** The list and its rows are on the screen. */
const fits = async (page: Page) => {
  const out = await page.evaluate(() => {
    const el = document.getElementById('undo-list')!, r = el.getBoundingClientRect(), ol = el.querySelector('ol')!;
    return { left: r.left, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight, sideways: ol.scrollWidth - ol.clientWidth };
  });
  assert.ok(out.left >= 0 && out.right <= out.w && out.bottom <= out.h && out.sideways <= 0, JSON.stringify(out));
};

try {
  const page = await open(1440, 900);
  await openList(page);
  assert.equal(await page.isVisible('#undo-list ol'), false, 'nothing to list in a newly opened house');
  assert.equal(await page.textContent('#undo-list .hl-session .hl-note'), 'Nothing has been changed since the house was opened.');
  await page.keyboard.press('Escape');
  assert.equal(await focused(page), 'undo-list-button');
  const texts = [await text(page)];
  for (const [i, change] of EDITS.entries()) {
    await edit(page, change);
    texts.push(await text(page));
    if (i === 1) assert.equal(await save(page), 'written');
  }

  // --- the list: words, times, the present and the saved step ------------------------------------------------
  await openList(page);
  let list = await rows(page);
  assert.deepEqual(list.map((r) => r.label), ['Removed Blue sofa', 'Moved Dining table', 'Turned Dining table', 'Added Chair', 'Moved Blue sofa', 'House as opened']);
  assert.deepEqual(list.map((r) => r.pos), [5, 4, 3, 2, 1, 0]);
  assert.deepEqual(list.filter((r) => r.current === 'step').map((r) => r.pos), [5]);
  assert.deepEqual(list.filter((r) => r.saved).map((r) => r.pos), [2]);
  assert.match(list[0]!.name, /^Removed Blue sofa, just now, Now$/);
  assert.equal(list[2]!.about, 'Takes back 2 steps: Removed Blue sofa, Moved Dining table');
  await page.hover('#undo-list li button[data-pos="2"]');
  assert.equal(await page.textContent('#undo-list .hl-summary'), 'Takes back 3 steps: Removed Blue sofa, Moved Dining table, Turned Dining table');
  assert.equal(await focused(page), '5', 'the present step has the focus');
  await fits(page);
  await shot(page, 'list-1440');

  // --- back 3: the text of three single undos, one rebuild --------------------------------------------------
  let rev = await revision(page);
  await page.evaluate(() => { const s = (window as any).studio; s.built = 0; s.ed.on((w: string) => { if (w === 'model') s.built++; }); });
  await page.click('#undo-list li button[data-pos="2"]');
  await ready(page);
  assert.equal(await hidden(page), true);
  assert.equal(await focused(page), 'undo-list-button', 'focus goes back');
  assert.equal(await text(page), texts[2]);
  assert.equal(await revision(page), rev + 1, 'one rebuild');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => (window as any).studio.built), 1, 'one model');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty), false, 'this is what was saved');

  await openList(page);
  list = await rows(page);
  assert.deepEqual(list.filter((r) => r.cls === 'undone').map((r) => r.pos), [5, 4, 3]);
  assert.deepEqual(list.filter((r) => r.current === 'step').map((r) => r.pos), [2]);
  assert.match(list[0]!.name, /undone$/);
  await shot(page, 'undone-1440');

  // --- forward 2 -----------------------------------------------------------------------------------------------
  rev = await revision(page);
  await page.click('#undo-list li button[data-pos="4"]');
  await ready(page);
  assert.equal(await text(page), texts[4]);
  assert.equal(await revision(page), rev + 1);
  // single undos give the same texts, and nothing was lost
  for (const want of [3, 2, 1, 0]) { await page.click('#undo'); await ready(page); assert.equal(await text(page), texts[want]); }
  for (const want of [1, 2, 3, 4, 5]) { await page.click('#redo'); await ready(page); assert.equal(await text(page), texts[want]); }
  assert.ok((await text(page)).includes('# keep this comment'));

  // --- a selection of something that is gone ends valid ----------------------------------------------------------
  await openList(page);
  await page.click('#undo-list li button[data-pos="2"]');
  await ready(page);
  await page.evaluate(() => { const s = (window as any).studio; s.ed.select(s.ed.selectionFrom({ uid: 'chair' })); });
  await openList(page);
  await page.click('#undo-list li button[data-pos="0"]');
  await ready(page);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection), null);
  assert.ok(await page.isDisabled('#undo'));
  await openList(page);
  assert.equal((await rows(page)).filter((r) => r.cls === 'undone').length, 5, 'the undone steps are still there');
  await page.keyboard.press('Escape');

  // --- by keyboard --------------------------------------------------------------------------------------------
  const camera = () => page.evaluate(() => JSON.stringify((window as any).studio.vp.controls.target.toArray()));
  const still = await camera();
  await page.focus('#undo-list-button');
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), '0');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(page), '2');
  assert.equal(await page.textContent('#undo-list .hl-summary'), 'Does 2 steps again: Moved Blue sofa, Added Chair');
  await page.keyboard.press('Home');
  assert.equal(await focused(page), '5');
  await page.keyboard.press('End');
  assert.equal(await focused(page), '0');
  assert.equal(await camera(), still, 'the arrows do not move the camera');
  await page.keyboard.press('Escape');
  assert.equal(await hidden(page), true);
  assert.equal(await focused(page), 'undo-list-button');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await ready(page);
  assert.equal(await text(page), texts[2]);
  assert.equal(await focused(page), 'undo-list-button');

  // --- an edit from the middle drops the undone steps ----------------------------------------------------------
  await edit(page, "d.set(['floors', 0, 'furniture', 0, 'name'], 'Old sofa')");
  assert.ok(await page.isDisabled('#redo'));
  await openList(page);
  assert.deepEqual((await rows(page)).map((r) => r.label), ['Renamed Old sofa', 'Added Chair', 'Moved Blue sofa', 'House as opened']);
  // Ctrl+Z with the list open: it follows
  await page.keyboard.press('Control+z');
  await ready(page);
  assert.deepEqual((await rows(page)).filter((r) => r.current).map((r) => r.pos), [2]);
  await page.mouse.click(700, 500);
  assert.equal(await hidden(page), true, 'a press outside closes it');

  // --- right click and hold on Undo and Redo --------------------------------------------------------------------
  const before = await text(page);
  await page.click('#undo', { button: 'right' });
  assert.equal(await hidden(page), false);
  await page.keyboard.press('Escape');
  assert.equal(await focused(page), 'undo');
  await page.click('#redo', { button: 'right' });
  assert.equal(await hidden(page), false);
  await page.keyboard.press('Escape');
  await page.hover('#undo');
  await page.mouse.down();
  await page.waitForSelector('#undo-list:not([hidden])');
  await page.mouse.up();
  assert.equal(await text(page), before, 'a hold does not undo');
  await page.keyboard.press('Escape');
  await page.click('#undo');
  await ready(page);
  assert.equal(await text(page), texts[1], 'and a click still does');
  await page.context().close();

  // --- a phone, in Swedish --------------------------------------------------------------------------------------
  const phone = await open(390, 780, { language: 'sv', touch: true });
  for (let i = 0; i < 14; i++) await edit(phone, `d.set(['floors', 0, 'furniture', 0, 'at'], [${2 + (i + 1) * 0.1}, 2])`);
  await edit(phone, EDITS[1]!);
  await shot(phone, 'toolbar-390-sv');
  // no room for History beside 40 px buttons (#219; it is in the File menu, #757): a finger held on Undo opens it too, and takes nothing back
  assert.equal(await phone.locator('#undo-list-button').isVisible(), false);
  const cdp = await phone.context().newCDPSession(phone);
  const hold = async () => {
    const b = (await phone.locator('#undo').boundingBox())!, was = await text(phone);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] });
    await phone.waitForSelector('#undo-list:not([hidden])');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await text(phone), was, 'a held finger does not undo');
  };
  await hold();
  await phone.waitForSelector('#undo-list:not([hidden])');
  list = await rows(phone);
  assert.equal(list[0]!.label, 'Lade till Stol');
  assert.equal(list[1]!.label, 'Flyttade Blue sofa');
  await fits(phone);
  await shot(phone, 'list-390-sv');
  await phone.tap('#undo-list li button[data-pos="12"]');
  await ready(phone);
  await hold();
  assert.equal((await rows(phone)).filter((r) => r.cls === 'undone').length, 3);
  await fits(phone);
  await shot(phone, 'undone-390-sv');
  await phone.context().close();

  assert.deepEqual(errors, []);
  console.log('ok undo-list');
} finally {
  await browser.close();
  server.stop(true);
}
