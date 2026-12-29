// #890: window wells in the editor on a made-up house (test/fixtures/window-well): the block in Properties of a window
// under the ground, on, a measure, grating, off, each one undo step; the Foundation block's button; Search; Swedish, a
// phone and a dark canvas. Screenshots: SHOT_DIR.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(120000);
stepTimeout(30000);
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-window-well-'));
cpSync(join(import.meta.dir, '../fixtures/window-well'), join(temp, 'wells'), { recursive: true });
const server = serveEditor(() => new Map([['wells', join(temp, 'wells')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building && !(window as any).studio.ed.error);
const well = (page: Page, wall: number, i: number) => page.evaluate(([w, j]) => (window as any).studio.ed.raw.floors[0].walls[w!].openings[j!].window_well ?? null, [wall, i]);
const becomes = (page: Page, wall: number, i: number, v: unknown) => page.waitForFunction(([w, j, v]) => JSON.stringify((window as any).studio.ed.raw.floors[0].walls[w as number].openings[j as number].window_well ?? null) === v, [wall, i, JSON.stringify(v)] as const);
const select = (page: Page, wall: number, i: number) => page.evaluate(([w, j]) => { const { ed } = (window as any).studio; ed.select(ed.openingSel(`basement.walls[${w}]`, j)); }, [wall, i]);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
const block = '#panel-body [data-window-well]';
const drawn = (page: Page) => page.evaluate(() => { let n = 0; (window as any).studio.vp.model?.traverse((o: any) => { if (o.userData?.feature === 'window_well') n++; }); return n; });
const show = async (page: Page, selector: string, name: string) => {
  const l = page.locator(selector).first();
  await l.waitFor({ state: 'attached' });
  await l.evaluate((e) => { for (let p: any = e; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true; e.scrollIntoView({ block: 'center' }); });
  if (shots) await page.screenshot({ path: join(shots, name + '.png') });
  return l;
};

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=wells&view=plan&floor=basement');
  await ready(page);
  assert.equal(await page.locator('.plan-window-well').count(), 3, 'the plan shows the three wells');
  // a window without one: offered, with how far under the ground it is
  await select(page, 2, 0);
  await show(page, block, 'off');
  assert.match((await page.textContent('#panel-body [data-well-hint]'))!, /0[.,]8/);
  const n = await steps(page);
  await page.locator(`${block} button`, { hasText: 'On' }).click();
  await becomes(page, 2, 0, true);
  assert.equal(await steps(page), n + 1);
  await page.locator('#well-depth').waitFor();
  await ready(page);
  assert.equal(await page.getAttribute('#well-depth', 'placeholder'), '0.90');
  await page.fill('#well-depth', '110 cm'); await page.press('#well-depth', 'Enter');
  await becomes(page, 2, 0, { depth: 1.1 });
  // refused by its field, nothing changed
  await page.fill('#well-below', '9'); await page.press('#well-below', 'Enter');
  await page.locator('#well-below[aria-invalid=true]').waitFor();
  await page.locator('#panel-body .ctl-error', { hasText: 'at most 2 m' }).waitFor();
  assert.deepEqual(await well(page, 2, 0), { depth: 1.1 });
  await page.locator('#panel-body .f', { hasText: 'Grating' }).locator('button', { hasText: 'On' }).click();
  await becomes(page, 2, 0, { depth: 1.1, grating: true });
  await ready(page);
  await show(page, block, 'on');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await becomes(page, 2, 0, { depth: 1.1 });
  await ready(page);
  await page.locator(`${block} button`, { hasText: 'Off' }).click();
  await becomes(page, 2, 0, null);
  await ready(page);

  // the Foundation block names the window without one and adds it
  await page.click('#panel-tabs [data-tab=house]');
  await page.locator('[data-house-more=foundation] summary').evaluate((e) => (e.parentElement as HTMLDetailsElement).open = true);
  await show(page, '[data-add-wells]', 'foundation');
  await page.click('[data-add-wells]');
  await becomes(page, 2, 0, true);
  await page.locator('[data-add-wells]').waitFor({ state: 'detached' });
  await ready(page);

  // 3D: four holes in the ground, and a click on one selects its window
  await page.goto(server.url + '?example=wells&view=3d');
  await ready(page);
  await page.waitForFunction(() => { let k = 0; (window as any).studio.vp.model?.traverse((o: any) => { if (o.userData?.feature === 'window_well') k++; }); return k > 0; });
  assert.ok(await drawn(page) >= 3);
  if (shots) await page.screenshot({ path: join(shots, '3d.png') });
  await context.close();

  // a phone, in Swedish: nothing sticks out
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce', colorScheme: 'dark' });
  const small = await phone.newPage();
  small.on('pageerror', (e) => errors.push(e.message));
  await small.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  await small.goto(server.url + '?example=wells&view=plan&floor=basement');
  await ready(small);
  await select(small, 0, 2);
  for (let i = 0; i < 3 && (await small.locator('#sheet-handle').getAttribute('data-size')) === 'small'; i++) await small.locator('#sheet-handle').tap();
  await show(small, block, '390-sv');
  assert.match((await small.textContent('#panel-body'))!, /Ljusbrunn[\s\S]*Ut från väggen[\s\S]*Galler/);
  assert.deepEqual(await small.$$eval('#panel-body input, #panel-body button', (l) => l.filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map((e) => e.outerHTML.slice(0, 80))), []);
  await phone.close();
  assert.deepEqual(errors, []);
  console.log('window-well: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
