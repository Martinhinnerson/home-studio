// #433: offset, extend and trim a selected wall from its actions. The preview is the command the click
// commits (same walls afterwards), Escape leaves, each change is one undo step, refusals are said and change
// nothing, and a door that goes with a trim is named and asked about. Run with bun run test:wall-trim.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(240000);
const HOUSE = `house: Walls # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2}]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
      - {from: [5, 0], to: [5, 3]}
      - {from: [10, 1], to: [16, 1], openings: [{type: door, offset: 4.5, width: 0.9}]}
      - {from: [14, 0], to: [14, 3]}
      - {from: [12, 0], to: [12, 3]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 5]]}
`;
const folder = await mkdtemp(join(tmpdir(), 'wall-trim-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['trim', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ask = await answerAsks(page);
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  await page.goto(server.url + '?example=trim&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const walls = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls.map((w: any) => [...w.from, ...w.to]) as number[][]);
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const inMode = () => page.evaluate(() => (window as any).studio.tools['wall-edit'].active as boolean);
  const preview = () => page.evaluate(() => {
    const w = (window as any).studio.tools['wall-edit'];
    return { cmd: w.plan?.cmd ?? null, refusal: w.plan?.refusal ?? null, walls: w.plan?.trial?.ok ? w.plan.trial.raw.floors[0].walls.map((x: any) => [...x.from, ...x.to]) as number[][] : null,
      note: w.ov.noteText as string | null, tag: w.ov.tagText('edit-tag') as string | null };
  });
  const select = (i: number) => page.evaluate((i) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: `main.walls[${i}]` })); }, i);
  const action = async (i: number, op: string) => { await select(i); await page.click(`#context-bar [data-wall-op=${op}]`); assert.ok(await inMode(), op + ' is on'); };
  const hover = async (x: number, y: number) => { await page.mouse.move(...await at(x, y)); };
  const click = async (x: number, y: number) => { await page.mouse.click(...await at(x, y)); await ready(); };
  const undo = async () => { await page.click('#undo'); await ready(); };
  const original = await walls(), file = await yaml();

  // offered for one selected wall, in the bar and the inspector
  assert.equal(await page.locator('#context-bar .wall-actions:visible').count(), 0);
  await select(0);
  assert.equal(await page.locator('#context-bar .wall-actions button:visible').count(), 3);
  assert.equal(await page.locator('#properties [data-wall-op]').count(), 3);
  await page.locator('#properties [data-wall-op=offset]').click();
  assert.ok(await inMode(), 'the inspector starts it too');
  await page.keyboard.press('Escape');
  assert.equal(await inMode(), false, 'Escape leaves');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection.src), 'main.walls[0]');

  // offset by pointing: the side and distance follow the pointer, and the click commits the preview
  await action(4, 'offset');
  await hover(3.5, 1.5);
  let shown = await preview();
  assert.deepEqual({ d: shown.cmd.distance, side: shown.cmd.side }, { d: 1.5, side: 'left' });
  await hover(6, 1.5);
  shown = await preview();
  assert.deepEqual({ d: shown.cmd.distance, side: shown.cmd.side }, { d: 1, side: 'right' });
  assert.equal(await yaml(), file, 'a preview changes nothing');
  await shot('01-offset');
  await click(6, 1.5);
  assert.deepEqual(await walls(), shown.walls);
  assert.deepEqual((await walls()).at(-1), [6, 0, 6, 3]);
  assert.equal(await inMode(), false);
  await undo();
  assert.equal(await yaml(), file, 'one step');

  // typing the distance: the pointer still chooses the side
  await action(4, 'offset');
  await hover(3, 1.5);
  await page.keyboard.type('0.8');
  shown = await preview();
  assert.deepEqual({ d: shown.cmd.distance, side: shown.cmd.side }, { d: 0.8, side: 'left' });
  await shot('02-typed');
  await page.keyboard.press('Enter');
  await ready();
  assert.deepEqual(await walls(), shown.walls);
  assert.deepEqual((await walls()).at(-1), [4.2, 0, 4.2, 3]);
  await undo();
  assert.equal(await yaml(), file);
  // ... and in the bar's field
  await action(4, 'offset');
  await page.fill('#wall-op-distance', '0.5');
  await page.press('#wall-op-distance', 'Enter');
  await ready();
  assert.equal((await walls()).length, original.length + 1);
  await undo();

  // the whole chain, dragged out from the wall: corners kept
  await action(0, 'offset');
  await page.click('#wall-op-chain [data-value=chain]');
  await page.mouse.move(...await at(4, 0));
  await page.mouse.down();
  await page.mouse.move(...await at(4, -0.5));
  await page.mouse.move(...await at(4, -1));
  shown = await preview();
  assert.equal(shown.walls!.length, original.length + 4);
  await shot('03-chain');
  await page.mouse.up();
  await ready();
  assert.deepEqual(await walls(), shown.walls);
  assert.deepEqual((await walls())[original.length], [-1, -1, 9, -1]);
  await undo();
  assert.equal(await yaml(), file);

  // move: the wall goes there with its window, joined walls stretch
  await action(0, 'offset');
  await page.click('#wall-op-copy [data-value=move]');
  await hover(3, -1);
  shown = await preview();
  assert.match(shown.note!, /goes along/);
  await click(3, -1);
  assert.deepEqual(await walls(), shown.walls);
  assert.deepEqual((await walls())[0], [0, -1, 8, -1]);
  await undo();
  assert.equal(await yaml(), file);

  // a refusal is said while pointing, and the click changes nothing
  await action(0, 'offset');
  await hover(3, 5);
  shown = await preview();
  assert.match(shown.refusal!, /already a wall there/);
  assert.match(shown.note!, /already a wall there/);
  await shot('04-refused');
  await click(3, 5);
  assert.equal(await yaml(), file);
  assert.ok(await inMode(), 'still on');
  await page.keyboard.press('Escape');

  // extend: on the wall itself, the nearest wall ahead of the pointed end; the room is split, and said
  await action(4, 'extend');
  await hover(5, 2.5);
  shown = await preview();
  assert.deepEqual({ end: shown.cmd.end, to: shown.cmd.to }, { end: 'to', to: 'main.walls[2]' });
  assert.match(shown.note!, /Hall is split in two/);
  await shot('05-extend');
  await click(5, 2.5);
  assert.deepEqual(await walls(), shown.walls);
  assert.deepEqual((await walls())[4], [5, 0, 5, 5]);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms.length), 2);
  await undo();
  assert.equal(await yaml(), file);
  // ... or point at the wall to meet
  await action(4, 'extend');
  await hover(2, 5);
  assert.equal((await preview()).cmd.to, 'main.walls[2]');
  // a parallel wall never meets it
  await hover(8, 2);
  assert.match((await preview()).refusal!, /parallel/);
  await click(8, 2);
  assert.equal(await yaml(), file);
  await page.keyboard.press('Escape');

  // #451: an unclear split or merge is asked after the wall is changed, in the same undo step
  const change = (fn: string) => page.evaluate((src) => (window as any).studio.ed.edit(new Function('d', src)), fn);
  const rooms = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms.map((r: any) => r.key) as string[]);
  const card = page.locator('#room-ask');
  await change("d.set(['floors',0,'walls',4,'from'],[4,0]); d.set(['floors',0,'walls',4,'to'],[4,3]); d.set(['floors',0,'rooms',0,'area'],'hall')");
  await ready();
  let before = await yaml();
  await action(4, 'extend');
  await hover(4, 2.5);
  assert.match((await preview()).note!, /You are asked what the rooms keep/);
  await click(4, 2.5);
  await card.waitFor();
  assert.match(await card.innerText(), /Split Hall\?/);
  assert.deepEqual(await rooms(), ['hall']);
  await shot('05b-extend-ask');
  await card.locator('[data-act=apply]').click();
  await ready();
  assert.deepEqual(await rooms(), ['hall', 'hall_2']);
  await undo();
  assert.equal(await yaml(), before, 'wall and split are one step');
  await undo();
  assert.equal(await yaml(), file);
  await change("d.set(['floors',0,'walls',4,'from'],[4,0]); d.set(['floors',0,'walls',4,'to'],[4,5]); d.set(['floors',0,'walls',6,'from'],[0,2]); d.set(['floors',0,'walls',6,'to'],[8,2]); d.set(['floors',0,'rooms'],[{key:'west',name:'West',area:'west',rects:[[0,0,4,5]]},{key:'east',name:'East',area:'east',rects:[[4,0,8,5]]}])");
  await ready();
  before = await yaml();
  await action(4, 'trim');
  await hover(4, 4);
  assert.match((await preview()).note!, /You are asked what the rooms keep/);
  await click(4, 4);
  await card.waitFor();
  assert.match(await card.innerText(), /Merge (West \+ East|East \+ West)\?/);
  assert.deepEqual((await walls())[4], [4, 0, 4, 2]);
  await shot('05c-trim-ask');
  await card.locator('[data-act=apply]').click();
  await ready();
  assert.equal((await rooms()).length, 1);
  await undo();
  assert.equal(await yaml(), before);
  await undo();
  assert.equal(await yaml(), file);

  // trim: a middle piece is refused; the door's piece is named, asked about, and goes
  await action(5, 'trim');
  await hover(13, 1);
  assert.match((await preview()).refusal!, /middle piece/);
  await hover(15.5, 1);
  shown = await preview();
  assert.deepEqual({ at: shown.cmd.at, keep: shown.cmd.keep }, { at: 'main.walls[6]', keep: 'from' });
  assert.match(shown.note!, /Removed with that part: 1 door/);
  await shot('06-trim-door');
  ask.answer = false;
  await click(15.5, 1);
  await ask.until(1);
  assert.match(ask.last(), /1 door/);
  assert.equal(await yaml(), file, 'declined');
  ask.answer = true;
  await click(15.5, 1);
  await ask.until(2);
  await ready();
  assert.deepEqual(await walls(), shown.walls);
  assert.deepEqual((await walls())[5], [10, 1, 14, 1]);
  await undo();
  assert.equal(await yaml(), file);
  await action(5, 'trim');
  await hover(11, 1);
  shown = await preview();
  await click(11, 1);
  assert.deepEqual(await walls(), shown.walls);
  assert.deepEqual((await walls())[5], [12, 1, 16, 1]);
  await undo();
  assert.equal(await yaml(), file);

  // a locked wall says why, in the preview
  await select(4);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.lock(ed.raw, [ed.selection]); ed.emit('selection'); });
  await action(4, 'extend');
  await hover(5, 2.5);
  assert.match((await preview()).refusal!, /locked/i);
  await click(5, 2.5);
  assert.equal(await yaml(), file);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.unlockAll(); ed.emit('selection'); });

  // another tool ends it
  await action(4, 'offset');
  await page.click('#tools [data-tool=measure]');
  assert.equal(await inMode(), false);
  await page.click('#tools [data-tool=select]');
  assert.equal(await yaml(), file);

  // phone width: a tap shows it, Finish does it
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForTimeout(300);
  await select(4);
  await page.locator('#context-bar [data-wall-op=offset]').scrollIntoViewIfNeeded();
  await shot('07-phone-selected');
  await page.locator('#context-bar [data-wall-op=offset]').click();
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on('pageerror', (e) => errors.push(e.message));
  await small.goto(server.url + '?example=trim&view=plan&floor=main');
  await small.waitForFunction(() => (window as any).studio?.ed.ready);
  const spot = (x: number, y: number) => small.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  await small.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[4]' })); });
  await small.locator('#context-bar [data-wall-op=extend]').click();
  await small.waitForTimeout(400);      // the plan takes the sheet's place
  await small.touchscreen.tap(...await spot(5, 2.5));
  await small.waitForFunction(() => !!(window as any).studio.tools['wall-edit'].plan?.cmd);
  const count = () => small.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[4].to[1] as number);
  assert.equal(await count(), 3, 'the first tap only shows it');
  if (process.env.SHOTS) await small.screenshot({ path: join(process.env.SHOTS, '08-phone-extend.png') });
  await small.getByRole('button', { name: 'Finish' }).click();
  await small.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[4].to[1] === 5);
  await small.evaluate(() => { const { ed } = (window as any).studio; ed.undo(); ed.select(ed.selectionFrom({ src: 'main.walls[0]' })); });
  await small.locator('#context-bar [data-wall-op=offset]').click();
  await small.waitForTimeout(400);      // the plan takes the sheet's place
  await small.touchscreen.tap(...await spot(3, -0.8));
  assert.deepEqual(await small.evaluate(() => { const p = (window as any).studio.tools['wall-edit'].plan?.cmd; return [p?.op, p?.distance, p?.side]; }), ['wall.offset', 0.8, 'right']);
  if (process.env.SHOTS) await small.screenshot({ path: join(process.env.SHOTS, '09-phone-offset.png') });
  assert.deepEqual(errors, []);
  console.log('wall-trim: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
