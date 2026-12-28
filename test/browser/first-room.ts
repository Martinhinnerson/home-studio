// The guided first room (#402): the start screen, "Add room by dimensions" and the practice lesson, from an
// empty browser to the last tick. SHOTS=<dir> saves screenshots.
import { answerAsks } from './ask.ts';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, deadline, type Page } from './guard.ts';
import { serveEditor } from '../../src/app/server.ts';

deadline(240000);
const shots = process.env.SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.error);
const floor = (page: Page) => page.evaluate(() => { const f = (window as any).studio.ed.raw.floors[0]; return { rooms: f.rooms?.length ?? 0, walls: f.walls?.length ?? 0 }; });
const done = (page: Page) => page.locator('#lesson li[data-done=true]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.step));
const waitDone = (page: Page, id: string) => page.waitForSelector(`#lesson li[data-step=${id}][data-done=true]`, { state: 'attached' });
/** Where a house point on the ground floor is on screen. */
const screen = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, b = vp.renderer.domElement.getBoundingClientRect(), [sx, sy] = vp.toScreen([x, y, vp.floorZ()]);
  return [b.left + sx, b.top + sy] as [number, number];
}, [x!, y!]);
/** The middle of a wall: the shared inner one, or the lowest outer one. */
const wallMiddle = (page: Page, inner: boolean) => page.evaluate((inner) => {
  const walls: any[] = (window as any).studio.ed.raw.floors[0].walls;
  const w = walls.filter((w) => !!w.outer !== inner).sort((a, b) => a.from[1] + a.to[1] - b.from[1] - b.to[1])[0];
  return [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2] as [number, number];
}, inner);
async function clickAt(page: Page, p: [number, number]) {
  const [x, y] = await screen(page, ...p);
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(String(server.url));
  await page.locator('#start-lesson').waitFor();
  await shot(page, '01-start');

  // a new, empty house: the card offers the first room
  await page.locator('#new-house').click();
  await page.locator('.new-house-dialog [type=submit]').click();
  await ready(page);
  assert.deepEqual(await floor(page), { rooms: 0, walls: 0 });
  await page.locator('#first-room button').click();
  assert(await page.locator('#room-size-width:focus').count(), 'the width has the focus');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#room-size-dialog', { state: 'detached' });      // Escape closes it
  assert.deepEqual(await floor(page), { rooms: 0, walls: 0 });

  // the lesson: a new house nothing was done to, so nothing is asked
  await page.locator('#help-button').click();
  await page.locator('#help-lesson').click();
  await ready(page);
  await page.locator('#lesson').waitFor();
  assert.deepEqual(await done(page), []);
  await shot(page, '02-lesson-start');

  await page.locator('#lesson-show').click();
  await page.locator('#room-size-width').fill('abc');
  await page.locator('#room-size-width').press('Enter');
  assert.match((await page.locator('#room-size-dialog .ctl-error').filter({ hasText: /./ }).textContent())!, /no digits/);
  await page.locator('#room-size-width').fill('420 cm');
  await shot(page, '03-dialog-first');
  await page.locator('#room-size-width').press('Enter');
  await waitDone(page, 'room');
  await ready(page);
  assert.deepEqual(await floor(page), { rooms: 1, walls: 4 });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'room');

  // one undo takes the room and its walls, and the tick
  await page.locator('#undo').click();
  assert.deepEqual(await floor(page), { rooms: 0, walls: 0 });
  assert.deepEqual(await done(page), []);
  await page.locator('#redo').click();
  await waitDone(page, 'room');

  await ready(page);
  await page.locator('#lesson-show').click();
  await page.locator('#room-size-width').fill('3');
  assert.equal(await page.locator('.fr-sides button.on').textContent(), 'Right');
  await shot(page, '04-dialog-beside');
  await page.locator('#room-size-dialog button[type=submit]').click();
  await waitDone(page, 'second');
  await ready(page);
  assert.deepEqual((await floor(page)).rooms, 2);
  await shot(page, '05-second-room');

  // where a room already is: refused, nothing changes
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom({ src: 'ground.rooms[0]' })); });
  const before = await page.evaluate(() => (window as any).studio.ed.doc.toString());
  await page.locator('#room-by-size').click();
  await page.locator('.fr-sides [data-side=east]').click();
  await page.locator('#room-size-dialog button[type=submit]').click();
  assert.match((await page.locator('#room-size-error').textContent())!, /overlap/);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), before);

  await page.locator('#lesson-show').click();          // door
  await clickAt(page, await wallMiddle(page, true));
  await waitDone(page, 'door');
  await ready(page);
  await page.locator('#lesson-show').click();          // window
  await clickAt(page, await wallMiddle(page, false));
  await waitDone(page, 'window');
  await ready(page);

  // closed and resumed, also after a reload: the practice house and its ticks come back
  await page.locator('#lesson-close').click();
  assert.equal(await page.locator('#lesson').count(), 0);
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-lesson').click();
  await ready(page);
  assert.deepEqual(await done(page), ['room', 'second', 'door', 'window']);

  await page.locator('#lesson-show').click();          // furniture
  await page.locator('#panel .library .card').first().click();
  const centre = await page.evaluate(() => { const r = (window as any).studio.ed.raw.floors[0].rooms[0].rects[0]; return [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2] as [number, number]; });
  await clickAt(page, centre);
  await waitDone(page, 'furniture');
  await shot(page, '06-lesson-light');
  await page.locator('#lesson-show').click();          // 3D
  await waitDone(page, 'view3d');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'floor');
  await ready(page);
  await page.waitForTimeout(1200);                     // the glide to 3D
  await shot(page, '07-lesson-3d');

  await page.locator('#settings-button').click();
  await page.locator('#theme-choice').selectOption('dark');
  await page.keyboard.press('Escape');
  await page.locator('#views [data-view=plan]').click();
  await page.waitForTimeout(800);
  await shot(page, '08-lesson-dark');
  await page.locator('#tools [data-tool=rooms]').click();
  await page.locator('#room-by-size').click();
  await shot(page, '09-dialog-dark');
  await page.keyboard.press('Escape');

  // unsaved changes in another house are asked about before the lesson replaces it
  await page.locator('#lesson-close').click();
  await page.locator('#file-button').click();
  const ask = await answerAsks(page);                   // the practice house has changes of its own
  await page.locator('#menu-new').click();
  await page.locator('.new-house-dialog [type=submit]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.house === 'New house');
  await ready(page);
  await page.locator('#first-room button').click();
  await page.locator('#room-size-dialog button[type=submit]').click();
  await ready(page);
  ask.answer = false;
  await page.locator('#help-button').click();
  await page.locator('#help-lesson').click();
  await ask.until(2);
  assert.match(ask.last(), /Discard/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.house), 'New house');
  assert.equal(await page.locator('#lesson').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();

  // a phone: the card is a strip above the drawing, and the dialog fits
  const phone = await (await browser.newContext({ viewport: { width: 375, height: 760 }, hasTouch: true })).newPage();
  await phone.goto(String(server.url));
  await phone.locator('#start-lesson').waitFor();
  await shot(phone, '10-start-phone');
  await phone.locator('#start-lesson').click();
  await ready(phone);
  const card = (await phone.locator('#lesson').boundingBox())!, view = (await phone.locator('#viewport').boundingBox())!;
  assert(card.y + card.height <= view.y + 1 && card.height < 130, `the card covers the drawing: ${JSON.stringify({ card, view })}`);
  await shot(phone, '11-lesson-phone');
  await phone.locator('#lesson-show').click();
  const box = (await phone.locator('#room-size-dialog').boundingBox())!;
  assert(box.x >= 0 && box.x + box.width <= 375);
  await shot(phone, '12-dialog-phone');
  await phone.locator('#room-size-dialog button[type=submit]').click();
  await waitDone(phone, 'room');
  await ready(phone);
  await shot(phone, '13-room-phone');
  console.log('first-room: ok');
} finally {
  await browser.close();
  server.stop(true);
}
