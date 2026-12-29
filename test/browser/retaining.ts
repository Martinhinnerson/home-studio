// #383: "Suggest retaining walls" on the Site level, over the public hillside fixture. The review opens from the
// Ground section, lists and draws what the core suggests; walls are kept or left out in the list, on the plan and
// from the keyboard, one gets another height, thickness and corner, the kept ones are added as one undo step.
// Then an edit and an undo under the review, 3D, a rejected wall, a plot with nothing to suggest, very many
// suggestions, feet and inches, the dark theme, a phone in Swedish and a tablet. Screenshots: RETAIN_SHOTS=<dir>.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';
import { closeSettings, openSection } from './sections.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-retain-')), houses = new Map<string, string>(), fixtures = join(import.meta.dir, '../fixtures/terrain');
for (const name of ['hillside-walkout', 'garden', 'profile', 'walls-lean']) {
  mkdirSync(join(tmp, name));
  cpSync(join(fixtures, `${name}.yaml`), join(tmp, name, 'house.yaml'));
  houses.set(name, join(tmp, name));
}
{ // very many: 121 raised pads
  const lines: string[] = [];
  for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) {
    const box = (x: number, y: number, w: number) => `[[${x}, ${y}], [${x + w}, ${y}], [${x + w}, ${y + w}], [${x}, ${y + w}]]`, x = i * 8 - 8, y = j * 8 - 8;
    lines.push(`      - {id: p${i}-${j}, name: "<b>Pad</b> ${i}-${j}", points: ${box(x, y, 4)}, closed: true, flat: true, h: 1.5}`, `      - {id: r${i}-${j}, points: ${box(x - 1.5, y - 1.5, 7)}, closed: true, h: 0}`);
  }
  mkdirSync(join(tmp, 'many'));
  writeFileSync(join(tmp, 'many/house.yaml'), `house: Many\nsite:\n  grade: 0\n  plot: [-10, -10, 90, 90]\n  ground: grass\n  terrain:\n    corners: [0, 0, 0, 0]\n    step: 0.5\n    lines:\n${lines.join('\n')}\nfloors:\n  - id: ground\n    z: 0\n    walls:\n      - {from: [95, 95], to: [99, 95], outer: true}\n      - {from: [99, 95], to: [99, 99], outer: true}\n      - {from: [99, 99], to: [95, 95], outer: true}\n`);
  houses.set('many', join(tmp, 'many'));
}
const shots = process.env.RETAIN_SHOTS ?? tmp;
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => houses), errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const walls = (page: Page) => page.evaluate(() => ((window as any).studio.ed.raw.site.features ?? []).filter((f: any) => f.retain) as any[]);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio.ed.ready);
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, [x, y]);
const site = async (page: Page, house: string) => {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=${house}&view=plan`);
  await ready(page);
  await page.evaluate(() => (document.querySelector('#floors [data-site]') as HTMLElement).click());
  await page.waitForFunction(() => (window as any).studio.vp.site);
};
const listed = (page: Page) => page.waitForSelector('.retain-review .retain-list');
const review = async (page: Page) => { await openSection(page, 'plot:ground'); await page.evaluate(() => (document.querySelector('#suggest-retaining') as HTMLElement).click()); await listed(page); };
const kept = (page: Page) => page.$$eval('.retain-list input[type=checkbox]:checked', (l) => l.length);
const rows = (page: Page) => page.$$eval('.retain-list li', (l) => l.length);
/** A row's wall, as the core suggests it, by its number in the list. */
const suggested = (page: Page, n: number) => page.evaluate((n) => { const r = (window as any).studio.tools.retaining.found.rows[n]; return { id: r.id as string, path: r.s.path as [number, number][] }; }, n);
const middle = (path: [number, number][]): [number, number] => [(path[0]![0] + path[1]![0]) / 2, (path[0]![1] + path[1]![1]) / 2];

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  await site(page, 'hillside-walkout');
  const before = await text(page), had = (await walls(page)).length;

  // from House settings, where the ground is shaped
  await openSection(page, 'plot:ground');
  const door = page.locator('.terrain-ground #suggest-retaining');
  await door.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'door-light.png') });
  await door.click();
  await listed(page);
  assert.equal(await rows(page), 4);
  assert.equal(await kept(page), 3);
  assert.match((await page.textContent('.retain-list li:nth-child(2)'))!, /2\. .+ \d\.\d\d m long, up to 1\.42 m high.*slopes \d+ %/);
  assert.match((await page.textContent('.retain-facts'))!, /not an engineer's design.*professional's calculation/);
  // one that would move the ground far from it is held back, with why (#638)
  assert.match((await page.textContent('.retain-list li:has(input:disabled)'))!, /Entry terrace pad.*It cannot be added: The ground farther than 2\.00 m from it would move by 1\.\d+ m/);
  assert.equal(await text(page), before, 'nothing is changed before Add');
  await page.screenshot({ path: join(shots, 'review-light.png') });

  // a click on the plan leaves one out, and back; the space bar does the same in the list
  const first = await suggested(page, 1), [u, v] = await at(page, ...middle(first.path));
  await page.mouse.move(u, v);
  await page.mouse.click(u, v);
  assert.equal(await kept(page), 2);
  assert.equal(await page.isChecked(`[id="retain-keep-${first.id}"]`), false);
  await page.screenshot({ path: join(shots, 'left-out-light.png') });
  await page.mouse.click(u, v);
  assert.equal(await kept(page), 3);
  await page.focus('.retain-list input:enabled');
  await page.keyboard.press('Space');
  assert.equal(await kept(page), 2);
  await page.click('[data-retain=none]');
  assert.ok(await page.isDisabled('[data-retain=add]'));
  await page.click('[data-retain=all]');
  assert.equal(await kept(page), 3);

  // height and thickness: too low is refused beside the field, a higher wall is taken
  await page.click(`[id="retain-change-${first.id}"]`);
  await page.fill('#retain-height', '0.5');
  await page.press('#retain-height', 'Enter');
  assert.match((await page.textContent('.retain-fields'))!, /At least \d\.\d+ m/);
  await page.fill('#retain-height', '1.9');
  await page.press('#retain-height', 'Enter');
  await page.waitForFunction((id) => /up to 1\.90 m high/.test(document.querySelector(`li[data-id="${id}"]`)!.textContent!), first.id);
  await page.fill('#retain-thickness', '35 cm');
  await page.press('#retain-thickness', 'Enter');
  await page.waitForSelector('[data-retain=reset]');
  // a corner dragged: the wall ends there, its heights read again
  const corner = first.path[0]!, [cx, cy] = await at(page, ...corner), [tx, ty] = await at(page, corner[0], corner[1] + 0.5);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move((cx + tx) / 2, (cy + ty) / 2, { steps: 4 });
  await page.mouse.move(tx, ty, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction((id) => /You moved it/.test(document.querySelector(`li[data-id="${id}"]`)!.textContent!), first.id);
  await page.screenshot({ path: join(shots, 'changed-light.png') });
  assert.equal(await text(page), before, 'still nothing changed');
  const changed = await suggested(page, 1);
  assert.notDeepEqual(changed.path[0], corner);
  assert.deepEqual(changed.path[1], first.path[1]);

  // in 3D the walls stand in the ground, and the choices hold
  await page.click('[id="retain-change-' + first.id + '"]');
  await page.click('#views [data-view=floor]');
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
  await page.waitForTimeout(400);
  assert.match((await page.textContent(`li[data-id="${first.id}"]`))!, /You moved it/);
  await page.screenshot({ path: join(shots, 'review-3d.png') });
  await page.click('#views [data-view=plan]');
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'plan');

  // the house changes under the review: a suggestion goes, and comes back with undo, its changes kept
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => { const i = ed.raw.site.terrain.lines.findIndex((l: any) => /entry/i.test(l.name ?? '')); d.remove(['site', 'terrain', 'lines', i]); }); });
  await page.waitForFunction(() => /no longer fit/.test(document.querySelector('.retain-note')?.textContent ?? ''));
  assert.ok(await rows(page) < 4);
  await page.click('#undo');
  await page.waitForFunction(() => document.querySelectorAll('.retain-list li').length === 4);
  assert.match((await page.textContent(`li[data-id="${first.id}"]`))!, /1\.90 m high/);
  assert.equal(await text(page), before);

  // Escape: out, nothing changed, and what was chosen is forgotten
  await page.keyboard.press('Escape');
  await page.waitForSelector('.retain-review', { state: 'detached' });
  assert.equal(await text(page), before);
  await review(page);
  assert.doesNotMatch((await page.textContent('.retain-list'))!, /You moved it/);

  // Enter adds the kept ones: one undo step
  await page.click(`[id="retain-change-${first.id}"]`);
  await page.fill('#retain-height', '1.9');
  await page.press('#retain-height', 'Enter');
  await page.waitForFunction((id) => /up to 1\.90 m high/.test(document.querySelector(`li[data-id="${id}"]`)!.textContent!), first.id);
  const last = await suggested(page, 3);
  await page.focus(`[id="retain-keep-${last.id}"]`);
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => (window as any).studio.ed.raw.site.features.filter((f: any) => f.retain).length === n, had + 2);
  const added = await walls(page);
  assert.ok(!added.some((w) => w.id === last.id), 'the one left out is not there');
  assert.ok(added.find((w) => w.id === first.id).height > 0.3, 'the higher wall has its parapet');
  await page.waitForSelector('.retain-review', { state: 'detached' });
  await ready(page);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.error), null);
  await page.screenshot({ path: join(shots, 'added-light.png') });
  await page.click('#undo');
  assert.equal(await text(page), before, 'one undo takes them all away');

  // the Fences tool offers it with Garden wall
  await page.click('#tools [data-tool=fences]');
  assert.ok(await page.isHidden('#site-retaining'));
  await page.click('#site-types [data-value=wall]');
  await page.click('#site-retaining');
  await listed(page);

  // a wall that cannot be built is listed with why, and never added
  await site(page, 'garden');
  await review(page);
  const bad = await page.$$eval('.retain-list input:disabled', (l) => l.length);
  assert.equal(bad, 2);
  assert.match((await page.textContent('.retain-list'))!, /It cannot be added: It (goes outside|crosses|runs through)/);
  assert.equal(await kept(page), await rows(page) - bad);
  await page.screenshot({ path: join(shots, 'rejected-light.png') });

  // the exact set is looked at when it is added (#638): without one wall another would move the ground, so nothing is added
  await site(page, 'walls-lean');
  await review(page);
  const lean = await text(page);
  assert.equal(await kept(page), 3);
  await page.uncheck('[id="retain-keep-rw-p1-105"]');
  await page.click('[data-retain=add]');
  await page.waitForSelector('.retain-list li.held');
  assert.equal(await text(page), lean, 'nothing is added');
  assert.match((await page.textContent('.retain-note'))!, /Nothing was added\. Leave out or change: \d\. Pad 1/);
  assert.match((await page.textContent('li[data-id="rw-p0-80"].held'))!, /With the other walls added too, the ground farther than 2\.00 m from it would move by 0\.\d+ m/);
  assert.ok(await page.isChecked('[id="retain-keep-rw-p0-80"]'));
  await page.screenshot({ path: join(shots, 'held-light.png') });
  await page.focus('[id="retain-keep-rw-p1-105"]');      // Enter is held back the same way
  await page.keyboard.press('Enter');
  assert.equal(await text(page), lean);
  await page.uncheck('[id="retain-keep-rw-p0-80"]');
  assert.equal(await page.$('.retain-list li.held'), null, 'a new choice, a new look');
  assert.equal(await page.textContent('.retain-note'), '');
  await page.click('[data-retain=add]');
  await page.waitForSelector('.retain-review', { state: 'detached' });
  assert.equal((await walls(page)).length, 1);

  // nothing to suggest is said; and terrain taken away under the review
  await site(page, 'profile');
  await openSection(page, 'plot:ground');
  await page.evaluate(() => (document.querySelector('#suggest-retaining') as HTMLElement).click());
  await page.waitForFunction(() => /No retaining walls to suggest/.test(document.querySelector('.retain-summary')?.textContent ?? ''));
  await page.screenshot({ path: join(shots, 'none-light.png') });
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['site', 'terrain'])));
  await page.waitForFunction(() => /The plot is flat/.test(document.querySelector('.retain-summary')?.textContent ?? ''));
  await openSection(page, 'plot:ground');
  assert.equal(await page.$('#suggest-retaining'), null, 'no button without terrain');
  await closeSettings(page);

  // very many: the page stays quick, a name in the file stays text
  await site(page, 'many');
  await page.evaluate(() => {
    const w = window as any; w.longest = 0; let last = performance.now();
    const tick = () => { const now = performance.now(); w.longest = Math.max(w.longest, now - last); last = now; w.ticking = requestAnimationFrame(tick); };
    tick();
  });
  await review(page);
  await page.waitForTimeout(200);
  const many = await rows(page), longest = Math.round(await page.evaluate(() => { cancelAnimationFrame((window as any).ticking); return (window as any).longest; }));
  console.log(`${many} suggestions: longest frame ${longest} ms`);
  assert.ok(many > 100);
  assert.equal(await page.$('.retain-list li b b'), null);
  assert.match((await page.textContent('.retain-list li'))!, /<b>Pad<\/b>/);
  await page.screenshot({ path: join(shots, 'many-light.png') });
  // more than one batch of commands holds, and still one undo step
  const bare = await text(page);
  const watch = () => page.evaluate(() => {
    const w = window as any; w.longest = 0; let last = performance.now();
    const tick = () => { const now = performance.now(); w.longest = Math.max(w.longest, now - last); last = now; w.ticking = requestAnimationFrame(tick); };
    tick();
  }), longestFrame = () => page.evaluate(() => { cancelAnimationFrame((window as any).ticking); return Math.round((window as any).longest); });
  // left on the way: nothing is added
  await page.click('[data-retain=add]');
  await page.waitForFunction(() => /Adding [1-9]\d* of \d+ walls…/.test(document.querySelector('.retain-summary')!.textContent!));
  assert.ok(await page.isDisabled('[data-retain=add]'));
  await page.keyboard.press('Escape');
  await page.waitForSelector('.retain-review', { state: 'detached' });
  await page.waitForTimeout(300);
  assert.equal(await text(page), bare);
  await review(page);
  const t0 = Date.now();
  await watch();
  await page.click('[data-retain=add]');
  await page.waitForFunction(() => /Adding 1\d\d of \d+ walls…/.test(document.querySelector('.retain-summary')!.textContent!), undefined, { timeout: 60_000 });
  const busy = await longestFrame();
  await page.waitForSelector('.retain-review', { state: 'detached', timeout: 60_000 });
  console.log(`${many} walls added in ${Date.now() - t0} ms, longest frame on the way ${busy} ms`);
  assert.equal((await walls(page)).length, many);
  await page.click('#undo');
  assert.equal(await text(page), bare);

  // dark, in feet and inches
  const darkCtx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
  await darkCtx.addInitScript(() => localStorage.setItem('home-studio:theme', 'dark'));
  const dark = await darkCtx.newPage();
  await site(dark, 'hillside-walkout');
  await dark.evaluate(() => { const s = document.querySelector('#units-choice') as HTMLSelectElement; s.value = 'ft-in'; s.dispatchEvent(new Event('change')); });
  await dark.waitForFunction(() => (window as any).studio?.ed.ready);
  if (!await dark.evaluate(() => (window as any).studio.vp.site)) await site(dark, 'hillside-walkout');
  await review(dark);
  await dark.click('.retain-list [data-retain=change]');
  assert.match((await dark.textContent('.retain-list li'))!, /\d+′|\d+'/);
  await dark.screenshot({ path: join(shots, 'review-dark-feet.png') });

  // a phone in Swedish, by touch; and a tablet
  for (const [name, viewport] of [['phone', { width: 390, height: 780 }], ['tablet', { width: 820, height: 1100 }]] as const) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    if (name === 'phone') await ctx.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
    const p = await ctx.newPage();
    await site(p, 'hillside-walkout');
    await review(p);
    await p.waitForTimeout(300);
    await p.screenshot({ path: join(shots, `review-${name}.png`) });
    if (name === 'phone') assert.match((await p.textContent('.retain-summary'))!, /3 av 4 föreslagna stödmurar tas med/);
    const w = await suggested(p, 1), [a, b] = await at(p, ...middle(w.path));
    await p.touchscreen.tap(a, b);
    await p.waitForFunction(() => document.querySelectorAll('.retain-list input[type=checkbox]:checked').length === 2);
    const fits = await p.evaluate(() => {
      const bar = document.querySelector('#context-bar')!.getBoundingClientRect(), vp = document.querySelector('#viewport')!.getBoundingClientRect(), add = document.querySelector('[data-retain=add]')!.getBoundingClientRect();
      return { side: document.documentElement.scrollWidth <= innerWidth, bar: Math.round(bar.height / vp.height * 100), add: Math.round(add.height), within: bar.left >= vp.left && bar.right <= vp.right };
    });
    assert.ok(fits.side && fits.bar <= 50 && fits.add >= 40 && fits.within, `${name}: ${JSON.stringify(fits)}`);
    await p.tap('.retain-list [data-retain=change]');
    await p.waitForSelector('#retain-height');
    await p.screenshot({ path: join(shots, `change-${name}.png`) });
    await p.evaluate(() => { document.querySelector('#context-bar')!.scrollTop = 0; });
    await p.tap('[data-retain=add]');
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.features.filter((f: any) => f.retain).length === n, had + 2);
  }

  assert.deepEqual(errors, []);
  console.log('retaining ok');
} finally {
  await browser.close();
  server.stop(true);
}
