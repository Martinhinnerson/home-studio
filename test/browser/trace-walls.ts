// #590: Trace walls in the Underlay tool. A made-up plan (test/fixtures/trace/draw.ts) lies under a house that has one
// of its walls. The scale is asked for, the walls found are shown over the picture, one is left out from the plan and
// one from the keyboard, the rest are added as one undo step and marked guessed; the house's own wall is not touched.
// Then a locked picture (no question), a phone, Swedish and the dark theme.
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
const summary = (page: Page) => page.textContent('.trace-summary');

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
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
  const ticked = () => page.$$eval('.trace-list input', (l) => (l as HTMLInputElement[]).filter((x) => x.checked).length);
  const rows = await page.$$eval('.trace-list input', (l) => l.length);
  assert.equal(await ticked(), 14);
  assert.match((await summary(page))!, new RegExp(`^14 of ${rows} suggested walls kept`));
  assert.match((await page.textContent('.trace-facts'))!, /8 gaps are left.*1 wall is in the house already/);
  assert.equal(await text(page), before, 'nothing is changed before Add');
  await page.screenshot({ path: join(shots, 'review-light.png') });

  // a click on the plan leaves one out (the wall between x 0 and 4 at y 3), a key another; and back
  const [u, v] = await at(page, 2, 3);
  await page.mouse.move(u, v);
  await page.mouse.click(u, v);
  assert.equal(await ticked(), 13);
  await page.screenshot({ path: join(shots, 'left-out-light.png') });
  await page.mouse.click(u, v);
  assert.equal(await ticked(), 14);
  await page.mouse.click(u, v);
  await page.focus('.trace-list input:checked');
  const second = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.trace);
  await page.keyboard.press('Space');
  assert.equal(await ticked(), 12);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.trace), second, 'the focus stays in the list');
  await page.click('[data-trace=none]');
  assert.ok(await page.isDisabled('[data-trace=add]'));
  await page.click('[data-trace=all]');
  assert.equal(await ticked(), rows);
  await page.keyboard.press('Escape');                                   // out, nothing changed
  await page.waitForSelector('.trace-review', { state: 'detached' });
  assert.equal(await text(page), before);

  // the scale was confirmed: no second question. Leave one out and add with Enter
  await page.click('[data-underlay=trace]');
  await reviewed(page);
  await page.mouse.click(u, v);
  assert.equal(await ticked(), 13);
  await page.focus('.trace-list input');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls.length === 14);
  const after = await walls(page);
  assert.deepEqual(after[0], { id: 'mine', from: [0, 0], to: [0, 8], thickness: 0.3, confirmed: ['length'] });
  for (const w of after.slice(1)) assert.deepEqual([...w.guessed].sort(), ['angle', 'length', 'position', 'thickness']);
  assert.ok(!after.some((w) => Math.abs(w.from[1] - 3) < 0.1 && Math.abs(w.to[1] - 3) < 0.1 && Math.max(w.from[0], w.to[0]) < 4.2), 'the wall left out is not there');
  // as built: a wall runs on by half its thickness at its ends, so it stops where the drawn one does
  const ends = (w: any): [[number, number], [number, number]] => { const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), k = w.thickness / 2 / L, dx = (w.to[0] - w.from[0]) * k, dy = (w.to[1] - w.from[1]) * k; return [[w.from[0] - dx, w.from[1] - dy], [w.to[0] + dx, w.to[1] + dy]]; };
  const px = (p: [number, number]): [number, number] => [(p[0] - 5) / mpp + plan.width / 2, plan.height / 2 - (p[1] - 4) / mpp];
  const c = compare(plan.truth, after.map((w) => ({ from: px(ends(w)[0]), to: px(ends(w)[1]), thickness: w.thickness })), mpp);
  assert.deepEqual([c.found, c.missed, c.false], [14, 1, 0], JSON.stringify(c));
  assert.ok((await text(page)).startsWith('# a comment that must survive'));
  assert.match((await page.textContent('.underlay-note'))!, /13 walls added, marked as guessed/);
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
  await bare.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready && ed.house.floors[0].walls.length >= 14; });
  assert.equal(await bare.evaluate(() => (window as any).studio.ed.error), null);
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
  assert.match((await summary(phone))!, /föreslagna väggar tas med/);
  const fits = await phone.evaluate(() => {
    const bar = document.querySelector('#context-bar')!.getBoundingClientRect(), add = document.querySelector('[data-trace=add]')!.getBoundingClientRect();
    return { side: document.documentElement.scrollWidth <= innerWidth, bar: bar.height / document.querySelector('#viewport')!.getBoundingClientRect().height, add: add.height >= 40 && add.right <= bar.right && add.bottom <= bar.bottom + 1 };
  });
  assert.ok(fits.side && fits.bar <= 0.4 && fits.add, JSON.stringify(fits));
  await phone.screenshot({ path: join(shots, 'review-phone-sv.png') });
  await phone.tap('[data-trace=add]');
  await phone.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls.length > 10);

  assert.deepEqual(errors, []);
  console.log('trace-walls ok');
} finally {
  await browser.close();
  server.stop(true);
}
