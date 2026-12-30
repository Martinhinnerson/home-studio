// The kitchen builder in the editor (#945): cabinets placed from the Furniture tab beside each other make a kitchen
// run against the wall, and its Kitchen run section in Properties swaps a kind, sets a standard and a typed width,
// moves one, adds one beside it and shows the parts list, each one undo step. Run with bun tools/browser.ts kitchen-run.
// Screenshots: KITCHEN_RUN_SHOTS (default a temporary folder), desk.png at 1440 px wide and phone.png at 390 px.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(150_000);
const shots = process.env.KITCHEN_RUN_SHOTS ?? await mkdtemp(join(tmpdir(), 'kitchen-run-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const cabinets = () => page.evaluate(() => ((window as any).studio.ed.raw.floors[0].furniture as any[]).filter((f) => f.type === 'kitchen_unit'));
  const point = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const place = async (card: string, x: number, y: number) => {
    await page.click('#panel-tabs [data-tab=furniture]');
    await page.click(`[data-place="${card}"]`);
    const p = await point(x, y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
    await ready();
  };
  const properties = () => page.click('#panel-tabs [data-tab=properties]').catch(() => {});
  const press = async (act: string) => { await properties(); await page.click(`[data-kitchen="${act}"]`); await ready(); };
  const order = async () => (await page.evaluate(() => {
    const raw = (window as any).studio.ed.raw;
    return raw.floors[0].furniture.filter((f: any) => f.run === 'kitchen').sort((a: any, b: any) => b.at[0] - a.at[0]).map((f: any) => `${f.unit}:${f.size[0]}`);
  }));

  // two cabinets beside each other, a little off the back wall (y = 0): a run, backs on the wall's inner face
  await place('kitchen_unit:drawers', 4, 0.5);
  assert.equal((await cabinets())[0].run, undefined, 'one alone is loose');
  await properties();
  assert.ok(await page.locator('[data-kitchen=start]').isVisible(), 'a loose cabinet can start a run');
  await place('kitchen_unit:drawers', 3.45, 0.5);
  await place('kitchen_unit:doors', 2.8, 0.5);
  let all = await cabinets();
  assert.deepEqual(all.map((c) => c.run), ['kitchen', 'kitchen', 'kitchen'], 'placed beside, they joined one run');
  const face = all[0].at[1] - all[0].size[1] / 2;
  assert.ok(face > 0.01 && face < 0.2, `backs on the wall's inner face, not its middle: ${face}`);
  assert.deepEqual(await order(), ['base_drawers:0.6', 'base_drawers:0.6', 'base_door:0.8']);

  // the middle one: its Kitchen run section
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: ed.raw.floors[0].furniture.filter((f: any) => f.type === 'kitchen_unit')[1].id })); });
  await properties();
  await page.locator('#kitchen-run-kind').waitFor();
  assert.equal(await page.locator('#kitchen-run-place').textContent(), '2 of 3, floor row');
  assert.equal(await page.locator('#kitchen-run-length').textContent(), '2.00 m');
  await page.selectOption('#kitchen-run-kind', 'base_oven');
  await ready();
  assert.deepEqual(await order(), ['base_drawers:0.6', 'base_oven:0.6', 'base_door:0.8'], 'kind swapped');
  await press('w-40');
  assert.deepEqual(await order(), ['base_drawers:0.6', 'base_oven:0.4', 'base_door:0.8'], 'a standard width');
  await properties();
  await page.fill('#kitchen-run-width', '0.45');
  await page.press('#kitchen-run-width', 'Tab');
  await ready();
  assert.deepEqual(await order(), ['base_drawers:0.6', 'base_oven:0.45', 'base_door:0.8'], 'a typed width');
  await page.locator('[data-kitchen-note]').waitFor();
  await press('left');
  assert.deepEqual(await order(), ['base_oven:0.45', 'base_drawers:0.6', 'base_door:0.8'], 'moved left, the others closed up');
  assert.equal(await page.locator('#kitchen-run-place').textContent(), '1 of 3, floor row');
  assert.ok(await page.locator('[data-kitchen=left]').isDisabled(), 'the left end cannot go further left');
  await press('add-right');
  assert.deepEqual(await order(), ['base_oven:0.45', 'base_door:0.6', 'base_drawers:0.6', 'base_door:0.8'], 'a cabinet added to its right');
  assert.equal(await page.locator('#kitchen-run-place').textContent(), '2 of 4, floor row', 'the new one is selected');
  // the parts list
  assert.equal(await page.locator('#kitchen-run-length').textContent(), '2.45 m');
  assert.equal(await page.locator('#kitchen-run-worktop').textContent(), '2.45 m');
  assert.equal(await page.locator('#kitchen-run-plinth').textContent(), '2.45 m');
  assert.deepEqual(await page.locator('#kitchen-parts li').allTextContents(),
    ['1 × Base cabinet, oven · 45 cm', '1 × Base cabinet, door · 60 cm', '1 × Base cabinet, drawers · 60 cm', '1 × Base cabinet, door · 80 cm']);
  // every step is one undo
  await page.click('#undo');
  await ready();
  assert.deepEqual(await order(), ['base_oven:0.45', 'base_drawers:0.6', 'base_door:0.8'], 'undo takes the added one away');
  await page.click('#redo');
  await ready();
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: ed.raw.floors[0].furniture.filter((f: any) => f.unit === 'base_oven')[0].id })); });
  await properties();
  const toSection = () => page.locator('#kitchen-run-kind').evaluate((e) => e.closest('.sec')!.scrollIntoView({ block: 'start' }));
  await toSection();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, 'desk.png') });

  // a phone: the section in the sheet
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  for (let k = 0; k < 3 && !(await page.locator('#kitchen-run-kind').isVisible()); k++) { await page.locator('#sheet-handle').click().catch(() => {}); await page.waitForTimeout(400); }
  await toSection();
  await page.waitForTimeout(300);
  const box = (await page.locator('[data-kitchen=add-right]').boundingBox())!;
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `the buttons fit 390 px: ${JSON.stringify(box)}`);
  await page.screenshot({ path: join(shots, 'phone.png') });
  assert.deepEqual(errors, []);
  console.log(`kitchen run in the editor: join by placing, kind, widths, move, add, parts list and undo passed; shots in ${shots}`);
} finally { await browser.close(); server.stop(true); }
