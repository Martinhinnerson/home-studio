// Dimensions that follow what they measure (#440): drawn with the Dimension tool on wall faces and opening
// edges, following an edit, the unlinked kind, dragging the line, own text, broken and linked again, delete
// and undo, never twice. bun test/browser/linked-dims.ts  (SHOTS=<folder> for screenshots)
import { strict as assert } from 'node:assert';
import { chromium, serveEditor } from './guard.ts';
import type { Page } from './guard.ts';

const shots = process.env.SHOTS;
const server = serveEditor(() => new Map([['workshop', process.cwd() + '/test/fixtures/editor']]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const frames = (page: Page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
const ready = async (page: Page) => { await page.waitForFunction(() => (window as any).studio?.ed.ready); await frames(page); };
/** A client point of a house point on the plan. */
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio, rect = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [u + rect.left, v + rect.top] as [number, number];
}, [x, y]);
const click = async (page: Page, x: number, y: number) => { await page.mouse.click(...await at(page, x, y)); await frames(page); };
const linked = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].dimensions?.linked ?? []);
const free = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].plan_dimensions ?? []);
const value = (page: Page) => page.evaluate(() => (window as any).studio.ed.house.floors[0].dimensions?.linked?.[0]?.value ?? null);
const shown = (page: Page) => page.locator('#plan-autodims g[data-kind=linked]');
const figure = () => '#plan-autodims g[data-key=d1] text';
const tool = async (page: Page, name: string) => {
  if (name === 'dimension' && await page.isVisible('#tools-more')) await page.click('#tools-more');
  await page.click(`#tools [data-tool=${name}]`);
};
const undo = async (page: Page) => { await page.click('#undo'); await ready(page); };
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const edit = async (page: Page, body: string) => {
  await page.evaluate((body) => (window as any).studio.ed.edit(new Function('d', body)), body);
  await ready(page);
};

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => { throw e; });
  await page.goto(server.url + '?example=workshop&view=plan');
  await ready(page);
  await edit(page, `d.set(['floors', 0, 'walls', 0, 'openings'], [{ type: 'window', offset: 1, width: 1.2 }]);`);
  const half = await page.evaluate(() => (window as any).studio.ed.house.floors[0].walls[0].line[2] / 2);

  // draw: the inside face of the west wall to the inside face of the east wall
  await tool(page, 'dimension');
  await page.mouse.move(...await at(page, half, 1));
  await frames(page);
  await shot(page, 'hover-face');
  assert((await page.textContent('#viewport'))!.includes('Wall face'), 'says what it sticks to');
  await click(page, half, 1);
  await click(page, 6 - half, 1);
  await click(page, 3, 3);
  await ready(page);
  const [d] = await linked(page);
  assert(d.a.wall && d.b.wall && d.a.face && d.b.face, 'saved by id: ' + JSON.stringify(d));
  assert(Math.abs(await value(page) - (6 - 2 * half)) < 0.001);
  assert(Math.abs(Math.abs(d.offset) - 1) < 0.06, 'the line stands where it was put: ' + d.offset);
  assert.equal((await free(page)).length, 0);
  assert.equal(await shown(page).count(), 1, 'shown with automatic dimensions off');
  const was = await page.textContent(figure());

  // follows the east wall, and undo
  await edit(page, `d.set(['floors', 0, 'walls', 0, 'to'], [7, 0]); d.set(['floors', 0, 'walls', 1, 'from'], [7, 0]);
    d.set(['floors', 0, 'walls', 1, 'to'], [7, 4]); d.set(['floors', 0, 'walls', 2, 'from'], [7, 4]);`);
  assert(Math.abs(await value(page) - (7 - 2 * half)) < 0.001);
  assert.notEqual(await page.textContent(figure()), was);
  await undo(page);
  assert.equal(await page.textContent(figure()), was);

  // nothing to stick to: the hand-drawn kind, and it says so
  await click(page, 1.2, 1.5);
  await click(page, 4.6, 1.5);
  assert((await page.textContent('#app, body'))!.includes('will not follow'));
  await click(page, 3, 1.2);
  await ready(page);
  assert.equal((await free(page)).length, 1);
  assert.equal((await linked(page)).length, 1);

  // select, drag the line out, one undo step
  await tool(page, 'select');
  const from = await at(page, 1.5, 3), to = await at(page, 1.5, 3.5);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 5 });
  await page.mouse.up();
  await ready(page);
  const moved = (await linked(page))[0].offset;
  assert(Math.abs(Math.abs(moved) - 1.5) < 0.06, 'dragged to ' + moved);
  await undo(page);
  assert.equal((await linked(page))[0].offset, d.offset);

  // offset and own text in the bar; Backspace in the field edits the field only
  await click(page, 1.5, 3);
  await page.fill('#autodim-bar [data-act=text]', 'clear width!');
  await page.press('#autodim-bar [data-act=text]', 'Backspace');
  await page.press('#autodim-bar [data-act=text]', 'Enter');
  await ready(page);
  assert.equal((await linked(page))[0].text, 'clear width');
  assert.equal(await page.textContent(figure()), 'clear width');
  assert(await page.locator('#plan-autodims g.own').count());
  assert((await page.textContent('#autodim-bar'))!.includes('Own text'));
  await shot(page, 'selected-own-text');
  await page.click('#autodim-bar [data-act=measured]');
  await ready(page);
  assert.equal(await page.textContent(figure()), was);
  await page.fill('#autodim-bar [data-act=offset]', '1.5');
  await page.press('#autodim-bar [data-act=offset]', 'Enter');
  await ready(page);
  assert.equal((await linked(page))[0].offset, 1.5);
  await undo(page);
  await undo(page);
  assert.equal((await linked(page))[0].text, 'clear width');
  await undo(page);

  // never twice with the automatic ones on
  await page.click('#plan-layers summary');
  await page.setChecked('#auto-dims', true);
  await page.click('#plan-layers summary');
  await frames(page);
  assert.equal(await shown(page).count(), 1);
  assert.equal(await page.locator('#plan-autodims g[data-key=d1]').count(), 1);
  assert.equal(await page.locator('#plan-autodims text').filter({ hasText: was! }).count(), 1, 'no automatic chain repeats it');
  await shot(page, 'with-automatic');
  await page.click('#plan-layers summary');
  await page.setChecked('#auto-dims', false);
  await page.click('#plan-layers summary');
  await frames(page);

  // the east wall goes: broken, says why
  await edit(page, `d.remove(['floors', 0, 'walls', 1]);`);
  assert.equal(await value(page), null);
  assert.equal(await page.locator('#plan-autodims g.broken').count(), 1);
  assert.equal(await page.textContent(figure()), '?');
  const q = (await page.locator(figure()).boundingBox())!;
  await page.mouse.click(q.x + q.width / 2, q.y + q.height / 2);
  await frames(page);
  assert((await page.textContent('#autodim-bar'))!.includes('the wall it measured is gone'));
  await shot(page, 'broken');

  // link again: the west face to the window's near edge
  await page.click('#autodim-bar [data-act=relink]');
  await frames(page);
  await click(page, 3, 2.6);
  assert.equal(await value(page), null, 'a free point is refused');
  await click(page, half, 2);
  await click(page, 1, 0);
  await ready(page);
  const [again] = await linked(page);
  assert(again.id === 'd1' && (again.a.opening || again.b.opening), JSON.stringify(again));
  assert(Math.abs(await value(page) - (1 - half)) < 0.001);
  await shot(page, 'linked-again');
  await undo(page);
  assert.equal(await value(page), null);

  // delete the broken one, and undo
  await tool(page, 'select');
  const b = (await page.locator(figure()).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.click('#autodim-bar [data-act=delete]');
  await ready(page);
  assert.equal((await linked(page)).length, 0);
  assert.equal(await shown(page).count(), 0);
  await undo(page);
  assert.equal(await shown(page).count(), 1);
  await undo(page);                                    // the wall is back
  await click(page, 1.5, 3);
  await page.keyboard.press('Delete');
  await ready(page);
  assert.equal((await linked(page)).length, 0);
  assert.equal((await free(page)).length, 1, 'the hand-drawn one stays');
  await undo(page);

  // phone width, with a saved one selected
  await page.setViewportSize({ width: 390, height: 780 });
  await frames(page);
  await page.click('#fit').catch(() => {});
  await page.keyboard.press('f');
  await ready(page);
  await page.waitForTimeout(400);
  await click(page, 1.5, 3);
  assert(await page.locator('#autodim-bar').isVisible());
  await shot(page, 'phone');
  console.log('linked-dims ok');
} finally {
  await browser.close();
  server.stop(true);
}
