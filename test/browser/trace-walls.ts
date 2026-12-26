// #590: Trace walls in the Underlay tool. A made-up plan (test/fixtures/trace/draw.ts) lies under a house that has one
// of its walls. The scale is asked for, the walls found are shown over the picture, one is left out from the plan and
// one from the keyboard, the rest are added as one undo step and marked guessed; the house's own wall is not touched.
// Then a locked picture (no question), a phone, Swedish and the dark theme.
// #612: the doors, windows and passages in the gaps are listed under their wall, left out or made another kind from
// the list or the plan, and added with the walls in the same undo step, marked guessed.
// Screenshots go to $TRACE_SHOTS when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compare, draw, PLANS, png } from '../fixtures/trace/draw.ts';
import { chromium, serveEditor, type Page } from './guard.ts';

const mpp = 0.0125, plan = draw({ plan: PLANS.cottage, style: 'solid', mpp }), width = plan.width * mpp;
const tmp = mkdtempSync(join(tmpdir(), 'hs-trace-')), houses = new Map<string, string>();
for (const [name, more] of [['asked', ''], ['locked', ', locked: true']]) {
  const dir = join(tmp, name!);
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(join(dir, 'references/plan.png'), png(plan.width, plan.height, plan.data));
  writeFileSync(join(dir, 'house.yaml'), `# a comment that must survive\nhouse: Made up\nfloors:\n  - id: main\n    name: Main\n    z: 0\n    height: 2.5\n    underlay: {image: references/plan.png, at: [5, 4], width: ${width}${more}}\n    walls:\n      - {id: mine, from: [0, 0], to: [0, 8], thickness: 0.3, confirmed: [length]}\n    rooms: []\n    furniture: []\n`);
  houses.set(name!, dir);
}
{ // nothing built and no plot (#611): the picture alone, locked
  const dir = join(tmp, 'bare');
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(join(dir, 'references/plan.png'), png(plan.width, plan.height, plan.data));
  writeFileSync(join(dir, 'house.yaml'), `house: Bare\nfloors:\n  - id: main\n    name: Main\n    z: 0\n    height: 2.5\n    underlay: {image: references/plan.png, at: [5, 4], width: ${width}, locked: true}\n`);
  houses.set('bare', dir);
}
const shots = process.env.TRACE_SHOTS ?? tmp;
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => houses), errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const walls = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls as any[]);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, [x, y]);
const open = async (page: Page, house: string) => {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=${house}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  if (await page.isVisible('#tools-more')) await page.click('#tools-more');
  await page.click('[data-tool=underlay]');
  await page.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));
  await page.click('#frame');
};
const reviewed = (page: Page) => page.waitForSelector('.trace-review .trace-list');
const WALLS = '.trace-list li:not(.trace-opening) input', OPENINGS = '.trace-list .trace-opening input';
const openings = async (page: Page) => (await walls(page)).flatMap((w) => (w.openings ?? []) as any[]);
const checked = (page: Page, of: string) => page.$$eval(of, (l) => (l as HTMLInputElement[]).filter((x) => x.checked).length);
const summary = (page: Page) => page.textContent('.trace-summary');

try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await open(page, 'asked');
  const before = await text(page);

  // the scale was never set here: it is asked for, with the width it gives
  await page.click('[data-underlay=trace]');
  await page.waitForSelector('[data-underlay=trace-start]');
  assert.match((await page.textContent('.underlay-options .underlay-step'))!, new RegExp(`${width.toFixed(2)} m wide`));
  await page.screenshot({ path: join(shots, 'ask-light.png') });

  // found in the worker, the page stays alive; the house's own wall is not suggested
  await page.evaluate(() => {
    const w = window as any; w.longest = 0; let last = performance.now();
    const tick = () => { const now = performance.now(); w.longest = Math.max(w.longest, now - last); last = now; w.ticking = requestAnimationFrame(tick); };
    tick();
  });
  const workers: string[] = [];
  page.on('worker', (w) => workers.push(w.url()));
  await page.click('[data-underlay=trace-start]');
  await reviewed(page);
  assert.ok(workers.some((u) => u.endsWith('/build-worker.js')), 'the tracing runs in a worker');
  console.log(`longest frame while tracing ${plan.width} x ${plan.height}: ${Math.round(await page.evaluate(() => { cancelAnimationFrame((window as any).ticking); return (window as any).longest; }))} ms`);
  const ticked = () => checked(page, WALLS);
  const rows = await page.$$eval(WALLS, (l) => l.length);
  assert.deepEqual([rows, await ticked(), await checked(page, OPENINGS)], [7, 6, 8]);      // the dimension line is unsure
  assert.match((await summary(page))!, /^6 of 7 suggested walls kept\. 8 of 8 doors and windows kept\./);
  assert.match((await page.textContent('.trace-facts'))!, /^1 wall is in the house already/);
  assert.equal(await page.textContent('[data-trace=add]'), 'Add 6 walls and 8 openings');
  assert.equal(await text(page), before, 'nothing is changed before Add');
  assert.equal(await page.$$eval('.trace-list small', (l) => l.filter((x) => x.textContent === 'outer wall').length), 3);
  await page.screenshot({ path: join(shots, 'review-light.png') });

  // a click on the plan leaves one out (the wall between x 0 and 4 at y 3), a key another; and back
  const [u, v] = await at(page, 2, 3);
  await page.mouse.move(u, v);
  await page.mouse.click(u, v);
  assert.equal(await ticked(), 5);
  await page.screenshot({ path: join(shots, 'left-out-light.png') });
  await page.mouse.click(u, v);
  assert.equal(await ticked(), 6);
  // a click on a window leaves out that window only; its wall stays
  const [wu, wv] = await at(page, 1.9, 8);
  await page.mouse.click(wu, wv);
  assert.deepEqual([await ticked(), await checked(page, OPENINGS)], [6, 7]);
  await page.screenshot({ path: join(shots, 'window-out-light.png') });
  await page.mouse.click(wu, wv);
  assert.equal(await checked(page, OPENINGS), 8);
  await page.mouse.click(u, v);
  await page.focus(`${WALLS}:checked`);
  const second = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.trace);
  await page.keyboard.press('Space');
  assert.equal(await ticked(), 4);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.trace), second, 'the focus stays in the list');
  // the wall left out (the north one, the first) takes its openings with it
  assert.ok(await checked(page, OPENINGS) < 8);
  assert.ok(await page.$$eval(`${OPENINGS}:disabled`, (l) => l.length) > 0);
  await page.click('[data-trace=none]');
  assert.ok(await page.isDisabled('[data-trace=add]'));
  await page.click('[data-trace=all]');
  assert.deepEqual([await ticked(), await checked(page, OPENINGS)], [rows, 8]);
  await page.keyboard.press('Escape');                                   // out, nothing changed
  await page.waitForSelector('.trace-review', { state: 'detached' });
  assert.equal(await text(page), before);

  // the scale was confirmed: no second question. Leave one out and add with Enter
  await page.click('[data-underlay=trace]');
  await reviewed(page);
  await page.mouse.click(u, v);
  assert.equal(await ticked(), 5);
  // one window made a plain opening, one door left out from the list
  const kind = page.locator('.trace-opening', { has: page.locator('select') }).first().locator('select');
  const was = await kind.inputValue();
  await kind.selectOption('open');
  assert.equal(await kind.inputValue(), 'open');
  const doors = await page.$$eval('.trace-opening', (l) => l.filter((li) => li.querySelector('select')!.value === 'door').map((li) => li.querySelector('input')!.dataset.trace!));
  await page.click(`.trace-opening input[data-trace="${doors[0]}"]`);
  assert.equal(await checked(page, OPENINGS), 7);
  await page.screenshot({ path: join(shots, 'changed-light.png') });
  await page.focus(`${WALLS}:checked`);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls.length === 6);
  const after = await walls(page);
  assert.deepEqual(after[0], { id: 'mine', from: [0, 0], to: [0, 8], thickness: 0.3, confirmed: ['length'] });
  for (const w of after.slice(1)) assert.deepEqual([...w.guessed].sort(), ['angle', 'length', 'position', 'thickness']);
  // #678: the thick walls round the house are outer walls, the thin ones are not
  assert.deepEqual(after.slice(1).map((w) => w.outer === true), after.slice(1).map((w) => w.thickness > 0.2));
  const made = await openings(page);
  assert.equal(made.length, 7);
  for (const o of made) assert.deepEqual([[...o.guessed].sort(), o.sill, o.head], [['offset', 'width'], undefined, undefined]);
  assert.equal(made.filter((o) => o.type === 'open').length, 2, `${was} made an opening, and the passage`);
  assert.equal(made.filter((o) => o.type === 'door').length, 2);
  assert.ok(made.filter((o) => o.type === 'door').every((o) => o.door.hinge && o.door.opens));
  assert.ok(!after.some((w) => Math.abs(w.from[1] - 3) < 0.1 && Math.abs(w.to[1] - 3) < 0.1 && Math.max(w.from[0], w.to[0]) < 4.2), 'the wall left out is not there');
  // as built: a wall runs on by half its thickness at its ends, so it stops where the drawn one does
  const ends = (w: any): [[number, number], [number, number]] => { const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), k = w.thickness / 2 / L, dx = (w.to[0] - w.from[0]) * k, dy = (w.to[1] - w.from[1]) * k; return [[w.from[0] - dx, w.from[1] - dy], [w.to[0] + dx, w.to[1] + dy]]; };
  const px = (p: [number, number]): [number, number] => [(p[0] - 5) / mpp + plan.width / 2, plan.height / 2 - (p[1] - 4) / mpp];
  // the wall pieces as built: each wall from end to end, less its openings
  const pieces = after.flatMap((w) => {
    const [a, b] = ends(w), L = Math.hypot(b[0] - a[0], b[1] - a[1]), inner = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), lead = (L - inner) / 2;
    const point = (u: number): [number, number] => [a[0] + (b[0] - a[0]) * u / L, a[1] + (b[1] - a[1]) * u / L];
    let start = 0;
    const out = [...(w.openings ?? [])].sort((p: any, q: any) => p.offset - q.offset).map((o: any) => { const piece = [start, lead + o.offset]; start = lead + o.offset + o.width; return piece; });
    return [...out, [start, L]].map(([u, v]) => ({ from: px(point(u!)), to: px(point(v!)), thickness: w.thickness }));
  });
  // one door was left out: that wall is whole there, so the two pieces beside it are one
  const c = compare(plan.truth, pieces, mpp);
  assert.deepEqual([c.found, c.missed, c.false], [14, 1, 0], JSON.stringify(c));
  assert.ok((await text(page)).startsWith('# a comment that must survive'));
  assert.match((await page.textContent('.underlay-note'))!, /5 walls added, marked as guessed.*7 openings are in them/);
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.screenshot({ path: join(shots, 'added-light.png') });

  // one undo step
  await page.click('#undo');
  assert.equal(await text(page), before);

  // a change to the picture's scale ends the review and says so
  await page.click('[data-underlay=trace]');
  await reviewed(page);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'underlay', 'width'], 9)));
  await page.waitForFunction(() => /changed. Trace the walls again/.test(document.querySelector('.underlay-note')?.textContent ?? ''));
  assert.equal(await page.$('.trace-review'), null);

  // an empty house without a plot: traced and built without a wall drawn first (#611)
  const bare = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  await open(bare, 'bare');
  await bare.click('[data-underlay=trace]');
  await reviewed(bare);
  await bare.click('[data-trace=add]');
  await bare.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready && ed.house.floors[0].walls.length >= 7; });
  assert.equal(await bare.evaluate(() => (window as any).studio.ed.error), null);
  assert.ok((await openings(bare)).length >= 8);
  await bare.screenshot({ path: join(shots, 'bare-added.png') });

  // dark, a locked picture: straight to the review
  const dark = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' })).newPage();
  await dark.addInitScript(() => { try { localStorage.setItem('home-studio:theme', 'dark'); } catch { /* none */ } });
  await open(dark, 'locked');
  await dark.click('[data-underlay=trace]');
  await reviewed(dark);
  await dark.screenshot({ path: join(shots, 'review-dark.png') });

  // a phone, in Swedish: the list and the buttons fit across, the plan stays in sight
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await phoneCtx.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const phone = await phoneCtx.newPage();
  await open(phone, 'locked');
  await phone.tap('[data-underlay=trace]');
  await reviewed(phone);
  const [a, b] = await at(phone, 2, 3), kept = await phone.$$eval('.trace-list input:checked', (l) => l.length);
  await phone.touchscreen.tap(a, b);
  await phone.waitForFunction((n) => document.querySelectorAll('.trace-list input:checked').length === n - 1, kept);
  const [da, db] = await at(phone, 1.9, 8);
  await phone.touchscreen.tap(da, db);
  await phone.waitForFunction((n) => document.querySelectorAll('.trace-list input:checked').length === n - 2, kept);
  assert.match((await summary(phone))!, /dörrar och fönster tas med/);
  assert.ok(await phone.$$eval('.trace-opening', (l) => l.every((li) => { const r = li.getBoundingClientRect(), s = li.querySelector('select')!.getBoundingClientRect(); return s.right <= r.right + 1 && r.right <= innerWidth; })), 'a row fits across the phone');
  assert.match((await summary(phone))!, /föreslagna väggar tas med/);
  const fits = await phone.evaluate(() => {
    const bar = document.querySelector('#context-bar')!.getBoundingClientRect(), add = document.querySelector('[data-trace=add]')!.getBoundingClientRect();
    return { side: document.documentElement.scrollWidth <= innerWidth, bar: bar.height / document.querySelector('#viewport')!.getBoundingClientRect().height, add: add.height >= 40 && add.right <= bar.right && add.bottom <= bar.bottom + 1 };
  });
  assert.ok(fits.side && fits.bar <= 0.4 && fits.add, JSON.stringify(fits));
  await phone.screenshot({ path: join(shots, 'review-phone-sv.png') });
  await phone.locator('[data-trace=add]').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'review-phone-sv-top.png') });
  await phone.tap('[data-trace=add]');
  await phone.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls.length >= 5);

  assert.deepEqual(errors, []);
  console.log('trace-walls ok');
} finally {
  await browser.close();
  server.stop(true);
}
