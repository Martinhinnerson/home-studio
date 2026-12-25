// #421: rooms follow walls in the editor. A wall drawn across a room splits it at once or after a question,
// a deleted wall merges its rooms, and the room actions "Split room" and "Merge with…": one undo step each,
// on desktop and on a phone. Run with bun test/browser/room-split.ts. Screenshots: ROOM_SPLIT_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'room-split-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.ROOM_SPLIT_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Splitting   # keep me
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6]}
    rooms:
      - {key: kitchen, name: Kitchen, floor: wood_floor, area: kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, floor: floor_tiles, area: hall, rects: [[5, 0, 8, 6]]}
      - {key: porch, name: Porch, rects: [[8, 0, 10, 6]]}
    lamps:
      - {id: low, name: Low lamp, kind: ceiling, at: [2.5, 1], entity: light.low}
      - {id: high, name: High lamp, kind: ceiling, at: [2.5, 5], entity: light.high}
`);
const server = serveEditor(() => new Map([['splitting', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=splitting&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const rooms = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms.map((r: any) => ({ key: r.key, name: r.name, floor: r.floor, area: r.area })) as any[]);
  const keys = async () => (await rooms()).map((r) => r.key);
  const walls = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls.length as number);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const toast = () => page.locator('#toast').innerText();
  const undo = async () => { await page.keyboard.press('Control+z'); await ready(); };
  const at = async (x: number, y: number) => {
    const p = await page.evaluate(([x, y]) => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [a, b] = vp.toScreen([x!, y!, vp.floorZ()]); return { x: a + r.left, y: b + r.top }; }, [x, y]);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
  };
  const tool = (name: string) => page.locator(`#tools [data-tool=${name}]`).click();
  const draw = async (a: [number, number], b: [number, number]) => { await tool('select'); await tool('walls'); await settle(); await at(...a); await at(...b); await ready(); };
  const select = async (src: string) => { await tool('select'); await page.evaluate((s) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: s })); }, src); await settle(); };
  const act = async (name: string) => { const b = page.locator(`#properties [data-act=${name}]`); await b.scrollIntoViewIfNeeded(); await b.click(); await settle(); };
  const card = page.locator('#room-ask');
  const answer = async (which: 'apply' | 'leave') => { await card.locator(`[data-act=${which}]`).click(); await ready(); };
  return { page, settle, ready, rooms, keys, walls, text, toast, undo, at, tool, draw, select, act, card, answer };
}

try {
  const s = await open({ width: 1280, height: 860 });
  const { page, card } = s;
  const start = await s.text();

  // --- a clear split: with the wall, in the same undo step --------------------------------------------------------
  await s.draw([8, 3], [10, 3]);
  assert.equal(await card.count(), 0);
  assert.deepEqual(await s.keys(), ['kitchen', 'hall', 'porch', 'porch_2']);
  assert.match(await s.toast(), /Porch is split\. New: Porch 2/);
  await s.undo();
  assert.equal(await s.text(), start, 'one undo takes back the wall and the split');

  // --- several walls deleted: one question after another, one undo step (#451) -----------------------------------
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 2, 'area'], 'porch')));
  await s.ready();
  const both = await s.text();
  await s.tool('select');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.walls[4]' }), [ed.selectionFrom({ src: 'ground.walls[1]' })]); });
  await page.keyboard.press('Delete');
  await card.waitFor();
  assert.match(await card.innerText(), /Merge Kitchen \+ Hall\?/);
  await s.answer('apply');
  await card.waitFor();
  assert.match(await card.innerText(), /Merge Kitchen \+ Porch\?/);
  await page.screenshot({ path: join(shots, 'desktop-second-question.png') });
  await s.answer('apply');
  assert.deepEqual(await s.keys(), ['kitchen']);
  await s.undo();
  assert.equal(await s.text(), both, 'one undo takes back both walls and both merges');
  await s.undo();
  assert.equal(await s.text(), start);

  // --- an unclear split asks; Undo is free, and leaving keeps the rooms -------------------------------------------
  await s.draw([0, 3], [5, 3]);
  await card.waitFor();
  assert.match(await card.innerText(), /Split Kitchen\?[\s\S]*light\.(low|high)/);
  assert.equal((await s.keys()).length, 3, 'nothing is split before the answer');
  await page.screenshot({ path: join(shots, 'desktop-split-ask.png') });
  await s.undo();
  assert.equal(await card.count(), 0);
  assert.equal(await s.text(), start);
  await s.draw([0, 3], [5, 3]);
  await page.keyboard.press('Escape');
  assert.equal(await card.count(), 0);
  assert.equal((await s.keys()).length, 3);
  assert.ok((await s.walls()) > 5, 'the wall stays');
  await s.undo();
  await s.draw([0, 3], [5, 3]);
  await card.locator('#room-new-name').fill('Dining');
  await s.answer('apply');
  assert.deepEqual((await s.rooms()).map((r) => [r.key, r.name, r.area]), [['kitchen', 'Kitchen', 'kitchen'], ['hall', 'Hall', 'hall'], ['porch', 'Porch', undefined], ['kitchen_2', 'Dining', undefined]]);
  await s.undo();
  assert.equal(await s.text(), start, 'the wall and the answer are one step');

  // --- deleting the wall between two linked rooms asks which is kept and says what goes ----------------------------
  const remove = async () => { await s.select('ground.walls[4]'); await page.keyboard.press('Delete'); await s.ready(); };
  await remove();
  await card.waitFor();
  assert.equal((await s.keys()).length, 3);
  assert.match(await card.locator('.lost').innerText(), /Hall: name “Hall”.*Home Assistant area “hall”/);
  await card.locator('input[value=hall]').check();
  assert.match(await card.locator('.lost').innerText(), /Kitchen: name “Kitchen”.*Home Assistant area “kitchen”/);
  await page.screenshot({ path: join(shots, 'desktop-merge-ask.png') });
  await s.answer('apply');
  assert.deepEqual((await s.rooms()).map((r) => [r.key, r.floor, r.area]), [['hall', 'floor_tiles', 'hall'], ['porch', undefined, undefined]]);
  assert.match(await s.toast(), /become one room: Hall\. Dropped:/);
  await s.undo();
  assert.equal(await s.text(), start, 'the wall and the merge are one step');
  await remove();
  await s.answer('leave');
  assert.equal((await s.keys()).length, 3);
  assert.equal(await s.walls(), 4);
  await s.undo();

  // --- "Merge with…": the neighbour, what is kept; one step -------------------------------------------------------
  await s.select('ground.rooms[1]');
  await s.act('merge-room');
  assert.deepEqual(await card.locator('.neighbours button').allInnerTexts(), ['Kitchen', 'Porch']);
  await card.locator('[data-room=porch]').click();
  await card.locator('#room-new-name').fill('Entry');
  await s.answer('apply');
  assert.deepEqual((await s.rooms()).map((r) => [r.key, r.name]), [['kitchen', 'Kitchen'], ['hall', 'Entry']]);
  await s.undo();
  assert.equal(await s.text(), start);

  // --- "Split room": a line across it, no wall ---------------------------------------------------------------------
  await s.select('ground.rooms[1]');
  await s.act('split-room');
  await s.at(5, 2);
  await s.at(8, 2);
  await s.ready();
  assert.deepEqual(await s.keys(), ['kitchen', 'hall', 'porch', 'hall_2']);
  assert.equal(await s.walls(), 5);
  assert.match(await s.text(), /# keep me/);
  await page.screenshot({ path: join(shots, 'desktop-split-done.png') });
  await s.undo();
  assert.equal(await s.text(), start);
  await s.select('ground.rooms[1]');
  await s.act('split-room');
  assert.match(await page.locator('#tool-options').innerText(), /Split Hall/);
  await page.locator('#drawing-guide button', { hasText: 'Cancel' }).click();
  assert.doesNotMatch(await page.locator('#tool-options').innerText(), /Split Hall/);
  await page.context().close();

  // --- a phone, in Swedish: the actions in the sheet, the question above the tools ---------------------------------
  const p = await open({ width: 390, height: 844 }, 'sv', true);
  await p.select('ground.rooms[0]');
  await p.page.locator('#sheet-line').tap();           // the low sheet names the selection; open it (#577)
  await p.act('split-room');
  await p.page.screenshot({ path: join(shots, 'phone-split-tool.png') });
  await p.at(0, 3);
  await p.at(5, 3);
  await p.card.waitFor();
  const box = (await p.card.boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, 'the card is on the screen');
  await p.page.screenshot({ path: join(shots, 'phone-split-ask.png') });
  await p.answer('apply');
  assert.equal((await p.keys()).length, 4);
  await p.select('ground.rooms[1]');
  await p.page.locator('#sheet-line').tap();           // choosing the split tool dropped the sheet (#577)
  await p.act('merge-room');
  await p.card.locator('[data-room=porch]').click();
  await p.page.screenshot({ path: join(shots, 'phone-merge-ask.png') });
  await p.answer('leave');
  assert.equal((await p.keys()).length, 4);
  assert.deepEqual(errors, []);
  console.log('room-split: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
process.exit(0);
