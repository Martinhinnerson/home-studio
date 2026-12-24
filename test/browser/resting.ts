// Small things stand on the furniture under them (#492): bun test/browser/resting.ts (installed Chrome or CHROME_PATH).
// The Devices tool puts a table lamp on a table; dragged to a lower table it takes that height; a table that is dragged, nudged or
// turned takes its lamp along, in one undo step. Screenshots go to SHOTS when it is set.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const config = mkdtempSync(join(tmpdir(), 'resting-config-'));
process.env.HOME_STUDIO_CONFIG = config;
const { chromium, deadline, serveEditor } = await import('./guard.ts');
type Page = import('./guard.ts').Page;
deadline(120_000);

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'resting-house-'));
copyFileSync(join(import.meta.dir, '../fixtures/resting/house.yaml'), join(dir, 'house.yaml'));
const server = serveEditor(() => new Map([['resting', dir]]), 0);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

type P = [number, number];
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const floor = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const lamp = async (page: Page) => (await floor(page)).lamps[0];
const table = async (page: Page, id: string) => (await floor(page)).furniture.find((f: any) => f.id === id);
const at = (page: Page, p: P) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return { x: u + r.left, y: v + r.top };
}, p);
const click = async (page: Page, p: P) => { const q = await at(page, p); await page.mouse.click(q.x, q.y); await ready(page); };
const drag = async (page: Page, a: P, b: P) => {
  const p = await at(page, a), q = await at(page, b);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 4 });
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
  await ready(page);
};
const tool = (page: Page, name: string) => page.locator(`#tools [data-tool=${name}]`).click();
const undo = async (page: Page) => { await page.keyboard.press('Control+z'); await ready(page); };
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const near = (a: number[], b: number[], d = 0.06) => assert.ok(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) <= d, `${a} is not at ${b}`);

const errors: string[] = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 850 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=resting&view=plan`);
  await ready(page);

  // the Devices tool: a table lamp on the dining table, and one on the bare floor at the usual height
  await tool(page, 'devices');
  await page.getByRole('combobox', { name: 'Kind' }).first().selectOption('table');
  await click(page, [2.3, 2]);
  assert.equal((await lamp(page)).z, 0.74, 'on the dining table');
  near((await lamp(page)).at, [2.3, 2]);
  const placed = await yaml(page);

  // dragged with the Devices tool to the coffee table, and back in one step
  await drag(page, [2.3, 2], [5.5, 2]);
  assert.equal((await lamp(page)).z, 0.4, 'on the coffee table');
  await undo(page);
  assert.equal(await yaml(page), placed, 'one undo step');

  // the same with the Select tool, on the selected lamp
  await tool(page, 'select');
  await click(page, [2.3, 2]);
  await drag(page, [2.3, 2], [5.5, 2]);
  near((await lamp(page)).at, [5.5, 2], 0.2);
  assert.equal((await lamp(page)).z, 0.4, 'Select tool');
  await undo(page);
  assert.equal(await yaml(page), placed);

  // the table is dragged: the lamp comes along at its height
  await click(page, [1.5, 2]);
  await drag(page, [1.5, 2], [1.5, 4]);
  const t1 = await table(page, 'dining'), l1 = await lamp(page);
  near(t1.at, [2, 4], 0.2);
  near([l1.at[0] - t1.at[0], l1.at[1] - t1.at[1]], [0.3, 0], 0.002);
  assert.equal(l1.z, 0.74);
  await shot(page, 'moved-plan');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await ready(page);
  await page.waitForTimeout(600);
  await shot(page, 'moved-3d');
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await ready(page);
  await undo(page);
  assert.equal(await yaml(page), placed, 'table and lamp back in one step');

  // arrows and R take it along too
  await click(page, [1.5, 2]);
  await page.keyboard.press('ArrowRight');
  await ready(page);
  const t2 = await table(page, 'dining'), l2 = await lamp(page);
  assert.ok(t2.at[0] > 2);
  near([l2.at[0] - t2.at[0], l2.at[1] - t2.at[1]], [0.3, 0], 0.002);
  await undo(page);
  await page.keyboard.press('r');
  await ready(page);
  const l3 = await lamp(page);
  near(l3.at, [2, 2.3], 0.002);
  assert.equal(l3.rot, undefined);
  await undo(page);
  assert.equal(await yaml(page), placed);

  // and so does the context menu's Turn
  const q = await at(page, [1.5, 2]);
  await page.mouse.click(q.x, q.y, { button: 'right' });
  await page.locator('#context-menu [data-action=turn]').click();
  await ready(page);
  near((await lamp(page)).at, [2, 2.3], 0.002);
  await undo(page);
  assert.equal(await yaml(page), placed);

  // a copy of the table is only the table
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await click(page, [1.5, 2]);
  await page.keyboard.down(mod);
  await drag(page, [1.5, 2], [1.5, 4.5]);
  await page.keyboard.up(mod);
  const f = await floor(page);
  assert.equal(f.furniture.length, 3);
  assert.equal(f.lamps.length, 1);
  near(f.lamps[0].at, [2.3, 2]);

  assert.deepEqual(errors, []);
  console.log('Small things stand on the furniture under them, and move with it');
} finally {
  await browser.close();
  server.stop(true);
  for (const d of [config, dir]) rmSync(d, { recursive: true, force: true });
}
