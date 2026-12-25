// The plan's automatic dimensions (#434): on and off, following an edit, hide, move, bring back, undo, and
// out of the way of objects and of clicks when off. bun test/browser/plan-dims.ts
import { strict as assert } from 'node:assert';
import { chromium, serveEditor } from './guard.ts';
import type { Page } from './guard.ts';

const server = serveEditor(() => new Map([['workshop', process.cwd() + '/test/fixtures/editor']]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const frames = (page: Page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
const ready = async (page: Page) => { await page.waitForFunction(() => (window as any).studio?.ed.ready); await frames(page); };
const block = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].dimensions ?? null);
const selected = (page: Page) => page.evaluate(() => (window as any).studio.ed.selection?.label ?? null);
/** A client point of a house point on the plan. */
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio, rect = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [u + rect.left, v + rect.top] as [number, number];
}, [x, y]);
const dim = (key: string) => `#plan-autodims g[data-key="${key}"]`;
const figure = async (page: Page, key: string) => {
  const b = (await page.locator(dim(key) + ' text').first().boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as [number, number];
};
async function toggle(page: Page, on: boolean) {
  await page.click('#plan-layers summary');
  await page.setChecked('#auto-dims', on);
  await page.click('#plan-layers summary');
  await frames(page);
}
async function undo(page: Page) { await page.click('#undo'); await ready(page); }

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.url + '?example=workshop&view=plan');
  await ready(page);
  const shown = () => page.locator('#plan-autodims g[data-key]').count();
  assert.equal(await shown(), 0, 'off by default');
  const below = await at(page, 3, -0.4);
  await page.mouse.click(...below);
  await frames(page);
  assert(await page.locator('#autodim-bar').isHidden());

  await toggle(page, true);
  assert(await page.locator(dim('overall:s')).count());
  assert(await page.locator(dim('room:studio:w')).count());
  const length = () => page.locator(dim('overall:s') + ' text').textContent();
  const was = await length();

  // follows an edit and its undo
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => {
    d.set(['floors', 0, 'walls', 0, 'to'], [7, 0]);
    d.set(['floors', 0, 'walls', 1, 'from'], [7, 0]);
    d.set(['floors', 0, 'walls', 1, 'to'], [7, 4]);
    d.set(['floors', 0, 'walls', 2, 'from'], [7, 4]);
  }));
  await ready(page);
  assert.notEqual(await length(), was);
  await undo(page);
  assert.equal(await length(), was);

  // hide with the bar, undo, hide with Delete, bring back from the Layers menu
  await page.mouse.click(...await figure(page, 'overall:s'));
  await page.click('#autodim-bar [data-act=hide]');
  await ready(page);
  assert.equal(await page.locator(dim('overall:s')).count(), 0);
  assert.equal(await page.locator(dim('ext:s')).count(), 0, 'no copy takes its place');
  assert((await block(page)).hide.includes('overall:s'));
  await undo(page);
  assert.equal(await block(page), null);
  await page.mouse.click(...await figure(page, 'overall:s'));
  await page.keyboard.press('Escape');
  await frames(page);
  assert(await page.locator('#autodim-bar').isHidden());
  // the line beside the number: the number itself opens the length field (#453), which keeps the keys
  const [nx, ny] = await figure(page, 'overall:s');
  await page.mouse.click(nx + 70, ny + 8);
  await page.keyboard.press('Delete');
  await ready(page);
  assert.equal(await page.locator(dim('overall:s')).count(), 0);
  await page.click('#plan-layers summary');
  await page.click('#auto-dims-show');
  await ready(page);
  await page.click('#plan-layers summary');
  assert(await page.locator(dim('overall:s')).count());
  assert.equal(await block(page), null);
  await undo(page);
  await undo(page);

  // drag further out: one undo step
  const [x, y] = await figure(page, 'overall:s');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 30, { steps: 5 });
  await page.mouse.up();
  await ready(page);
  assert((await block(page)).adjust['overall:s'].offset > 0.1);
  assert((await figure(page, 'overall:s'))[1] > y + 15);
  await page.mouse.click(...await figure(page, 'overall:s'));
  await page.click('#autodim-bar [data-act=reset]');
  await ready(page);
  assert.equal(await block(page), null);
  await undo(page);
  await undo(page);
  assert.equal(await block(page), null);
  assert(await page.evaluate(() => !(window as any).studio.ed.history.canUndo));

  // an object under the same point goes first
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'dimensions'], { adjust: { 'room:studio:w': { at: 2 } } })));
  await ready(page);
  await page.mouse.click(...await at(page, 2.7, 2));
  assert.match(await selected(page) ?? '', /Cabinet/i);
  await frames(page);
  assert(await page.locator('#autodim-bar').isHidden());
  await page.mouse.click(...await at(page, 1, 2));
  assert.equal(await selected(page), null);
  await page.waitForSelector('#autodim-bar:not([hidden])');   // placed with the next frame
  await page.mouse.click(...await at(page, 3, 0));     // the south wall
  assert.match(await selected(page) ?? '', /wall|vägg/i);
  await frames(page);
  assert(await page.locator('#autodim-bar').isHidden());

  // off again: nothing drawn, and a click where a line was is just empty floor
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await toggle(page, false);
  assert(await page.locator('#plan-autodims').isHidden());
  await page.mouse.click(...await at(page, 1, 2));
  await frames(page);
  assert(await page.locator('#autodim-bar').isHidden());
  assert.equal(await selected(page), null);
  await page.close();

  // phone: a tap selects, the view stays draggable
  const phone = await (await browser.newContext({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true })).newPage();
  phone.setDefaultTimeout(8000);
  await phone.goto(server.url + '?example=workshop&view=plan');
  await ready(phone);
  await phone.locator('#display-toggle').tap();      // the view's switches are behind one button on a phone (#577)
  await toggle(phone, true);
  await phone.locator('#display-toggle').tap();
  await phone.touchscreen.tap(...await figure(phone, 'room:studio:w'));
  await phone.locator('#autodim-bar [data-act=hide]').click();
  await ready(phone);
  assert.equal(await phone.locator(dim('room:studio:w')).count(), 0);
} finally {
  await browser.close();
  server.stop(true);
}
console.log('plan-dims ok');
