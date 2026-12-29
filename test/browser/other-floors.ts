// #226: the floor above or below under the plan. The Layers menu shows each with its own strength; the Walls and Floor
// opening tools snap to its walls and its stair, the pointer says which floor, and Alt or the switch turns that off.
// The other floor takes no clicks and is never changed; nothing is written for the view. Then dark, Swedish, a phone.
// Then lining floors up (#774): the worded buttons under the floor list, a wall's line in Properties with Align,
// "Align outer walls with …" with its ticked list, a confirmed wall, Search, and the same in Swedish on a phone.
// Run with bun test/browser/other-floors.ts. Screenshots: OTHER_FLOORS_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';
import { closeShow, openShow } from './show-open.ts';
import { lHouse } from '../fixtures/floor-align-l.ts';
import { thisFloor } from './sections.ts';

const outer = '{from: [0, 0], to: [8, 0], thickness: 0.2}, {from: [8, 0], to: [8, 6], thickness: 0.2}, {from: [8, 6], to: [0, 6], thickness: 0.2}, {from: [0, 6], to: [0, 0], thickness: 0.2}';
const HOUSE = `# a comment that must survive
house: Made up
floors:
  - id: low
    name: Low
    z: 0
    walls: [${outer}, {from: [3.37, 0], to: [3.37, 6], thickness: 0.12, id: inner}]
    rooms: [{key: hall, name: Hall, rects: [[0.1, 0.1, 3.31, 5.9]]}]
    stairs: [{rect: [5.23, 1.17, 6.21, 4.33], up: n, steps: 15}]
  - id: mid
    name: Middle
    z: 2.7
    walls: [${outer}]
  - id: top
    name: Attic
    z: 5.4
    walls: [{from: [1.63, 0], to: [1.63, 6], thickness: 0.12}]
`;
// A basement with thicker walls under a main floor: south flush, east 0.12 m and north 0.10 m outside, west far out.
const LINED = `house: Lined
floors:
  - id: low
    name: Basement
    z: 0
    walls:
      - {from: [-0.6, 0.1], to: [8.02, 0.1], thickness: 0.4, outer: true}
      - {from: [8.02, 0.1], to: [8.02, 6], thickness: 0.4, outer: true}
      - {from: [8.02, 6], to: [-0.6, 6], thickness: 0.4, outer: true}
      - {from: [-0.6, 6], to: [-0.6, 0.1], thickness: 0.4, outer: true}
    rooms: [{key: hall, name: Hall, rects: [[-0.4, 0.3, 7.82, 5.8]]}]
  - id: up
    name: Main floor
    z: 2.7
    walls: [${outer.replaceAll('thickness: 0.2', 'thickness: 0.2, outer: true')}]
`;
const dir = mkdtempSync(join(tmpdir(), 'hs-floors-')), shots = process.env.OTHER_FLOORS_SHOTS ?? dir;
mkdirSync(join(dir, 'house'), { recursive: true });
mkdirSync(shots, { recursive: true });
writeFileSync(join(dir, 'house/house.yaml'), HOUSE);
for (const [id, text] of [['lined', LINED], ['ell', lHouse()], ['marked', LINED.replace('to: [8.02, 6], thickness: 0.4, outer: true', 'to: [8.02, 6], thickness: 0.4, outer: true, confirmed: [position]')]]) {
  mkdirSync(join(dir, id!), { recursive: true });
  writeFileSync(join(dir, id!, 'house.yaml'), text!);
}
const server = serveEditor(() => new Map([['made-up', join(dir, 'house')], ['lined', join(dir, 'lined')], ['ell', join(dir, 'ell')], ['marked', join(dir, 'marked')]])), errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const raw = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, [x, y]);
/** `px` screen pixels to the right of and below a point of the house. */
const near = async (page: Page, x: number, y: number, px = 0) => { const [u, v] = await at(page, x, y); return [u + px, v + px] as [number, number]; };
const open = async (page: Page, more = '', house = 'made-up') => {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=${house}&view=plan${more}`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
};
const go = async (page: Page, name: string) => {
  await page.click(`#floors >> text=${name}`);
  await page.waitForFunction((n) => { const { vp, ed } = (window as any).studio; return ed.house.floors[vp.floor]?.name === n; }, name);
  // the Layers menu says which floors are beside it from the next drawn frame on
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
};
const menu = async (page: Page, on: boolean) => (on ? openShow(page, true) : closeShow(page));

try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await open(page);
  await go(page, 'Middle');
  await menu(page, true);
  assert.equal(await page.isVisible('#show-floors'), true);
  assert.match((await page.textContent('#show-floors'))!, /Floor above: Attic.*Floor below: Low/s);
  assert.equal(await page.isVisible('#floor-below-strength'), false, 'the strength shows with its floor');
  const before = await text(page);
  await page.check('#floor-below');
  await page.check('#floor-above');
  await page.fill('#floor-above-strength', '0.3');
  const shown = () => page.evaluate(() => [...document.querySelectorAll<SVGGElement>('#other-floors [data-which]')].filter((g) => g.style.display !== 'none' && (g.closest('svg') as unknown as HTMLElement).style.display !== 'none').map((g) => `${g.dataset.which} ${g.style.opacity}`));
  await page.waitForFunction(() => document.querySelector<SVGGElement>('#other-floors [data-which=above]')!.style.opacity === '0.3');
  assert.deepEqual((await shown()).sort(), ['above 0.3', 'below 0.6']);
  await page.screenshot({ path: join(shots, 'menu-light.png') });
  // it lies where it is: the inner wall of the floor below, on the plan's own scale
  const wall = await page.evaluate(() => { const b = document.querySelector('#other-floors [data-which=below] .walls')!.getBoundingClientRect(); return [b.left, b.right]; });
  const [left] = await at(page, -0.1, 0), [right] = await at(page, 8.1, 0);
  assert.ok(Math.abs(wall[0] - left) < 2 && Math.abs(wall[1] - right) < 2, `${wall} ~ ${left} ${right}`);
  await page.uncheck('#floor-above');
  await menu(page, false);

  // a click on the reference takes nothing of it
  await page.click('[data-tool=select]');
  await page.mouse.click(...await near(page, 3.37, 3));
  assert.equal(await page.evaluate(() => String((window as any).studio.ed.selection?.src ?? '').startsWith('low')), false);
  assert.equal(await text(page), before, 'nothing is written for the view');

  // a wall drawn a few pixels off lands on the wall below, and the pointer says so
  await page.click('[data-tool=walls]');
  await page.mouse.move(...await near(page, 3.37, 0, 4));
  await page.waitForFunction(() => /^Low/.test([...document.querySelectorAll('#viewport *')].map((e) => (e.childElementCount ? '' : e.textContent ?? '')).find((s) => /Low · /.test(s)) ?? ''));
  await page.mouse.click(...await near(page, 3.37, 0, 4));
  await page.mouse.move(...await near(page, 3.37, 5, 3));
  await page.mouse.move(...await near(page, 3.37, 6, 4));
  await page.screenshot({ path: join(shots, 'wall-light.png') });
  await page.mouse.click(...await near(page, 3.37, 6, 4));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[1].walls.length > 4);
  const drawn = (await raw(page)).floors[1].walls.find((w: any) => w.from[1] === 0 && w.to[1] === 6 && w.from[0] < 8);
  assert.deepEqual([drawn?.from[0], drawn?.to[0]], [3.37, 3.37], JSON.stringify((await raw(page)).floors[1].walls));

  // an opening in the floor on the stair below, corner to corner
  await page.keyboard.press('Escape');
  await page.click('[data-tool=stairs]');
  await page.click('#stair-cuts button[data-value=void]');
  await page.mouse.click(...await near(page, 5.23, 1.17, 4));
  await page.mouse.move(...await near(page, 6, 3));
  await page.mouse.click(...await near(page, 6.21, 4.33, 4));
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[1].voids?.length === 1);
  assert.deepEqual((await raw(page)).floors[1].voids[0].rect, [5.23, 1.17, 6.21, 4.33]);

  // the switch turns the snapping off; the floor below is as it was, comment and all
  await menu(page, true);
  await page.uncheck('#floor-snap');
  await menu(page, false);
  assert.equal(await page.evaluate(() => {
    const { ed } = (window as any).studio;
    return JSON.stringify(ed.raw.floors[0]);
  }), JSON.stringify(await page.evaluate((t) => { const d = (window as any).studio.ed.doc.constructor; return new d(t).raw().floors[0]; }, before)));
  assert.ok((await text(page)).startsWith('# a comment that must survive'));

  // the lowest floor has none below
  await go(page, 'Low');
  await menu(page, true);
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#floor-below')!.disabled, null, { timeout: 6000 });
  assert.match((await page.textContent('#show-floors'))!, /No floor below/);
  await menu(page, false);

  // #774: a basement under a main floor. The button under the floor list is the same switch as in Show
  const lined = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await open(lined, '&floor=low', 'lined');
  const ghost = lined.locator('#floor-ghosts [data-ghost=above]');
  await ghost.waitFor();
  assert.equal((await ghost.textContent())!, 'Show Main floor above');
  assert.equal(await lined.isVisible('#floor-ghosts [data-ghost=below]'), false);
  await lined.screenshot({ path: join(shots, '1440-plan-off.png') });
  await ghost.click();
  await lined.waitForFunction(() => document.querySelector('#floor-ghosts [data-ghost=above]')!.getAttribute('aria-pressed') === 'true');
  assert.deepEqual(await lined.evaluate(() => ['#floor-above', '#floor-snap'].map((s) => document.querySelector<HTMLInputElement>(s)!.checked)), [true, true]);
  await openShow(lined, true);
  await lined.uncheck('#floor-above');
  assert.equal(await ghost.getAttribute('aria-pressed'), 'false', 'one state');
  await lined.check('#floor-above');
  await closeShow(lined);

  // one wall: what it says, Align, undo
  const walls = () => lined.evaluate(() => JSON.stringify((window as any).studio.ed.raw.floors[0].walls.map((w: any) => [...w.from, ...w.to])));
  const was = await walls();
  await lined.click('[data-tool=select]');
  await lined.mouse.click(...await near(lined, 8.02, 3));
  const line = lined.locator('#properties [data-floor-align=above]');
  await line.waitFor();
  assert.match((await line.textContent())!, /0\.12 m outside Main floor’s wall.*Outer faces compared/);
  await line.scrollIntoViewIfNeeded();
  await lined.screenshot({ path: join(shots, '1440-wall.png') });
  await lined.click('#properties [data-act=align-above]');
  await lined.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[1].from[0] === 7.9);
  assert.equal(await lined.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].to[0]), 7.9, 'the joined wall follows');
  await lined.waitForFunction(() => /In line with Main floor/.test(document.querySelector('#properties [data-floor-align=above]')?.textContent ?? ''));
  await lined.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await walls(), was, 'one step of undo');

  // the whole floor: two ticked, the far one left out, one step
  await lined.evaluate(() => (window as any).studio.ed.select(null));
  await thisFloor(lined);
  const section = lined.locator('[data-floor-align=above]');
  await section.scrollIntoViewIfNeeded();
  assert.match((await section.textContent())!, /2 outer walls are off Main floor’s/);
  await lined.screenshot({ path: join(shots, '1440-house-tab.png') });
  await lined.click('[data-act=align-floor-above]');
  const rows = lined.locator('dialog[data-ask-dialog] [data-ask-tick]');
  await rows.first().waitFor();
  assert.deepEqual(await rows.evaluateAll((all) => all.map((b) => [(b as HTMLInputElement).checked, b.parentElement!.textContent!.trim()])),
    [[true, 'East wall, 5.90 m long: 0.12 m outside'], [true, 'North wall, 8.62 m long: 0.10 m outside']]);
  await lined.screenshot({ path: join(shots, '1440-dialog.png') });
  await lined.click('dialog[data-ask-dialog] [data-ask=ok]');
  await lined.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[2].from[1] === 5.9);
  assert.equal(await lined.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[1].from[0]), 7.9);
  await lined.waitForFunction(() => /Outer walls in line with Main floor/.test(document.querySelector('[data-floor-align=above]')?.textContent ?? ''));
  await lined.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await walls(), was);

  // Search finds it by everyday words
  await lined.keyboard.press('Control+k');
  await lined.locator('#find-input').fill('line up walls');
  await lined.locator('text=Align outer walls with Main floor…').first().waitFor();
  await lined.keyboard.press('Escape');

  // a confirmed wall says why it cannot move, in Properties and in the list
  const marked = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await open(marked, '&floor=low', 'marked');
  await marked.click('[data-tool=select]');
  await marked.mouse.click(...await near(marked, 8.02, 3));
  await marked.waitForSelector('#properties [data-act=align-above]:disabled');
  assert.match((await marked.textContent('#properties [data-floor-align=above]'))!, /The east wall[^.]* is confirmed\. Unlock its measurement/);
  await marked.evaluate(() => (window as any).studio.ed.select(null));
  await thisFloor(marked);
  await marked.click('[data-act=align-floor-above]');
  await marked.waitForSelector('dialog[data-ask-dialog] [data-ask-tick]:disabled');
  await marked.screenshot({ path: join(shots, '1440-confirmed.png') });
  await marked.click('dialog[data-ask-dialog] [data-ask=cancel]');

  // twelve joined walls, 0.05 to 0.42 m out: the far ones start unticked and the text says why; All, then one step
  const ell = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await open(ell, '&floor=low', 'ell');
  await ell.locator('#floor-ghosts [data-ghost=above]').click();
  await ell.screenshot({ path: join(shots, '1440-casing.png') });
  const ellText = await text(ell);
  await thisFloor(ell);
  await ell.click('[data-act=align-floor-above]');
  const boxes = ell.locator('dialog[data-ask-dialog] [data-ask-tick]'), ticked = () => boxes.evaluateAll((all) => all.filter((b) => (b as HTMLInputElement).checked).length);
  await boxes.first().waitFor();
  assert.deepEqual([await boxes.count(), await ticked()], [12, 4]);
  assert.match((await ell.textContent('dialog[data-ask-dialog]'))!, /Walls more than 0\.20 m off start unticked: they may stand further out on purpose/);
  await ell.click('[data-ask=none]');
  assert.equal(await ticked(), 0);
  assert.equal(await ell.isDisabled('[data-ask=ok]'), true);
  await ell.click('[data-ask=all]');
  assert.equal(await ticked(), 12);
  await ell.screenshot({ path: join(shots, '1440-dialog-12.png') });
  await ell.click('dialog[data-ask-dialog] [data-ask=ok]');
  await ell.waitForFunction(() => /12 walls are in line with Main floor/.test(document.querySelector('#toast')?.textContent ?? ''));
  await ell.waitForFunction(() => /Outer walls in line with Main floor/.test(document.querySelector('[data-floor-align=above]')?.textContent ?? ''));
  await ell.screenshot({ path: join(shots, '1440-casing-aligned.png') });
  await ell.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await text(ell), ellText, 'one undo brings everything back');
  await openShow(ell, true);
  await ell.fill('#floor-above-strength', '1');
  await ell.waitForFunction(() => document.querySelector<SVGGElement>('#other-floors [data-which=above]')!.style.opacity === '1');
  await closeShow(ell);
  await ell.screenshot({ path: join(shots, '1440-casing-strong.png') });
  // the dark drawing area: a dark casing
  await ell.addInitScript(() => { localStorage.setItem('home-studio:theme', 'dark'); localStorage.setItem('home-studio:dark-canvas', '1'); });
  await ell.emulateMedia({ colorScheme: 'dark' });
  await open(ell, '&floor=low', 'ell');
  await ell.locator('#floor-ghosts [data-ghost=above]').click();
  await ell.waitForFunction(() => document.documentElement.dataset.canvas === 'dark');
  assert.equal(await ell.$eval('#other-floors [data-which=above] .walls.casing', (e) => getComputedStyle(e).stroke), 'rgb(23, 26, 29)');
  await ell.screenshot({ path: join(shots, '1440-casing-dark.png') });
  const ellPhone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await open(ellPhone, '&floor=low', 'ell');
  await ellPhone.locator('#floor-ghosts [data-ghost=above]').tap();
  await ellPhone.screenshot({ path: join(shots, '390-casing.png') });
  await ellPhone.evaluate(() => document.querySelector<HTMLButtonElement>('#panel-tabs [data-tab=house]')!.click());
  await ellPhone.locator('#sheet-handle').tap();
  await thisFloor(ellPhone);
  await ellPhone.locator('[data-act=align-floor-above]').scrollIntoViewIfNeeded();
  await ellPhone.locator('[data-act=align-floor-above]').tap();
  await ellPhone.waitForSelector('dialog[data-ask-dialog] [data-ask-tick]');
  await ellPhone.screenshot({ path: join(shots, '390-dialog-12.png') });

  // in Swedish on a phone
  const small = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await small.addInitScript(() => { try { localStorage.setItem('home-studio:language', 'sv'); } catch { /* none */ } });
  await open(small, '&floor=low', 'lined');
  const tap = small.locator('#floor-ghosts [data-ghost=above]');
  await tap.waitFor();
  assert.equal((await tap.textContent())!, 'Visa Main floor ovanför');
  await tap.tap();
  await small.waitForFunction(() => document.querySelector('#floor-ghosts [data-ghost=above]')!.getAttribute('aria-pressed') === 'true');
  const clear = await small.evaluate(() => {
    const a = document.querySelector('#floor-ghosts')!.getBoundingClientRect();
    return ['#floor-chip', '#nav', '#display-options', '#views'].filter((s) => { const b = document.querySelector(s)!.getBoundingClientRect(); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; });
  });
  assert.deepEqual(clear, [], 'the button covers no other control');
  await small.screenshot({ path: join(shots, '390-plan.png') });
  await small.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'low.walls[1]' })); });
  await tap.waitFor({ state: 'hidden' });                             // the selection's bar would push it up over the house
  await small.locator('#sheet-handle').tap();                        // the panel is a sheet on a phone
  await small.locator('#panel-tabs [data-tab=properties]').tap();
  await small.locator('[data-floor-align=above]').scrollIntoViewIfNeeded();
  await small.screenshot({ path: join(shots, '390-wall.png') });
  await small.evaluate(() => (window as any).studio.ed.select(null));
  await tap.waitFor();
  await small.evaluate(() => document.querySelector<HTMLButtonElement>('#panel-tabs [data-tab=house]')!.click());
  await thisFloor(small);
  await small.locator('[data-act=align-floor-above]').scrollIntoViewIfNeeded();
  await small.locator('[data-act=align-floor-above]').tap();
  await small.waitForSelector('dialog[data-ask-dialog] [data-ask-tick]');
  await small.screenshot({ path: join(shots, '390-dialog.png') });

  // dark, and in Swedish on a phone
  const dark = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })).newPage();
  await dark.addInitScript(() => { try { localStorage.setItem('home-studio:theme', 'dark'); } catch { /* none */ } });
  await open(dark);
  await go(dark, 'Middle');
  await menu(dark, true);
  await dark.check('#floor-below');
  await dark.check('#floor-above');
  await dark.screenshot({ path: join(shots, 'dark.png') });

  const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await phone.addInitScript(() => { try { localStorage.setItem('home-studio:language', 'sv'); } catch { /* none */ } });
  await open(phone, '&floor=mid');
  await openShow(phone, true);
  await phone.locator('#floor-below').tap();
  await phone.waitForFunction(() => !(document.querySelector('#floor-below-strength') as HTMLInputElement).hidden);
  await phone.locator('#show-floors').scrollIntoViewIfNeeded();
  const fits = await phone.$eval('#show-floors', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth + 1; });
  assert.ok(fits, 'the rows fit a phone');
  await phone.screenshot({ path: join(shots, 'phone-sv.png') });
  assert.match((await phone.textContent('#show-floors'))!, /Våningen under: Low/);
  assert.deepEqual(errors, []);
  console.log('other-floors ok');
} finally {
  await browser.close();
  server.stop(true);
}
