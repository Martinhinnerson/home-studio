// #218: a selected piece of furniture has a handle at each side, a door or window one at each jamb (3D: also the top
// and the sill). The other side stays; one undo step; Escape leaves nothing; a tap takes a typed size.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Sizes # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms: [{key: hall, name: Hall, rects: [[0, 0, 6, 4]], floor: wood_floor}]
    furniture:
      - {id: desk, type: table, at: [3, 2], size: [1.6, 0.8, 0.75]}
      - {id: cup, type: box, at: [1, 3], size: [0.1, 0.1, 0.1]}
`;
const folder = await mkdtemp(join(tmpdir(), 'size-handles-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['sizes', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  await page.goto(server.url + '?example=sizes&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const px = () => page.evaluate(() => 1 / (window as any).studio.vp.metresPerPixel() as number);
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const desk = () => page.evaluate(() => { const { at, size } = (window as any).studio.ed.raw.floors[0].furniture[0]; return [...at, ...size] as number[]; });
  const win = () => page.evaluate(() => { const o = (window as any).studio.ed.raw.floors[0].walls[0].openings[0]; return [o.offset, o.width, o.sill ?? null, o.head ?? null] as (number | null)[]; });
  const select = async (ref: object) => { await page.evaluate((ref) => { const { ed } = (window as any).studio; ed.select('wall' in ref ? ed.openingSel((ref as any).wall, 0) : ed.selectionFrom(ref)); }, ref); await page.waitForTimeout(150); };
  const handles = page.locator('.size-handle:visible');
  const centre = async (part: string): Promise<[number, number]> => { const b = (await page.locator(`.size-handle[data-size=${part}]:visible`).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };
  const pull = async (part: string, dx: number, dy: number) => {
    const [x, y] = await centre(part);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2);
    await page.mouse.move(x + dx, y + dy);
  };
  const release = async () => { await page.mouse.up(); await ready(); };
  const undo = async () => { await page.click('#undo'); await ready(); };
  const file = await yaml(), m = await px();

  assert.equal(await handles.count(), 0, 'nothing selected, no handles');
  await select({ uid: 'desk' });
  assert.equal(await handles.count(), 4);
  await shot('01-desk');

  // one side out: the other side stays, on the grid; one undo
  await pull('right', 0.42 * m, 3);
  await shot('02-dragging');
  await release();
  const [x, y, w, d, h] = await desk();
  assert.ok(Math.abs(w! - 2) < 0.03, `wider: ${w}`);
  assert.ok(Math.abs(x! - w! / 2 - 2.2) < 0.002, 'the left side stays');
  assert.deepEqual([y, d, h], [2, 0.8, 0.75]);
  assert.equal(await handles.count(), 4, 'it stays selected');
  await undo();
  assert.equal(await yaml(), file, 'one step, back to the exact file');

  // Escape: nothing changed, nothing to undo
  await select({ uid: 'desk' });
  await pull('left', -0.5 * m, 0);
  await page.keyboard.press('Escape');
  await release();
  assert.equal(await yaml(), file);
  assert.ok(await page.locator('#undo').isDisabled(), 'no history entry');

  // near a wall it stops against it
  await select({ uid: 'desk' });
  const wall = (await page.evaluate(() => (window as any).studio.ed.house.floors[0].walls[1].rect[0])) as number;
  await pull('right', (wall - 3.8 - 0.03) * m, 0);
  await release();
  { const [x, , w] = await desk(); assert.ok(Math.abs(x! + w! / 2 - wall) < 0.002, 'against the wall'); }
  await undo();

  // a tap: type the size
  await select({ uid: 'desk' });
  await page.mouse.click(...await centre('right'));
  await page.locator('#size-length').fill('0');
  await page.keyboard.press('Enter');
  assert.deepEqual((await desk())[2], 1.6, 'refused');
  await page.locator('#size-length').fill('123 cm');
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await desk())[2], 1.23);
  await undo();

  // too small on the screen for handles: a drag moves it
  await select({ uid: 'cup' });
  assert.equal(await handles.count(), 0);

  // a window's jamb: the other one stays
  await select({ wall: 'main.walls[0]' });
  assert.equal(await handles.count(), 2);
  const left = (await centre('start'))[0] < (await centre('end'))[0] ? -1 : 1;
  await pull('start', left * 0.4 * m, 0);
  await shot('03-window');
  await release();
  { const [o, w] = await win(); assert.ok(Math.abs(o! + w! - 3.2) < 0.002 && Math.abs(w! - 1.6) < 0.03, `the end stays: ${o} ${w}`); }
  await undo();
  assert.equal(await yaml(), file);

  // 3D: the top of the desk and of the window
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.waitForTimeout(500);
  await ready();
  await select({ uid: 'desk' });
  await shot('04-desk-3d');
  await pull('top', 0, -40);
  await release();
  { const [x, y, w, d, h] = await desk(); assert.ok(h! > 0.8, `higher: ${h}`); assert.deepEqual([x, y, w, d], [3, 2, 1.6, 0.8]); }
  await undo();
  await select({ wall: 'main.walls[0]' });
  await shot('05-window-3d');
  await pull('head', 0, 20);
  await release();
  { const [o, w, , head] = await win(); assert.ok(head! < 2.1, `lower: ${head}`); assert.deepEqual([o, w], [2, 1.2]); }
  await undo();
  assert.equal(await yaml(), file);

  assert.deepEqual(errors, []);
  console.log('size-handles: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
