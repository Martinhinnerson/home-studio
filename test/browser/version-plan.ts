// #585: "Show on the plan" in "Earlier versions…": two versions, or a version and the unsaved draft, as marks on the
// plan with the same changes in a list. The counts, the links both ways, previous and next, the floors, the legend,
// that nothing is changed and that closing returns to the view before; a phone; the hillside example's time.
// Only temporary houses. bun test/browser/version-plan.ts (installed Chrome or CHROME_PATH). Screenshots go to
// KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSnapshot } from '../../src/io/snapshots.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const first = `# a comment that must survive
house: Cabin
site: {ground: false}
floors:
  - id: main
    name: Ground floor
    z: 0
    walls:
      - {id: w1, from: [0, 0], to: [8, 0]}
      - {id: w2, from: [8, 0], to: [8, 5], openings: [{id: win, type: window, offset: 1, width: 1.2}]}
      - {id: w3, from: [8, 5], to: [0, 5]}
      - {id: w4, from: [0, 5], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 8, 5]], floor: wood_floor}
    furniture:
      - {id: table, type: box, name: Table, at: [4, 2.5], size: [1.4, 0.8, 0.8]}
      - {id: chest, type: box, name: Chest, at: [1, 1], size: [1, 0.6, 0.8]}
      - {id: desk, type: box, name: Desk, at: [6.5, 4], size: [1.2, 0.6, 0.8]}
  - id: upper
    name: Upper floor
    z: 2.8
    walls:
      - {id: u1, from: [0, 0], to: [8, 0]}
      - {id: u2, from: [8, 0], to: [8, 5]}
      - {id: u3, from: [8, 5], to: [0, 5]}
      - {id: u4, from: [0, 5], to: [0, 0]}
    rooms:
      - {key: loft, name: Loft, rects: [[0, 0, 8, 5]]}
    furniture: []
`;
const change = (text: string, a: string, b: string) => { assert.ok(text.includes(a), a); return text.replace(a, b); };
// the table moves, the chest goes, the desk gets another name, a bed comes upstairs
let second = change(first, 'at: [4, 2.5]', 'at: [5.5, 1.5]');
second = change(second, '      - {id: chest, type: box, name: Chest, at: [1, 1], size: [1, 0.6, 0.8]}\n', '');
second = change(second, 'name: Desk', 'name: Writing desk');
second = change(second, '    furniture: []\n', '    furniture:\n      - {id: bed, type: box, name: Bed, at: [2, 2.5], size: [2, 1.6, 0.5]}\n');

const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

const temp = mkdtempSync(join(tmpdir(), 'hs-version-plan-'));
const cabin = join(temp, 'cabin'), hill = join(temp, 'hill');
mkdirSync(cabin);
writeFileSync(join(cabin, 'house.yaml'), first);
createSnapshot(join(cabin, 'house.yaml'), { name: 'First', now: new Date('2026-01-02T10:00:00Z') });
writeFileSync(join(cabin, 'house.yaml'), second);
createSnapshot(join(cabin, 'house.yaml'), { name: 'Second', now: new Date('2026-02-02T10:00:00Z') });
cpSync(join(import.meta.dir, '../../examples/hillside-house'), hill, { recursive: true });
createSnapshot(join(hill, 'house.yaml'), { name: 'Before', now: new Date('2026-01-02T10:00:00Z') });
let moved = 0;
writeFileSync(join(hill, 'house.yaml'), readFileSync(join(hill, 'house.yaml'), 'utf8').replace(/\bat: \[(-?[\d.]+), /g, (m, x) => (moved++ % 2 ? m : `at: [${+x + 0.4}, `)));

const server = serveEditor(() => new Map([['cabin', cabin], ['hill', hill]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const texts = (page: Page, selector: string) => page.$$eval(selector, (l) => l.map((x) => x.textContent!.replace(/\s+/g, ' ').trim()));
const compared = (page: Page) => page.waitForSelector('.version-plan[data-ms]');
/** What the editor holds and looks at. */
const state = (page: Page) => page.evaluate(() => {
  const ed = (window as any).studio.ed;
  return { text: ed.doc.toString(), dirty: ed.dirty, undo: ed.history.canUndo, redo: ed.history.canRedo, camera: ed.vp.camera.position.toArray(), zoom: ed.vp.camera.zoom, floor: ed.vp.floor };
});
async function openCompare(page: Page, version: string): Promise<void> {
  if (await page.isVisible('#undo-list-button')) await page.click('#undo-list-button');
  else { await page.click('#file-button'); await page.click('#menu-history'); }       // a phone's bar has no room for it (#757)
  await page.click('#menu-versions');
  await page.click(`.ver-list button:has-text("${version}")`);
  await page.waitForFunction((name) => document.querySelector('.ver-look h3')?.textContent === name, version);
  await page.click('.ver-on-plan');
  await compared(page);
}
const current = (page: Page) => page.$$eval('.vp-side button[aria-current] strong', (l) => l.map((x) => x.textContent));

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(new URL('?example=cabin&view=plan', server.url).href);
  await ready(page);

  // a version against the open house
  const before = await state(page);
  await openCompare(page, 'First');
  assert.deepEqual(await texts(page, '.vp-legend button'), ['+ Added (1)', '− Removed (1)', '→ Moved (1)', '≠ Changed (1)'].map((s) => s.replace(/^\S+ /, `${s[0]}`)));
  assert.equal(await page.inputValue('.version-plan select[aria-label=To]'), '');
  assert.match((await page.textContent('.version-plan select[aria-label=To] option:checked'))!, /The open house/);
  assert.deepEqual(await texts(page, '.vp-floors button'), ['Ground floor (3)', 'Upper floor (1)']);
  assert.equal(await page.locator('.vp-side button[data-mark]').count(), 4);
  assert.equal(await page.locator('.vp-stage .vp-badge').count(), 3, 'one badge per change on this floor');
  assert.equal(await page.locator('.vp-stage .vp-removed path.vp-gone').count(), 1);
  assert.equal(await page.locator('.vp-stage .vp-moved path.vp-was').count(), 1);
  assert.equal(await page.locator('.vp-stage path.vp-arrow').count(), 1);
  assert.match((await page.textContent('.vp-side'))!, /Moved · 1\.80 m/);
  assert.match((await page.textContent('.vp-side'))!, /Renamed from “Desk”/);
  await shot(page, 'desktop');

  // row to mark, mark to row
  await page.click('.vp-side button:has-text("Chest")');
  assert.deepEqual(await current(page), ['Chest']);
  assert.equal(await page.locator('.vp-stage .vp-badge.vp-current.vp-removed').count(), 1);
  assert.match((await page.textContent('.vp-current-text'))!, /Chest: Removed · Ground floor/);
  await shot(page, 'desktop-selected');
  await page.click('.vp-zoom button:has-text("Fit")');
  await page.click('.vp-stage .vp-badge.vp-moved');
  assert.deepEqual(await current(page), ['Table']);

  // previous and next, by key and button, across floors
  const order = await texts(page, '.vp-side button strong');
  const walked: string[] = [];
  await page.click('.vp-side button >> nth=0');
  for (let i = 0; i < 4; i++) { walked.push((await current(page))[0]!); await page.keyboard.press('F8'); }
  assert.deepEqual(walked, order);
  assert.deepEqual(await current(page), [order[0]], 'round to the first');
  await page.keyboard.press('Shift+F8');
  assert.deepEqual(await current(page), [order[3]]);
  assert.equal(await page.getAttribute('.vp-floors [data-level=upper]', 'aria-pressed'), 'true');
  assert.equal(await page.textContent('.vp-position'), '4 of 4');
  await page.click('.vp-steps button:has-text("Next floor")');
  assert.equal(await page.getAttribute('.vp-floors [data-level=main]', 'aria-pressed'), 'true');
  await page.click('.vp-steps button:has-text("Next ›")');
  assert.equal(await page.textContent('.vp-position'), '2 of 4');
  await page.click('.vp-steps button:has-text("‹ Previous")');
  assert.equal(await page.textContent('.vp-position'), '1 of 4');

  // a kind switched off leaves the plan, the list and the steps
  await page.click('.vp-legend [data-kind=removed]');
  assert.equal(await page.locator('.vp-side button[data-mark]').count(), 3);
  assert.equal(await page.locator('.vp-stage .vp-removed').count(), 0);
  assert.equal(await page.getAttribute('.vp-legend [data-kind=removed]', 'aria-pressed'), 'false');
  assert.deepEqual(await texts(page, '.vp-floors button'), ['Ground floor (2)', 'Upper floor (1)']);
  await page.click('.vp-legend [data-kind=removed]');

  // zoom and pan stay in the view
  const box = () => page.getAttribute('.vp-stage > svg', 'viewBox');
  await page.click('.vp-zoom button:has-text("Fit")');
  const whole = await box();
  await page.click('.vp-zoom [aria-label="Zoom in"]');
  assert.notEqual(await box(), whole);
  const r = (await page.locator('.vp-stage > svg').boundingBox())!;
  const zoomed = await box();
  await page.mouse.move(r.x + 100, r.y + 100);
  await page.mouse.down();
  await page.mouse.move(r.x + 180, r.y + 140, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await box(), zoomed);
  await page.click('.vp-zoom button:has-text("Fit")');
  assert.equal(await box(), whole);

  // the two versions against each other, either way round
  await page.selectOption('.version-plan select[aria-label=To]', { label: (await texts(page, '.version-plan select[aria-label=To] option')).find((s) => s.startsWith('First'))! });
  await page.waitForFunction(() => /No differences\./.test(document.querySelector('.vp-side')!.textContent!));
  assert.equal(await page.locator('.vp-stage .vp-badge').count(), 0);
  await page.selectOption('.version-plan select[aria-label=From]', { label: (await texts(page, '.version-plan select[aria-label=From] option')).find((s) => s.startsWith('Second'))! });
  await page.waitForFunction(() => document.querySelectorAll('.vp-side button[data-mark]').length === 4);
  assert.match((await page.textContent('.vp-legend [data-kind=added]'))!, /\(1\)/);
  assert.match((await page.textContent('.vp-side'))!, /Renamed from “Writing desk”/);

  // the editor's keys do nothing, Escape returns to the versions, and nothing has changed
  for (const key of ['Control+z', 'Control+k', 'l', '1', '3', 'Delete', 'PageUp']) await page.keyboard.press(key);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.version-plan', { state: 'detached' });
  assert.equal(await page.locator('.versions-dialog[open]').count(), 1, 'back to the versions');
  assert.equal(await page.textContent('.ver-look h3'), 'First');
  await page.click('.versions-dialog header button');
  assert.deepEqual(await state(page), before);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.vp.mode), 'plan');

  // the unsaved draft; a change with no place is said in the list
  await page.evaluate(() => { (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Cabin two')); });
  await ready(page);
  const draft = await state(page);
  await openCompare(page, 'Second');
  assert.match((await page.textContent('.version-plan select[aria-label=To] option:checked'))!, /Unsaved draft/);
  assert.match((await page.textContent('.vp-side'))!, /No differences on the plan\..*not drawn on the plan.*The name of the house/s);
  await page.click('.version-plan header button');
  await page.waitForSelector('.version-plan', { state: 'detached' });
  await page.click('.versions-dialog header button');
  assert.deepEqual(await state(page), draft);
  assert.equal(readFileSync(join(cabin, 'house.yaml'), 'utf8'), second);

  // a phone
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on('pageerror', (e) => errors.push(e.message));
  await small.goto(new URL('?example=cabin&view=plan', server.url).href);
  await ready(small);
  await openCompare(small, 'First');
  const fits = () => small.$eval('.version-plan', (d) => {
    const inside = [...d.querySelectorAll('header button, .vp-pick select, .vp-legend button, .vp-steps button, .vp-stage, .vp-side')]
      .every((e) => { const r = e.getBoundingClientRect(); return !r.width || (r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5); });
    return inside && d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight;
  });
  assert.ok(await fits(), 'fits the phone');
  assert.ok(await small.$eval('.vp-stage', (e) => e.getBoundingClientRect().height) >= 200, 'room for the plan');
  await shot(small, 'phone');
  await small.tap('.vp-side button:has-text("Table")');
  assert.deepEqual(await current(small), ['Table']);
  await shot(small, 'phone-selected');
  await small.tap('.vp-steps button:has-text("Next ›")');
  assert.ok(await fits());

  // the big example: the comparison is up within a second of the versions being read
  await page.goto(new URL('?example=hill&view=plan', server.url).href);
  await ready(page);
  await openCompare(page, 'Before');
  const ms = Number(await page.getAttribute('.version-plan', 'data-ms'));
  const changes = await page.locator('.vp-side button[data-mark]').count();
  console.log(`version-plan: hillside-house, ${changes} changes, compared and drawn in ${ms} ms`);
  assert.ok(changes > 10, `${changes} changes`);
  assert.ok(ms < 1000, `${ms} ms`);
  await shot(page, 'hillside');
  await page.click('.vp-steps button:has-text("Next ›")');
  await shot(page, 'hillside-selected');
  await page.click('.vp-floors [data-level=site]');
  assert.ok(await page.locator('.vp-stage .vp-badge').count() > 0, 'garden changes are marked');
  await shot(page, 'hillside-site');

  assert.deepEqual(errors, []);
  console.log('version-plan: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
