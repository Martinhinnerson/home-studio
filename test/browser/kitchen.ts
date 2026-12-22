// #125: a kitchen run and a closet (a wardrobe with sliding or hinged doors) placed from the Furniture tab,
// with their length and door count changed in Properties (item.set), seen in plan and in 3D. Run with
// bun test/browser/kitchen.ts (installed Chrome or CHROME_PATH). Screenshots: KITCHEN_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.KITCHEN_SHOTS ?? await mkdtemp(join(tmpdir(), 'kitchen-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const furniture = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture as any[]);
  const point = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const place = async (type: string, x: number, y: number) => {
    await page.click('#panel-tabs [data-tab=furniture]');
    await page.click(`[data-place="${type}"]`);
    const p = await point(x, y);
    await page.mouse.click(p.x, p.y);
    await ready();
  };
  const field = async (label: string, value: string) => {
    await page.click('#panel-tabs [data-tab=properties]').catch(() => {});
    const f = label.startsWith('W') ? page.getByLabel(label) : page.getByRole('textbox', { name: label, exact: true });
    await f.fill(value);
    await f.press('Tab');
    await ready();
  };
  const find = async (type: string) => (await furniture()).find(f => f.type === type)!;

  // a kitchen run: the options are written, so Properties shows them; length through item.set
  await place('kitchen', 2, 1);
  let k = await find('kitchen');
  assert(k, 'kitchen placed');
  assert.deepEqual({ units: k.units, handle: k.handle, sink: k.sink, hob: k.hob, upper: k.upper }, { units: 4, handle: 'bar', sink: true, hob: true, upper: true });
  await page.click('#panel-tabs [data-tab=properties]').catch(() => {});
  await field('W × D × H w', '3.2');
  await field('Base units', '5');
  k = await find('kitchen');
  assert.equal(k.size[0], 3.2);
  assert.equal(k.units, 5);
  await page.getByRole('button', { name: 'None', exact: true }).first().click();
  await ready();
  assert.equal((await find('kitchen')).handle, 'none');
  await page.screenshot({ path: join(shots, '1-kitchen-properties.png') });

  // a closet: sliding doors, door count and length through Properties
  await place('closet', 4.2, 3.2);
  let c = await find('closet');
  assert(c, 'closet placed');
  assert.deepEqual({ doors: c.doors, door_style: c.door_style }, { doors: 3, door_style: 'sliding' });
  await field('Doors', '4');
  await field('W × D × H w', '3.4');
  await page.getByRole('button', { name: 'Hinged', exact: true }).click();
  await ready();
  c = await find('closet');
  assert.deepEqual({ doors: c.doors, w: c.size[0], style: c.door_style }, { doors: 4, w: 3.4, style: 'hinged' });
  await page.screenshot({ path: join(shots, '2-closet-properties.png') });

  // 3D: both are built (the scene has their meshes) and drawn
  await page.click('#views [data-view=floor]').catch(() => {});
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, '3-3d.png') });
  const built = await page.evaluate(() => {
    const out: string[] = [];
    (window as any).studio.vp.scene.traverse((o: any) => { if (o.name === 'Kitchen 1' || o.name === 'Closet 1') out.push(o.name); });
    return out.sort();
  });
  assert.deepEqual(built, ['Closet 1', 'Kitchen 1'], 'both are in the 3D scene');
  // one undo step per Properties edit
  await page.click('#undo');
  assert.equal((await find('closet')).door_style, 'sliding', 'undo reverts the last Properties edit');
  assert.deepEqual(errors, []);
  console.log('kitchen run and closet: placement, length, units, door count and style through Properties passed');
} finally { await browser.close(); server.stop(true); }
