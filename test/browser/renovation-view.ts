// #436 / #450: File > Renovation and timeline… — existing, demolition and proposed plans of a design alternative, and
// the house at a date. View only: the house text, undo history and unsaved state are the same after as before. Also a
// house with nothing to show, Swedish and a phone. Run with bun test/browser/renovation-view.ts.
// Screenshots: RENOVATION_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'renovation-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.RENOVATION_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });

const walls = (inner: string, door = '') => `      - {id: s, from: [0, 0], to: [8, 0], outer: true${door}}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
${inner}`;
const house = (w: string, rooms: string, extra = '') => `house: Renovating   # keep me
site: {ground: false}
${extra}floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
${w}
    rooms:
${rooms}
`;
const rooms = (x: number) => `      - {key: kitchen, name: Kitchen, rects: [[0, 0, ${x}, 6]]}
      - {key: hall, name: Hall, rects: [[${x}, 0, 8, 6]]}`;
const dates = 'timeline:\n  built: 1972\n  events:\n    - {date: 2004, note: New roof covering}\n';
const now = house(walls('      - {id: mid, from: [5, 0], to: [5, 6]}'), rooms(5), dates);
const moved = house(walls('      - {id: mid2, from: [3, 0], to: [3, 6]}', ', openings: [{type: window, offset: 2, width: 1.5}]'), rooms(3), dates);
const study = house(walls('      - {id: mid, from: [5, 0], to: [5, 6]}\n      - {id: stud, from: [5, 3], to: [8, 3]}'), rooms(5), dates);

const full = join(dir, 'full'), bare = join(dir, 'bare');
await mkdir(join(full, 'house.alts'), { recursive: true });
await mkdir(bare);
await writeFile(join(full, 'house.yaml'), now);
const alt = (name: string, text: string, more: object) => writeFile(join(full, 'house.alts', `${name}.yaml`),
  stringify({ name, created: '2026-01-01T00:00:00Z', base: { revision: 'x', text: now }, text, ...more }));
await alt('open-kitchen', moved, { status: 'proposed', planned: '2031' });
await alt('study', study, { status: 'approved', planned: '2029-06' });
await alt('someday', study, {});
await alt('later', study, { status: 'proposed' });       // on the timeline, not planned yet
await writeFile(join(bare, 'house.yaml'), house(walls('      - {id: mid, from: [5, 0], to: [5, 6]}'), rooms(5)));

const server = serveEditor(() => new Map([['full', full], ['bare', bare]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(example: string, size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + `?example=${example}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
type Page = Awaited<ReturnType<typeof open>>;
const state = (page: Page) => page.evaluate(() => {
  const ed = (window as any).studio.ed;
  return { text: ed.doc.toString(), dirty: ed.dirty, undo: ed.history.canUndo, redo: ed.history.canRedo };
});
const enter = async (page: Page) => {
  await page.locator('#panel-tabs [data-tab=house]').click();
  await page.locator('#menu-renovation').click();
  await page.locator('.renovation-dialog .reno-figure svg').waitFor({ timeout: 15000 }).catch(async (e) => {
    console.error(await page.evaluate(() => document.querySelector('.renovation-dialog')?.outerHTML.slice(0, 3000) ?? document.querySelector('#toast')?.textContent), errors);
    throw e;
  });
};
const dialog = (page: Page) => page.locator('.renovation-dialog');
const count = (page: Page, q: string) => page.locator(`.renovation-dialog ${q}`).count();
const legendKeys = (page: Page) => page.locator('.reno-legend li').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.key));
const fits = (page: Page) => page.evaluate(() => {
  const d = document.querySelector('.renovation-dialog')!, b = d.querySelector('.reno-body')!;
  return { wide: b.scrollWidth - b.clientWidth, right: d.getBoundingClientRect().right - innerWidth };
});

try {
  const page = await open('full', { width: 1280, height: 860 });
  // an edit first: unsaved state and undo history must come through the view untouched
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Renovating now')));
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  const before = await state(page);
  assert.equal(before.dirty && before.undo, true);
  await enter(page);
  assert.match(await dialog(page).innerText(), /View only: editing is paused/);
  assert.equal(await page.locator('[data-tab=alternative]').getAttribute('aria-pressed'), 'true');

  // --- existing, demolition, proposed -----------------------------------------------------------
  await page.locator('.reno-pick select').selectOption({ label: 'open-kitchen' });
  assert.match(await page.locator('.reno-standing').innerText(), /Proposal: not decided · planned 2031/);
  assert.ok(await count(page, '[data-proposal]') > 0, 'an undecided alternative is drawn as a proposal');
  assert.deepEqual(await legendKeys(page), ['kept', 'proposal']);
  assert.equal(await count(page, '[data-phase-legend]'), 0);
  await page.screenshot({ path: join(shots, 'desktop-proposed.png') });
  await page.locator('[data-view=demolition]').click();
  assert.ok(await count(page, '[data-phase=demolish][data-wall]') > 0);
  assert.equal(await count(page, '[data-phase=new]'), 0);
  assert.deepEqual(await legendKeys(page), ['kept', 'demolished']);
  assert.match(await page.locator('.reno-legend').innerText(), /Demolished\s*dashed outline, cross-hatched/);
  assert.match(await page.locator('.reno-totals').innerText(), /Walls demolished 6\.00 m, new 6\.00 m/);
  await page.screenshot({ path: join(shots, 'desktop-demolition.png') });
  await page.locator('[data-view=existing]').click();
  assert.equal(await count(page, '[data-phase]'), 0);
  await page.locator('.reno-pick select').selectOption({ label: 'study' });
  await page.locator('[data-view=proposed]').click();
  assert.match(await page.locator('.reno-standing').innerText(), /Approved: not built yet/);
  assert.equal(await count(page, '[data-proposal]'), 0);
  assert.deepEqual(await legendKeys(page), ['kept', 'new']);

  // --- the editor's keys do nothing while looking -------------------------------------------------
  for (const k of ['Control+z', 'Meta+z', 'Delete', 'l', 'Control+k']) await page.keyboard.press(k);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  for (const k of ['Control+z', 'Meta+z', 'Delete']) await page.keyboard.press(k);
  assert.deepEqual(await state(page), before);
  assert.equal(await page.locator('#find').count(), 0);

  // --- the timeline ------------------------------------------------------------------------------
  await page.locator('[data-tab=timeline]').click();
  const ticks = await page.locator('.reno-ticks button').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.date));
  assert.equal(ticks.length, 5);
  assert.deepEqual([ticks[0], ticks[1], ticks[3], ticks[4]], ['1972', '2004', '2029-06', '2031']);
  assert.match(await page.locator('.reno-date').innerText(), /^Today/);
  assert.equal(await count(page, '.reno-standing'), 0);
  assert.match(await page.locator('.reno-unknown').innerText(), /later · Proposal: not decided: date unknown/);
  await page.locator('.reno-ticks [data-date="2029-06"]').click();
  assert.match(await page.locator('.reno-standing').innerText(), /study · Approved: not built yet/);
  assert.equal(await count(page, '[data-proposal]'), 0);
  await page.getByRole('slider', { name: 'Date' }).press('ArrowRight');
  assert.equal(await page.locator('.reno-date').innerText(), '2031');
  assert.match(await dialog(page).innerText(), /open-kitchen · Proposal: not decided · planned 2031/);
  assert.ok(await count(page, '[data-proposal]') > 0);
  assert.equal(await count(page, '[data-phase][data-wall]:not([data-proposal])'), 1);     // the approved study wall
  await page.screenshot({ path: join(shots, 'desktop-timeline.png') });
  await page.locator('[data-show=removed]').click();
  assert.ok(await count(page, '[data-phase=demolish]') > 0);
  assert.deepEqual(await legendKeys(page), ['kept', 'demolished']);
  await page.locator('.reno-ticks [data-date="2004"]').click();
  assert.match(await page.locator('.reno-events').innerText(), /New roof covering/);
  assert.equal(await page.locator('[data-show=removed]').isVisible(), false);

  // --- Escape returns, and nothing changed ---------------------------------------------------------
  await page.keyboard.press('Escape');
  await dialog(page).waitFor({ state: 'detached' });
  assert.deepEqual(await state(page), before);
  assert.equal(readFileSync(join(full, 'house.yaml'), 'utf8'), now);
  await enter(page);
  await page.getByRole('button', { name: 'Back to editing' }).click();
  await dialog(page).waitFor({ state: 'detached' });
  await page.keyboard.press('Control+z');       // the editor's keys work again
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);

  // --- nothing to show: the view does not open, a line says why ------------------------------------------------
  const plain = await open('bare', { width: 1280, height: 860 });
  await plain.locator('#panel-tabs [data-tab=house]').click();
  await plain.locator('#menu-renovation').click();
  await plain.locator('#menu-renovation-why').waitFor();
  assert.equal(await plain.locator('.renovation-dialog').count(), 0);
  assert.match(await plain.locator('#menu-renovation-why').innerText(), /no design alternative or dates/);
  await plain.screenshot({ path: join(shots, 'desktop-none.png') });

  // --- phone, Swedish -----------------------------------------------------------------------------
  const phone = await open('full', { width: 390, height: 844 }, 'sv', true);
  await enter(phone);
  assert.match(await dialog(phone).innerText(), /Endast visning/);
  await phone.locator('.reno-pick select').selectOption({ label: 'open-kitchen' });
  await phone.locator('[data-view=demolition]').click();
  let f = await fits(phone);
  assert.ok(f.wide <= 1 && f.right <= 1, `fits the phone: ${JSON.stringify(f)}`);
  await phone.screenshot({ path: join(shots, 'phone-demolition.png') });
  await phone.locator('[data-tab=timeline]').click();
  await phone.locator('.reno-ticks [data-date="2031"]').click();
  f = await fits(phone);
  assert.ok(f.wide <= 1 && f.right <= 1, `timeline fits the phone: ${JSON.stringify(f)}`);
  await phone.screenshot({ path: join(shots, 'phone-timeline.png') });
  await phone.locator('.reno-body').evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await phone.screenshot({ path: join(shots, 'phone-timeline-end.png') });

  assert.deepEqual(errors, []);
  console.log('renovation view passed; screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true);
}
