// Rules that hold while editing (#438): every edit goes through Editor.edit, so a wall dragged, a value typed and a
// direct document change all keep a window centred and two pieces apart, in the same undo step.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'hs-rules-'));
writeFileSync(join(dir, 'house.yaml'), `house: Rules
floors:
  - id: main
    name: Main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.12, openings: [{type: window, offset: 1, width: 1}]}
      - {from: [6, 0], to: [6, 4], thickness: 0.12}
    furniture:
      - {id: desk, type: box, name: Desk, at: [1, 2], size: [1, 0.6, 0.7]}
      - {id: shelf, type: box, name: Shelf, at: [2.5, 2], size: [1, 0.6, 0.7]}
constraints:
  - {id: g, kind: gap, a: desk, b: shelf, axis: x, distance: 0.5}
`);
const server = serveEditor(() => new Map([['house', dir]]), 0, true);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 850 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=house&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio, f = ed.raw.floors[0];
    return { offset: f.walls[0].openings[0]?.offset, desk: f.furniture.find((i: any) => i.id === 'desk')?.at, shelf: f.furniture.find((i: any) => i.id === 'shelf')?.at, rules: (ed.raw.constraints ?? []).map((c: any) => c.kind) };
  });
  const edit = (path: (string | number)[], value: unknown) => page.evaluate(([p, v]) => (window as any).studio.ed.edit((d: any) => d.set(p, v)), [path, value] as const);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  const pick = () => page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[0]', 0)); });
  const start = await state();

  // turning it on centres the window
  await pick();
  await page.check('[name=keep-centred]');
  assert.equal((await state()).offset, 2.5);
  if (shots) await page.screenshot({ path: join(shots, '1-window.png') });
  // a longer wall, changed directly: the window follows, one undo takes both back
  assert.equal(await edit(['floors', 0, 'walls', 0, 'to'], [8, 0]), true);
  assert.equal((await state()).offset, 3.5);
  await undo();
  assert.equal((await state()).offset, 2.5);
  // sliding the window itself is refused, in words that say what to do
  assert.equal(await edit(['floors', 0, 'walls', 0, 'openings', 0, 'offset'], 0.5), false);
  assert.match(await page.evaluate(() => (window as any).studio.ed.refusal), /remove the rule under House/);
  assert.equal((await state()).offset, 2.5);

  // two pieces: one moves, the other keeps its distance
  assert.equal(await edit(['floors', 0, 'furniture', 0, 'at'], [1.4, 2]), true);
  assert.deepEqual((await state()).shelf, [2.9, 2]);
  await undo();
  assert.deepEqual((await state()).shelf, start.shelf);

  // deleting a piece takes its rule along
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['floors', 0, 'furniture', 1])));
  assert.deepEqual((await state()).rules, ['centre']);
  await undo();
  assert.deepEqual((await state()).rules, ['gap', 'centre']);

  // the list under House, and removing one there
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.click('#panel-tabs [data-tab=house]');
  const list = page.locator('[data-rules]');
  assert.match(await list.innerText(), /Desk and Shelf stay 50 cm apart/);
  await list.scrollIntoViewIfNeeded();
  if (shots) await page.screenshot({ path: join(shots, '2-house.png') });
  await list.locator('button').first().click();
  assert.deepEqual((await state()).rules, ['centre']);
  await pick();
  await page.uncheck('[name=keep-centred]');
  assert.deepEqual((await state()).rules, []);
  assert.equal((await state()).offset, 2.5, 'it stays where it is');
  assert.equal(await edit(['floors', 0, 'walls', 0, 'openings', 0, 'offset'], 0.5), true);

  // #441: "Keep this distance" for two selected pieces, one undo step
  const two = (p = page) => p.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.select(ed.selectionFrom({ uid: 'desk' }), [ed.selectionFrom({ uid: 'shelf' })]);
  });
  const frames = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const keep = async () => { await two(); await page.click('#arrange-button'); await page.click('[data-arrange=keep-distance]'); };
  await two();
  await page.click('#arrange-button');
  if (shots) await page.screenshot({ path: join(shots, '3-arrange.png') });
  await page.click('[data-arrange=keep-distance]');
  assert.deepEqual((await state()).rules, ['gap']);
  assert.match(await page.locator('#toast').innerText(), /Desk and Shelf stay 50 cm apart\. Listed under House, Rules\./);
  await undo();
  assert.deepEqual((await state()).rules, []);
  await keep();
  await keep();
  assert.deepEqual((await state()).rules, ['gap']);
  assert.match(await page.locator('#toast').innerText(), /already keep a distance/);
  await page.keyboard.press('Escape');

  // while a piece is dragged, its partner is shown where the release puts it
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  const before = await state();
  await page.mouse.click(...await at(1, 2));   // a drag moves what is selected (#483)
  await page.mouse.move(...await at(1, 2));
  await page.mouse.down();
  await page.mouse.move(...await at(1, 1.6), { steps: 4 });
  await page.mouse.move(...await at(1, 1.2), { steps: 4 });
  await frames();
  const followed = await page.evaluate(() => (window as any).studio.tools.select.follows.shown.items.map((i: any) => ({ uid: i.uid, by: i.by })));
  assert.equal(followed.length, 1);
  assert.equal(followed[0].uid, 'shelf');
  assert.deepEqual((await state()).shelf, before.shelf, 'a preview changes nothing');
  if (shots) await page.screenshot({ path: join(shots, '4-drag.png') });
  await page.mouse.up();
  const dropped = await state();
  assert.deepEqual(dropped.shelf, before.shelf.map((v: number, i: number) => Math.round((v + followed[0].by[i]) * 1000) / 1000));
  assert.equal(await page.evaluate(() => (window as any).studio.tools.select.follows.shown), null);
  await undo();
  assert.deepEqual((await state()).shelf, before.shelf, 'one step');

  // a dragged wall end shows the centred window where it will be
  await pick();
  await page.check('[name=keep-centred]');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[0]' })); });
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.mouse.move(...await at(6, 0));
  await page.mouse.down();
  await page.mouse.move(...await at(7, 0), { steps: 5 });
  await page.mouse.move(...await at(8, 0), { steps: 5 });
  await frames();
  const shown = await page.evaluate(() => (window as any).studio.tools.select.handles.drag0.follows.shown.openings.map((o: any) => o.offset));
  if (shots) await page.screenshot({ path: join(shots, '5-wall-drag.png') });
  await page.mouse.up();
  assert.deepEqual(shown, [(await state()).offset]);
  assert.equal((await state()).offset, 3.5);

  // on a phone the same button is in the Arrange panel
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(`${server.url}?example=house&view=plan`);
  await phone.waitForFunction(() => (window as any).studio?.ed.ready);
  await phone.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['constraints'])));
  await two(phone);
  await phone.click('#arrange-button');
  if (shots) await phone.screenshot({ path: join(shots, '6-phone-arrange.png') });
  await phone.click('[data-arrange=keep-distance]');
  assert.equal(await phone.evaluate(() => (window as any).studio.ed.raw.constraints.length), 1);
  if (shots) await phone.screenshot({ path: join(shots, '7-phone-kept.png') });
  assert.deepEqual(errors, []);
  console.log('Rules hold while editing: passed');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}
