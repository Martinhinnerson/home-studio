// "Mirror about a line…" (#210): from Arrange, draw the line (or click a wall), see the mirror image, finish. One undo
// step; a shared wall is refused. Mouse, then touch at 390 px. Run with bun run test:mirror-line; SHOTS=<folder>.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { chromium, deadline, serveEditor, stepTimeout } from './guard.ts';

deadline(600_000);
stepTimeout(90_000);

const HOUSE = `house: Mirror # kept
site: {ground: false}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [4, 0], outer: true}
      - {from: [4, 0], to: [4, 3]}
      - {from: [4, 3], to: [0, 3], outer: true}
      - {from: [0, 3], to: [0, 0], outer: true}
      - {from: [4, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 3], outer: true}
      - {from: [6, 3], to: [4, 3], outer: true}
      - {from: [8, 0], to: [11, 0], outer: true, openings: [{type: door, offset: 0.4, width: 0.9, door: {name: Shed, entity: binary_sensor.shed}}]} # the door
      - {from: [11, 0], to: [11, 2], outer: true}
      - {from: [11, 2], to: [8, 2], outer: true}
      - {from: [8, 2], to: [8, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 4, 3]]}
      - {key: kitchen, name: Kitchen, rects: [[4, 0, 6, 3]]}
      - {key: shed, name: Shed, rects: [[8, 0, 11, 2]]}
    furniture:
      - {id: sofa, type: sofa, model: loungeSofaCorner, at: [9, 1], size: [1.4, 1.2, 0.8]}
      - {id: desk, type: desk, at: [2, 1.5]}
`;
const folder = await mkdtemp(join(tmpdir(), 'mirror-line-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['mirror', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });
const errors: string[] = [];

async function open(width: number, height: number, touch = false, language = 'en') {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=mirror&view=plan&floor=main');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return page;
}
const select = (page: Page, refs: string[]) => page.evaluate((refs) => {
  const { ed } = (window as any).studio;
  const all = refs.map((r) => ed.selectionFrom(/\]$/.test(r) ? { src: r } : { uid: r }));
  ed.select(all[0] ?? null, all.slice(1));
}, refs);
const state = (page: Page) => page.evaluate(() => {
  const { ed } = (window as any).studio, f = ed.raw.floors[0];
  return {
    yaml: ed.doc.toString() as string, undo: ed.history.undoStack.length as number,
    walls: f.walls.length as number, rooms: f.rooms.length as number,
    sofa: f.furniture[0] as { at: number[]; size: number[]; rot?: number },
    selected: ed.selected.length as number,
    tool: document.querySelector<HTMLElement>('#context-bar')!.dataset.tool!,
    step: document.querySelector('#drawing-guide span')?.textContent ?? '',
  };
});
/** A plan point in the window's pixels. */
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio, r = vp.renderer.domElement.getBoundingClientRect(), [sx, sy] = vp.toScreen([x!, y!, 0]);
  return [r.left + sx, r.top + sy] as [number, number];
}, [x, y]);
const move = async (page: Page, x: number, y: number) => page.mouse.move(...await at(page, x, y), { steps: 3 });
const click = async (page: Page, x: number, y: number) => { await move(page, x, y); await page.mouse.down(); await page.mouse.up(); };
const tap = async (page: Page, x: number, y: number) => page.touchscreen.tap(...await at(page, x, y));
/** Until the drawing (the preview, while there is one) has this many walls. */
const drawn = (page: Page, walls: number) => page.waitForFunction((n) => (window as any).studio.ed.drawnHouse.floors[0].walls.length === n, walls);
const sofaDrawn = (page: Page, y: number) => page.waitForFunction((y) => Math.abs((window as any).studio.ed.drawnHouse.floors[0].furniture[0].at[1] - y) < 0.001, y);
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
const inTool = (page: Page) => page.waitForFunction(() => document.querySelector<HTMLElement>('#context-bar')!.dataset.tool === 'mirror-line');
const startLine = async (page: Page, copy: boolean) => {
  await page.click('#arrange-button');
  if (copy) await page.check('#arrange-copy'); else await page.uncheck('#arrange-copy');
  await page.click('#arrange-menu [data-arrange=mirror-line]');
  await inTool(page);
  assert.equal(await page.isChecked('#mirror-copy'), copy, 'the panel\'s choice comes along');
};
const FINISH = '#drawing-guide button:has-text("Finish")';
const undone = (page: Page) => page.waitForFunction(() => (window as any).studio.ed.history.undoStack.length === 0);

try {
  // --- mouse at 1440: a copy of the room about a drawn line
  const page = await open(1440, 900);
  const original = (await state(page)).yaml;
  await select(page, ['main.rooms[2]']);
  assert.equal(await page.isVisible('#arrange-button'), true, 'one room is enough');
  await startLine(page, true);
  assert.equal((await state(page)).selected, 1, 'the selection stays');
  await click(page, 12, -0.5);
  await move(page, 12.12, 2.6);      // nearly straight up: held to vertical
  await drawn(page, 15);
  let s = await state(page);
  assert.deepEqual([s.yaml === original, s.undo, s.walls], [true, 0, 11], 'only a preview');
  await shot(page, '1440-preview');
  await click(page, 12.12, 2.6);
  assert.match((await state(page)).step, /Finish/);
  await page.click(FINISH);
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls.length === 15);
  s = await state(page);
  assert.deepEqual([s.undo, s.rooms, s.tool], [1, 4, 'select']);
  assert.ok(s.selected >= 6, `the copy is selected: ${s.selected}`);
  assert.match(s.yaml, /# the door/);
  assert.equal(s.yaml.match(/binary_sensor\.shed/g)?.length, 1, 'no link on the copy');
  const xs = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls.slice(11).map((w: any) => w.from[0] + ',' + w.to[0]));
  assert.ok(xs.includes('16,13'), `held vertical at x = 12: ${xs}`);
  await shot(page, '1440-copied');
  await page.keyboard.press('Control+z');
  await undone(page);
  assert.equal((await state(page)).yaml, original, 'one undo');

  // --- in place, about a wall clicked on; Escape first
  await select(page, ['main.rooms[2]']);
  await startLine(page, false);
  await click(page, 9.6, 0);          // the body of the south wall: its centre line
  await sofaDrawn(page, -1);
  await shot(page, '1440-wall-line');
  await page.keyboard.press('Escape');
  await sofaDrawn(page, 1);
  s = await state(page);
  assert.deepEqual([s.tool, s.yaml === original, s.undo, s.selected], ['select', true, 0, 1]);
  await startLine(page, false);
  await click(page, 9.6, 0);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].at[1] === -1);
  s = await state(page);
  assert.equal(s.undo, 1);
  assert.deepEqual([s.sofa.size, s.walls], [[1.2, 1.4, 0.8], 11], 'the corner sofa is its mirror image');
  await page.keyboard.press('Control+z');
  await undone(page);
  assert.equal((await state(page)).yaml, original);

  // --- a shared wall: said before anything is done, Finish is off, and the buttons say it too
  await select(page, ['main.rooms[0]']);
  await startLine(page, false);
  await click(page, -1, 4);
  await click(page, 1, 4);
  assert.match((await state(page)).step, /also Kitchen’s/);
  assert.equal(await page.isDisabled(FINISH), true);
  await shot(page, '1440-shared');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await select(page, ['main.rooms[0]']);
  await page.click('#arrange-button');
  await page.click('#arrange-menu [data-arrange=mirror-x]');
  assert.match(await page.textContent('#toast') ?? '', /also Kitchen’s/);
  s = await state(page);
  assert.deepEqual([s.yaml === original, s.undo], [true, 0]);

  // --- what keeps its shape is said
  await page.keyboard.press('Escape');       // the panel
  await select(page, ['desk', 'sofa']);
  if (!await page.isVisible('#arrange-menu')) await page.click('#arrange-button');
  await page.click('#arrange-menu [data-arrange=mirror-x]');
  await page.waitForFunction(() => (window as any).studio.ed.history.undoStack.length === 1);
  assert.match(await page.textContent('#toast') ?? '', /1 kept its shape/);
  await page.context().close();

  // --- touch at 390 px: two taps and Finish
  const phone = await open(390, 780, true);
  const before = (await state(phone)).yaml;
  await select(phone, ['main.rooms[2]']);
  await shot(phone, '390-bar');
  await phone.tap('#arrange-button');
  await shot(phone, '390-panel');
  const panel = (await phone.locator('#arrange-menu').boundingBox())!;
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 390 && panel.y >= 0, `the panel fits: ${JSON.stringify(panel)}`);
  await phone.tap('label:has(#arrange-copy)');
  await phone.tap('#arrange-menu [data-arrange=mirror-line]');
  await inTool(phone);
  // about a line beyond the shed: there is room for the copy
  await tap(phone, 8, 3.2);
  await tap(phone, 11, 3.2);
  await drawn(phone, 15);
  await shot(phone, '390-preview');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'nothing sticks out');
  await phone.tap(FINISH);
  await phone.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls.length === 15);
  s = await state(phone);
  assert.deepEqual([s.undo, s.rooms], [1, 4]);
  await shot(phone, '390-copied');
  await phone.evaluate(() => (window as any).studio.ed.undo());
  await undone(phone);
  assert.equal((await state(phone)).yaml, before);
  await phone.context().close();

  // --- Swedish
  const sv = await open(390, 780, true, 'sv');
  await select(sv, ['main.rooms[0]']);
  await sv.tap('#arrange-button');
  await sv.tap('#arrange-menu [data-arrange=mirror-line]');
  await inTool(sv);
  await tap(sv, -0.5, 3.8);
  await tap(sv, 1.5, 3.8);
  await sv.waitForFunction(() => /hör också till Kitchen/.test(document.querySelector('#drawing-guide span')?.textContent ?? ''));
  await shot(sv, '390-swedish-shared');

  assert.deepEqual(errors, []);
  console.log('mirror-line: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
