// #342 and #338: pinning furniture and models (keyboard, order, reload, a missing model, placing) and the trail under
// the inspector's title (floor > room > table > lamp, floor > wall > door, hidden ancestors, look back). At 1280 px in
// English and 390 px in Swedish. bun test/browser/pins-trail.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import type { Page } from './guard.ts';

deadline(200000);
const dir = await mkdtemp(join(tmpdir(), 'pins-trail-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Pins
site:
  ground: false
material_favourites: [no_such_material]
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: table, type: table, name: Dining table, at: [2, 4], rot: 0}
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 1.5], rot: 0}
    lamps:
      - {id: lamp, kind: table, name: Reading lamp, at: [2, 4], z: 0.75}
`);
const server = serveEditor(() => new Map([['pins', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(width: number, height: number, language = 'en') {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + '?example=pins&view=plan');
  await ready(page);
  return page;
}
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const select = (page: Page, ...refs: string[]) => page.evaluate((refs) => {
  const ed = (window as any).studio.ed;
  const sels = refs.map((r) => ed.selectionFrom(r.includes('.') ? { src: r } : { uid: r }));
  ed.select(sels[0], sels.slice(1));
}, refs);
const selected = (page: Page) => page.evaluate(() => { const s = (window as any).studio.ed.selection; return s ? String(s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src)) : null; });
const hovered = (page: Page) => page.evaluate(() => { const s = (window as any).studio.ed.hovered; return s ? String(s.uid ?? s.src) : null; });
const crumbs = (page: Page) => page.locator('#properties .trail li').allInnerTexts();
const crumb = (page: Page, name: string) => page.locator('#properties .trail button', { hasText: name });
const pinnedKeys = (page: Page) => page.locator('.library .pinned-grid [data-pinned], .library .pinned-grid [data-missing]')
  .evaluateAll((l) => l.map((b) => (b as HTMLElement).dataset.pinned ?? (b as HTMLElement).dataset.missing!));
const star = (page: Page, key: string) => page.locator(`.library .grid:not(.pinned-grid) [data-pin="${key}"]`).first();
const furniture = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture as any[]);
const fits = async (page: Page) => assert.equal(await page.evaluate(() => { const p = document.getElementById('panel-body')!; return p.scrollWidth <= p.clientWidth + 1; }), true, 'no sideways scroll in the panel');
async function placeAt(page: Page, x: number, y: number) {
  const p = await page.evaluate(([px, py]) => { const vp = (window as any).studio.vp, [sx, sy] = vp.toScreen([px, py, vp.floorZ()]), r = vp.el.getBoundingClientRect(); return [r.left + sx, r.top + sy]; }, [x, y]);
  await page.mouse.click(p[0]!, p[1]!);
  await ready(page);
}

try {
  // ---- pins, 1280 px ----------------------------------------------------------------------------------------
  const page = await open(1280, 800);
  await page.click('#panel-tabs [data-tab=furniture]');
  assert.equal(await page.locator('.library .pinned-grid').count(), 0, 'no Pinned section before anything is pinned');
  const sofa = star(page, 'sofa||');
  assert.equal(await sofa.getAttribute('aria-pressed'), 'false');
  assert.ok(await sofa.getAttribute('title'));
  // by keyboard: the star keeps the focus
  await sofa.focus();
  await page.keyboard.press('Enter');
  assert.equal(await sofa.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => [document.activeElement?.getAttribute('data-pin'), !!document.activeElement?.closest('.pinned-grid')]), ['sofa||', false]);
  await star(page, 'box|lib:cabinet-blue|').click();
  assert.deepEqual(await pinnedKeys(page), ['sofa||', 'box|lib:cabinet-blue|']);
  assert.equal(await page.locator('.library .lib-h h4').first().innerText().then((x) => x.toUpperCase()), 'PINNED');
  await shot(page, '1-pinned-1280');

  // a pinned card places like any card; it is also "Recently placed", above which Pinned stays
  await page.click('.library .pinned-grid [data-pinned="box|lib:cabinet-blue|"]');
  await placeAt(page, 4, 1);
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture.some((f: any) => f.model === 'lib:cabinet-blue'));
  const cab = (await furniture(page)).find((f) => f.model === 'lib:cabinet-blue');
  assert.equal(cab.size.length, 3, 'placed with the model size');
  await page.keyboard.press('Escape');
  await page.click('#panel-tabs [data-tab=furniture]');
  const titles = (await page.locator('.library .lib-h h4').allInnerTexts()).map((x) => x.toUpperCase());
  assert.ok(titles.indexOf('PINNED') === 0 && titles.indexOf('RECENTLY PLACED') > 0, titles.join(', '));
  assert.equal(await page.locator(`.library [data-recent^="box|lib:cabinet-blue"]`).locator('..').locator('.star').getAttribute('aria-pressed'), 'true', 'the recent card is pinned too');

  // reload: kept; a model that is gone is shown, never dropped, until removed; broken text is ignored
  await page.evaluate(() => {
    const k = 'home-studio:pinned-furniture';
    localStorage.setItem(k, JSON.stringify([...JSON.parse(localStorage.getItem(k)!), { type: 'box', model: 'lib:no-such', name: 'Old cabinet' }, 7]));
  });
  await page.reload();
  await ready(page);
  await page.click('#panel-tabs [data-tab=furniture]');
  assert.deepEqual(await pinnedKeys(page), ['sofa||', 'box|lib:cabinet-blue|', 'box|lib:no-such|']);
  const gone = page.locator('.library [data-missing]');
  assert.match(await gone.innerText(), /Missing[\s\S]*Old cabinet/);
  await gone.scrollIntoViewIfNeeded();
  await shot(page, '2-missing-1280');
  await gone.locator('button').focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await pinnedKeys(page), ['sofa||', 'box|lib:cabinet-blue|']);
  // unpin from the Pinned section itself
  await page.click('.library .pinned-grid [data-pin="sofa||"]');
  assert.deepEqual(await pinnedKeys(page), ['box|lib:cabinet-blue|']);
  await page.evaluate(() => localStorage.setItem('home-studio:pinned-furniture', '{broken'));
  await page.click('#panel-tabs [data-tab=house]');
  await page.click('#panel-tabs [data-tab=furniture]');
  assert.deepEqual(await pinnedKeys(page), []);

  // materials: a favourite that is gone is shown and can be removed
  await page.click('#panel-tabs [data-tab=materials]');
  const lost = page.locator('.materials [data-missing=no_such_material]');
  assert.match(await lost.innerText(), /Missing/);
  await shot(page, '3-missing-material');
  await lost.locator('button').click();
  assert.equal(await lost.count(), 0);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.material_favourites), undefined);

  // ---- the trail --------------------------------------------------------------------------------------------
  await select(page, 'sofa');
  assert.deepEqual(await crumbs(page), ['Ground floor', 'Kitchen', 'Blue sofa']);
  await select(page, 'lamp');
  assert.deepEqual(await crumbs(page), ['Ground floor', 'Kitchen', 'Dining table', 'Reading lamp']);
  assert.equal(await page.locator('#properties .trail [aria-current]').innerText(), 'Reading lamp');
  await crumb(page, 'Dining table').hover();
  assert.equal(await hovered(page), 'table');
  await page.mouse.move(10, 10);
  assert.equal(await hovered(page), null);
  await crumb(page, 'Kitchen').focus();
  assert.equal(await hovered(page), 'ground.rooms[0]');
  await shot(page, '4-trail-1280');
  await page.keyboard.press('Enter');
  assert.equal(await selected(page), 'ground.rooms[0]');
  assert.deepEqual(await crumbs(page), ['Ground floor', 'Kitchen']);
  await page.click('#look-back');
  assert.equal(await selected(page), 'lamp', 'back returns to the thing');

  await select(page, 'ground.walls[4].openings[0]');
  const door = await crumbs(page);
  assert.equal(door.length, 3);
  assert.deepEqual(door.slice(0, 2), ['Ground floor', 'Inner wall']);
  await crumb(page, 'Inner wall').click();
  assert.equal(await selected(page), 'ground.walls[4]');

  await select(page, 'lamp', 'sofa');
  assert.deepEqual(await crumbs(page), ['Ground floor', 'Kitchen']);
  assert.equal(await page.locator('#properties .trail [aria-current]').count(), 0);
  await select(page, 'lamp', 'ground.walls[4]');
  assert.deepEqual(await crumbs(page), ['Ground floor']);
  await crumb(page, 'Ground floor').click();
  assert.equal(await selected(page), null);
  assert.equal(await page.locator('#panel-tabs [data-tab=house]').getAttribute('aria-selected'), 'true');

  // a hidden ancestor: shown, with the reason, and does nothing
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.states.hide(ed.raw, [ed.selectionFrom({ uid: 'table' })]); ed.rebuild(); });
  await ready(page);
  await select(page, 'lamp');
  const table = crumb(page, 'Dining table');
  assert.equal(await table.getAttribute('aria-disabled'), 'true');
  assert.match((await table.getAttribute('title'))!, /Show all/);
  await table.click({ force: true });
  assert.equal(await selected(page), 'lamp');
  await shot(page, '5-hidden-ancestor');

  // ---- 390 px, Swedish ---------------------------------------------------------------------------------------
  const phone = await open(390, 780, 'sv');
  await select(phone, 'lamp');
  if (!await phone.locator('#properties .trail').isVisible()) await phone.click('#panel-toggle');
  assert.deepEqual(await crumbs(phone), ['Ground floor', 'Kitchen', 'Dining table', 'Reading lamp']);
  assert.equal(await phone.locator('#properties .trail').getAttribute('aria-label'), 'Var den finns');
  assert.equal(await crumb(phone, 'Kitchen').getAttribute('title'), 'Välj Kitchen');
  await fits(phone);
  await shot(phone, '6-trail-390-sv');
  await phone.click('#panel-tabs [data-tab=furniture]');
  await star(phone, 'sofa||').click();
  assert.equal(await phone.locator('.library .lib-h h4').first().innerText().then((x) => x.toUpperCase()), 'FÄSTA');
  assert.equal(await star(phone, 'sofa||').getAttribute('aria-label'), 'Fäst Soffa');
  await fits(phone);
  await shot(phone, '7-pinned-390-sv');

  assert.deepEqual(errors, []);
  console.log('pins-trail: ok');
} finally {
  await browser.close();
  server.stop(true);
}
