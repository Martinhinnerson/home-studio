// #226: the floor above or below under the plan. The Layers menu shows each with its own strength; the Walls and Floor
// opening tools snap to its walls and its stair, the pointer says which floor, and Alt or the switch turns that off.
// The other floor takes no clicks and is never changed; nothing is written for the view. Then dark, Swedish, a phone.
// Run with bun test/browser/other-floors.ts. Screenshots: OTHER_FLOORS_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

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
const dir = mkdtempSync(join(tmpdir(), 'hs-floors-')), shots = process.env.OTHER_FLOORS_SHOTS ?? dir;
mkdirSync(join(dir, 'house'), { recursive: true });
mkdirSync(shots, { recursive: true });
writeFileSync(join(dir, 'house/house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['made-up', join(dir, 'house')]])), errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const raw = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, [x, y]);
/** `px` screen pixels to the right of and below a point of the house. */
const near = async (page: Page, x: number, y: number, px = 0) => { const [u, v] = await at(page, x, y); return [u + px, v + px] as [number, number]; };
const open = async (page: Page, more = '') => {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=made-up&view=plan${more}`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
};
const go = async (page: Page, name: string) => {
  await page.click(`#floors >> text=${name}`);
  await page.waitForFunction((n) => { const { vp, ed } = (window as any).studio; return ed.house.floors[vp.floor]?.name === n; }, name);
  // the Layers menu says which floors are beside it from the next drawn frame on
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
};
const menu = async (page: Page, on: boolean) => page.evaluate((on) => { (document.querySelector('#plan-layers') as HTMLDetailsElement).open = on; }, on);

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
  await phone.locator('#display-toggle').tap();
  await phone.locator('#plan-layers summary').tap();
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
