// #543: curved walls in the editor: drawn with three clicks, bent and straightened with a handle or a typed
// value, picked and outlined on the curve, a door added and slid along it. Run with bun run test:wall-curves.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Curves # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
      - {from: [2, -4.5], to: [4, -4.5]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 6, 4]], floor: wood_floor}
`;
const folder = await mkdtemp(join(tmpdir(), 'wall-curves-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['curves', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  await page.goto(server.url + '?example=curves&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const walls = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls as any[]);
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const steps = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
  const selected = () => page.evaluate(() => (window as any).studio.ed.selection?.src ?? null);
  const undo = async () => { await page.click('#undo'); await ready(); };
  const bend = async () => { const b = (await page.locator('.wall-handle[data-part=bend]').boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as [number, number]; };
  const original = await yaml();

  // a straight wall is bent with the handle beside its middle: the pointer's way across, in grid steps, one undo step
  await page.mouse.click(...await at(1.5, 0));
  assert.equal(await selected(), 'main.walls[0]');
  const h = await bend(), a = await at(3, 0), b = await at(3, -1), n = await steps();
  await page.mouse.move(...h);
  await page.mouse.down();
  await page.mouse.move(h[0], h[1] + (b[1] - a[1]) / 2);
  await page.mouse.move(h[0], h[1] + b[1] - a[1]);
  await page.waitForFunction(() => /radius/.test(document.querySelector('#viewport')!.textContent!));
  await shot('01-bending');
  await page.mouse.up();
  await ready();
  assert.equal((await walls())[0].bulge, -1);
  assert.deepEqual([(await walls())[0].from, (await walls())[0].to], [[0, 0], [6, 0]], 'the ends stay');
  assert.equal(await steps(), n + 1);
  const beside = await bend(), out = await at(3, -1);
  assert.ok(beside[1] > out[1] + 10 && Math.abs(beside[0] - out[0]) < 2, 'the handle goes along with the curve');
  await page.waitForTimeout(150);
  await shot('02-bent');

  // the inspector: the length along the curve, how far it curves, and its radius
  const field = page.locator('#wall-curve');
  assert.equal(await field.inputValue(), '-1.00');
  assert.match(await page.locator('#properties').innerText(), /6\.43\d* m/);
  assert.match(await page.locator('#properties').innerText(), /radius 5\.00 m/);
  await field.fill('-150 cm');
  await field.press('Enter');
  await ready();
  assert.equal((await walls())[0].bulge, -1.5);
  await page.locator('#wall-curve').fill('');
  await page.locator('#wall-curve').press('Enter');
  await ready();
  assert.equal((await walls())[0].bulge, undefined, 'empty: straight');
  await undo(); await undo();
  assert.equal((await walls())[0].bulge, -1);

  // picked where it is drawn, and only there
  await page.keyboard.press('Escape');
  await page.mouse.click(...await at(3, -1));
  assert.equal(await selected(), 'main.walls[0]');

  // a door goes on the curve and slides along it
  await page.keyboard.press('Escape');
  await page.keyboard.press('o');
  await page.locator('[data-value=door]:visible, #opening-kinds [data-value=door]').first().click();
  await page.mouse.move(...await at(3, -1));
  await page.mouse.move(...await at(3.01, -1));
  await shot('03-door-ghost');
  await page.mouse.click(...await at(3.01, -1));
  await ready();
  const door = async () => (await walls())[0].openings[0];
  assert.ok(Math.abs((await door()).offset + (await door()).width / 2 - 6.435 / 2) < 0.06, JSON.stringify(await door()));
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await page.mouse.click(...await at(3, -1));
  assert.match(String(await page.evaluate(() => (window as any).studio.ed.selection?.kind)), /opening/);
  const was = (await door()).offset;
  // 1.5 m along from the middle: on the circle round (3, 4) with radius 5
  const phi = -Math.PI / 2 + 1.5 / 5, to: [number, number] = [3 + 5 * Math.cos(phi), 4 + 5 * Math.sin(phi)];
  await page.mouse.move(...await at(3, -1));
  await page.mouse.down();
  await page.mouse.move(...await at(3.5, -0.97));
  await page.mouse.move(...await at(...to));
  await page.waitForTimeout(100);
  await shot('04-door-sliding');
  await page.mouse.up();
  await ready();
  assert.ok(Math.abs((await door()).offset - was - 1.5) < 0.08, `slid ${(await door()).offset - was}`);
  assert.match(await yaml(), /# kept/);
  while (await yaml() !== original) await undo();

  // drawn with three clicks: start, end and a point on the way; the next one goes on from the end
  await page.keyboard.press('Escape');
  await page.keyboard.press('l');
  await page.click('#wall-modes [data-value=curve]');
  await page.mouse.click(...await at(2, -2));
  await page.mouse.click(...await at(4, -2));
  await page.mouse.move(...await at(3, -1.5));
  await page.mouse.move(...await at(3, -1));
  await page.waitForFunction(() => /radius 1\.00 m/.test(document.querySelector('#viewport')!.textContent!));
  await shot('05-drawing');
  assert.equal((await walls()).length, 5, 'nothing yet');
  await page.mouse.click(...await at(3, -1));
  await ready();
  const drawn = (await walls())[5];
  assert.deepEqual([drawn.from, drawn.to, drawn.bulge], [[2, -2], [4, -2], 1]);
  await page.keyboard.press('Escape');
  await undo();
  assert.equal(await yaml(), original, 'one undo step');

  // 3D: selected on the curve
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 0, 'walls', 0, 'bulge'], -1)); });
  await ready();
  await page.keyboard.press('v');
  await page.click('[data-view=floor]');
  await ready();
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[0]' })); });
  await page.waitForTimeout(400);
  await shot('06-3d');
  assert.deepEqual(errors, []);
  console.log('wall-curves: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
