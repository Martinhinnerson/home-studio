// #354: a selected wall in plan has a handle at each end and in the middle, with the Select tool. Dragging
// them does what the Walls tool's drag does (joined walls follow, openings stay or the edit is refused),
// one undo step each; tapping an end takes an exact length. Run with bun run test:wall-handles.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Handles # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 3, width: 1.2}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
      - {from: [8, 0], to: [8, 3]}
    rooms: []
`;
const folder = await mkdtemp(join(tmpdir(), 'wall-handles-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['handles', folder]]));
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
  await page.goto(server.url + '?example=handles&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const walls = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls.map((w: any) => [...w.from, ...w.to]) as number[][]);
  const offset = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].offset as number);
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const selected = () => page.evaluate(() => (window as any).studio.ed.selection?.src ?? null);
  const select = async (i: number) => { await page.evaluate((i) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: `main.walls[${i}]` })); }, i); };
  const handles = page.locator('.wall-handle:visible');
  const centre = async (part: string) => { const b = (await page.locator(`.wall-handle[data-part=${part}]`).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, width: b.width }; };
  const press = async (a: [number, number], b: [number, number]) => {
    const p = await at(...a), q = await at(...b);
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    await page.mouse.move(...q);
  };
  const drag = async (a: [number, number], b: [number, number]) => { await press(a, b); await page.mouse.up(); await ready(); };
  const undo = async () => { await page.click('#undo'); await ready(); };
  const original = await walls(), file = await yaml();

  assert.equal(await handles.count(), 0, 'no handles without a selected wall');
  await page.mouse.click(...await at(8, 1.5));
  assert.equal(await selected(), 'main.walls[4]');
  await handles.first().waitFor();
  assert.equal(await handles.count(), 4, 'two ends, the middle and the curve');
  const size = (await centre('to')).width;
  await shot('01-handles');

  // extend and re-angle a free wall; one undo step
  await drag([8, 3], [9, 4]);
  assert.deepEqual((await walls())[4], [8, 0, 9, 4]);
  assert.equal(await selected(), 'main.walls[4]', 'it stays selected');
  const moved = await centre('to'), want = await at(9, 4);
  assert.ok(Math.hypot(moved.x - want[0], moved.y - want[1]) < 2, 'the handle is at the new end');
  await undo();
  assert.deepEqual(await walls(), original);

  // the middle moves the whole wall (across itself, as the Walls tool does)
  await select(4);
  await drag([8, 1.5], [9, 1.5]);
  assert.deepEqual((await walls())[4], [9, 0, 9, 3]);
  await undo();
  assert.equal(await yaml(), file);

  // joined walls follow an end, with a preview of the drag
  await select(1);
  await press([6, 4], [7, 4]);
  await page.waitForFunction(() => /joined/.test((window as any).studio.vp.el.querySelector('.tool-labels')?.textContent ?? ''));
  await shot('02-dragging');
  await page.mouse.up();
  await ready();
  assert.deepEqual([(await walls())[1], (await walls())[2]], [[6, 0, 7, 4], [7, 4, 0, 4]]);
  await undo();
  assert.equal(await yaml(), file, 'one step');

  // an opening is left outside its wall: made, told of, and shown by the check (#914)
  await select(0);
  await drag([6, 0], [3.5, 0]);
  assert.deepEqual((await walls())[0], [0, 0, 3.5, 0]);
  await page.waitForFunction(() => /breaks a design rule/.test(document.querySelector('#toast')?.textContent ?? ''));
  await shot('03-made');
  await page.locator('#toast button', { hasText: 'Check the house' }).click();
  await page.locator('.study-card[data-study=checks]', { hasText: 'runs off the end of its wall' }).first().waitFor();
  await shot('03-checked');
  await page.locator('.study-card[data-study=checks] header button').first().click();      // it lies over the next wall
  await undo();
  assert.equal(await yaml(), file, 'one step takes it back');

  // with the setting on: refused, nothing changes
  const refuse = (on: boolean) => page.evaluate((on) => { const box = document.querySelector<HTMLInputElement>('#refuse-breaks')!; if (box.checked !== on) box.click(); }, on);
  await refuse(true);
  await select(0);
  await press([6, 0], [3.5, 0]);
  await page.waitForFunction(() => /off the end of its wall/.test((window as any).studio.vp.el.querySelector('.tool-note')?.textContent ?? ''));
  await shot('03-refused');
  await page.mouse.up();
  await ready();
  assert.equal(await yaml(), file);
  assert.match((await page.locator('.tool-note').textContent())!, /off the end of its wall/);
  await refuse(false);
  // dragging the start keeps the window where it is
  await select(0);
  await drag([0, 0], [1, 0]);
  assert.equal(await offset(), 2);
  await undo();

  // Escape cancels a drag
  await select(4);
  await press([8, 3], [9, 4]);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await ready();
  assert.equal(await yaml(), file);
  assert.equal(await selected(), 'main.walls[4]', 'Escape kept the selection');

  // #866: an end that is held when Escape comes stays given up, the release does nothing, and a second Escape deselects
  await select(4);
  await press([8, 3], [9, 4]);
  await page.keyboard.press('Escape');
  await page.mouse.move(...await at(10, 5));
  await page.mouse.up();
  await ready();
  assert.deepEqual([await yaml(), await selected()], [file, 'main.walls[4]']);
  await page.keyboard.press('Escape');
  assert.equal(await selected(), null, 'the next Escape is the editor\'s again');
  await select(4);
  // a drag that is not the drawing's: the panel's divider goes back to its width
  const panelWidth = () => page.evaluate(() => getComputedStyle(document.querySelector('main')!).getPropertyValue('--panel-w'));
  const wide = await panelWidth(), endAt = await at(8, 3), edge = (await page.locator('#panel-divider').boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x - 120, edge.y + 200, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual([await panelWidth(), await selected()], [wide, 'main.walls[4]']);

  // a tap on an end takes an exact length, from the other end
  // (the drawing takes a frame or two to go back to its place after the divider)
  for (let i = 0; i < 200 && Math.abs((await at(8, 3))[0] - endAt[0]) > 1; i++) await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  await page.mouse.click(...await at(8, 3));
  const input = page.locator('#wall-length');
  await input.waitFor();
  await page.keyboard.type('4.25');
  await shot('04-length');
  await page.keyboard.press('Enter');
  await ready();
  assert.deepEqual((await walls())[4], [8, 0, 8, 4.25]);
  await input.waitFor({ state: 'hidden' });
  await undo();
  assert.equal(await yaml(), file);

  // constant size on the screen
  await select(4);
  await page.mouse.move(...await at(7, 2));
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(400);
  assert.equal((await centre('to')).width, size);
  const z = await centre('to'), end = await at(8, 3);
  assert.ok(Math.hypot(z.x - end[0], z.y - end[1]) < 2, 'the handle follows the zoom');

  // Space-drag elsewhere pans (a plain drag draws a square, #773); Shift-drag draws one, but on a wall's end it drags the end straight (#849)
  const before = await at(0, 0);
  await page.keyboard.down('Space');
  await drag([7, 2], [7.4, 2.2]);
  await page.keyboard.up('Space');
  const after = await at(0, 0);
  assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) > 10, 'panned');
  assert.equal(await yaml(), file);
  await select(4);
  const boxed = () => page.evaluate(() => (window as any).studio.tools.select.box.active);
  await page.keyboard.down('Shift');
  await press([6.5, 2.5], [7, 2]);
  assert.equal(await boxed(), true);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  assert.equal(await yaml(), file);
  await select(4);
  await page.keyboard.down('Shift');
  await press([8, 3], [8.12, 3.6]);
  assert.equal(await boxed(), false, 'the end takes the drag');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await ready();
  const [x0, , x1, y1] = (await walls())[4]!;
  assert.ok(x0 === 8 && x1 === 8 && y1! > 3.3, `straight along the wall: ${[x0, x1, y1]}`);
  await undo();
  assert.equal(await yaml(), file);

  // by touch: a finger near an end drags it, and a tap on it asks for a length
  await select(4);
  const cdp = await context.newCDPSession(page);
  const touch = (type: string, p?: [number, number]) => cdp.send('Input.dispatchTouchEvent', { type: type as any, touchPoints: p ? [{ x: p[0], y: p[1], id: 1 }] : [] });
  const tip = await at(8, 3), to = await at(8, 4);
  await touch('touchStart', [tip[0] + 14, tip[1] - 10]);
  await touch('touchMove', [(tip[0] + to[0]) / 2, (tip[1] + to[1]) / 2]);
  await touch('touchMove', to);
  await touch('touchEnd');
  await ready();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[4].to[1] === 4);
  await undo();
  await select(4);
  const tap = await at(8, 3);
  await touch('touchStart', tap);
  await touch('touchEnd');
  await input.waitFor();
  await page.waitForTimeout(300);
  assert.ok(await input.isVisible(), 'the length field stays open after a tap');
  await page.keyboard.press('Escape');
  await input.waitFor({ state: 'hidden' });

  // a locked wall has no handles and does not move; other tools and 3D have none
  await select(4);
  await handles.first().waitFor();
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.lock(ed.raw, [ed.selection]); ed.emit('selection'); });
  await page.waitForFunction(() => ![...document.querySelectorAll<HTMLElement>('.wall-handle')].some((h) => h.offsetParent));
  await drag([8, 3], [8, 4]);
  assert.equal(await yaml(), file);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.unlockAll(); ed.emit('selection'); });
  await select(4);
  await handles.first().waitFor();
  await page.click('#tools [data-tool=measure]');
  await page.waitForFunction(() => ![...document.querySelectorAll<HTMLElement>('.wall-handle')].some((h) => h.offsetParent));
  await page.click('#tools [data-tool=select]');
  await handles.first().waitFor();
  await page.click('[data-view=floor]');
  await page.waitForFunction(() => ![...document.querySelectorAll<HTMLElement>('.wall-handle')].some((h) => h.offsetParent));

  // 3D: a low wall has a handle on its top (#908), a full one none; a drag is one step, Escape none, a tap asks
  const top = page.locator('.wall-top-handle:visible');
  const heightOf = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[4].height as number | undefined);
  const built = () => page.waitForFunction(() => { const ed = (window as any).studio.ed; return ed.ready && ed.lastBuild?.revision === ed.revision; });
  /** The handle's middle, once it stands where a wall this high has its top. */
  const topAt = async (h: number): Promise<[number, number]> => {
    await page.waitForFunction((h) => {
      const { vp } = (window as any).studio, el = document.querySelector<HTMLElement>('.wall-top-handle');
      if (!el?.offsetParent) return false;
      const b = el.getBoundingClientRect(), v = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen([8, 1.5, vp.floorZ() + h]);
      return Math.hypot(b.x + b.width / 2 - v.x - x, b.y + b.height / 2 - v.y - y) < 1.5;
    }, h);
    const b = (await top.boundingBox())!;
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const pullTop = async (from: number, to: number) => {
    const p = await topAt(from), dy = await page.evaluate(([a, b]) => { const { vp } = (window as any).studio, y = (h: number) => vp.toScreen([8, 1.5, vp.floorZ() + h])[1]; return y(b!) - y(a!); }, [from, to]);
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move(p[0], p[1] + dy / 2);
    await page.mouse.move(p[0], p[1] + dy);
  };
  await select(4);
  assert.equal(await top.count(), 0, 'a full wall has none');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 0, 'walls', 4, 'height'], 1.1)); });
  await built();
  await select(4);
  const lowFile = await yaml();
  await topAt(1.1);
  await shot('low-wall-top');
  await pullTop(1.1, 0.6);
  await page.waitForFunction(() => Math.abs(((window as any).studio.ed.trialHouse?.floors[0].walls[4].height ?? 9) - 0.6) < 0.06);
  await shot('low-wall-dragging');
  assert.equal(await yaml(), lowFile, 'nothing written while dragging');
  await page.mouse.up();
  await built();
  assert.ok(Math.abs((await heightOf())! - 0.6) < 0.06, `lower: ${await heightOf()}`);
  await undo();
  assert.equal(await yaml(), lowFile, 'one step');
  await select(4);
  await pullTop(1.1, 0.6);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await built();
  assert.equal(await yaml(), lowFile, 'Escape: as it was');
  await topAt(1.1);
  await page.mouse.click(...await topAt(1.1));
  await page.locator('#wall-top-height').fill('140 cm');
  await page.keyboard.press('Enter');
  await built();
  assert.equal(await heightOf(), 1.4);
  // half walls: drawn to the cut (1.25 m), so no handle at a height that is not there
  await select(4);
  if (await page.evaluate(() => (window as any).studio.vp.wholeWalls)) await page.keyboard.press('h');
  await page.waitForFunction(() => !(window as any).studio.vp.wholeWalls && !document.querySelector<HTMLElement>('.wall-top-handle')?.offsetParent);
  await undo();
  await select(4);
  await topAt(1.1);
  // up to the ceiling: no height of its own, and no handle
  await pullTop(1.1, 2.7);
  await page.mouse.up();
  await built();
  assert.equal(await heightOf(), undefined);
  assert.equal(await top.count(), 0);

  assert.deepEqual(errors, []);
  console.log('wall-handles: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
