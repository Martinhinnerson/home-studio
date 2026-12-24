// #439: section lines on the plan and the front view of a wall. Draw a line and choose its side, flip it, drag
// an end, rename, delete and undo; walls win under the pointer and a hidden layer is not clickable; the section
// opens over the plan, follows edits and undo and closes with Escape; a wall's two faces from the front.
// Run with bun test/browser/section-line.ts. Screenshots: SECTION_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'section-line-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SECTION_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Sections   # keep me
site: {ground: false}
defaults: {wall: 0.2, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: door, offset: 1, width: 0.9}, {type: window, offset: 4, width: 1.4}], electrical: [{id: o1, type: outlet, offset: 3}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 5, 6]]}
      - {key: study, name: Study, rects: [[5, 0, 8, 6]]}
`);
const server = serveEditor(() => new Map([['sections', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=sections&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  type P = [number, number];
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const pt = (p: P) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, p);
  const move = async (p: P) => { const q = await pt(p); await page.mouse.move(q.x, q.y, { steps: 3 }); };
  const click = async (p: P) => { await move(p); await page.mouse.down(); await page.mouse.up(); await ready(); };
  const drag = async (a: P, b: P) => { await move(a); await page.mouse.down(); await move(b); await page.mouse.up(); await ready(); };
  const tool = async (name: string) => { await page.locator(`[data-tool=${name}]`).first().evaluate((e: HTMLElement) => e.click()); await settle(); };
  const sections = () => page.evaluate(() => (window as any).studio.ed.raw.sections ?? []);
  const selection = () => page.evaluate(() => (window as any).studio.ed.selection?.src ?? null as string | null);
  // the lines are drawn with the next frame
  const lines = async () => { await settle(); return page.locator('#plan-sections [data-section]').count(); };
  const selected = async () => { await settle(); return page.locator('#plan-sections .selected').count(); };
  const undo = async () => { await page.keyboard.press('Control+z'); await ready(); };
  const redo = async () => { await page.keyboard.press('Control+Shift+z'); await ready(); };
  const drawing = async () => {
    const src = await page.locator('#section-view img').getAttribute('src');
    return decodeURIComponent(src!.slice(src!.indexOf(',') + 1));
  };
  const layerBox = () => page.locator('#plan-layers input[data-layer=sections]');
  const showLayer = async (on: boolean) => { await layerBox().evaluate((e: HTMLInputElement, on) => { if (e.checked !== on) e.click(); }, on); await settle(); };

  // ---- none yet: the layer is off, the tool turns it on ------------------------------------------------
  assert.equal(await layerBox().isChecked(), false);
  assert.equal(await lines(), 0);
  await tool('section');
  assert.equal(await page.locator('#ctx-tool').innerText(), 'Section line');
  assert.equal(await layerBox().isChecked(), true);

  // ---- draw: two points, then the side; Escape gives up a draft ----------------------------------------
  await click([-1, 3]);
  await page.keyboard.press('Escape');
  await click([-1, 3]);
  await click([9, 3]);
  await move([4, 5]);
  assert.equal(await page.locator('#plan-sections [data-draft]').getAttribute('data-look'), 'left');
  await move([4, 1]);
  assert.equal(await page.locator('#plan-sections [data-draft]').getAttribute('data-look'), 'right');
  await click([4, 5]);
  assert.deepEqual(await sections(), [{ id: 'a', name: 'A', from: [-1, 3], to: [9, 3], look: 'left' }]);
  assert.equal(await lines(), 1);
  assert.equal(await selected(), 1);
  assert.equal(await page.locator('#plan-sections [data-draft]').count(), 0);
  await undo();
  assert.deepEqual(await sections(), [], 'drawing is one undo step');
  assert.equal(await page.locator('#section-bar').isVisible(), false);
  await redo();
  assert.equal((await sections()).length, 1);

  // ---- select, flip, drag an end, rename, delete -------------------------------------------------------
  await tool('select');
  await click([-0.5, 3]);
  assert.equal(await selected(), 1, 'the line is selected where nothing else is');
  await page.click('#section-bar [data-act=flip]');
  await ready();
  assert.equal((await sections())[0].look, 'right');
  await page.keyboard.press('x');
  await ready();
  assert.equal((await sections())[0].look, 'left', 'X flips too');
  await drag([9, 3], [9, 2]);
  assert.deepEqual((await sections())[0].to, [9, 2]);
  await undo();
  assert.deepEqual((await sections())[0].to, [9, 3]);
  await redo();
  // an end dragged and given up with Escape changes nothing
  await move([9, 2]); await page.mouse.down(); await move([9, 5]);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await ready();
  assert.deepEqual((await sections())[0].to, [9, 2]);
  await page.fill('#section-name', 'Through the hall');
  await page.press('#section-name', 'Enter');
  await ready();
  assert.equal((await sections())[0].name, 'Through the hall');
  await page.screenshot({ path: join(shots, 'desktop-line.png') });
  await page.click('#section-bar [data-act=delete]');
  await ready();
  assert.deepEqual(await sections(), []);
  await undo();
  assert.equal((await sections())[0].name, 'Through the hall');
  await click([-0.5, 2.95]);
  await page.keyboard.press('Delete');
  await ready();
  assert.deepEqual(await sections(), [], 'Delete removes the selected line');
  await undo();

  // ---- walls win under the pointer; a hidden layer is not clickable ------------------------------------
  const onWall = async () => { const [s] = await sections(); return [5, s.from[1] + (s.to[1] - s.from[1]) * (5 - s.from[0]) / (s.to[0] - s.from[0])] as P; };
  await click(await onWall());
  assert.equal(await selection(), 'main.walls[4]', 'the wall, not the line across it');
  assert.equal(await selected(), 0);
  await click([-0.5, 2.96]);
  assert.equal(await selected(), 1);
  assert.equal(await selection(), null);
  await page.keyboard.press('Escape');
  assert.equal(await selected(), 0);
  await showLayer(false);
  assert.equal(await lines(), 0);
  await click([-0.5, 2.96]);
  assert.equal(await page.locator('#section-bar').isVisible(), false, 'hidden lines take no click');
  await showLayer(true);
  assert.equal(await lines(), 1);

  // ---- the cut drawing: follows an edit and undo, closes with Escape -----------------------------------
  await click([-0.5, 2.96]);
  await page.click('#section-bar [data-act=show]');
  await page.locator('#section-view img').waitFor();
  assert.match(await drawing(), /data-section="a"/);
  assert.equal(await page.locator('#section-view h2').innerText(), 'Section Through the hall');
  assert(await page.locator('#section-view img').evaluate((e: HTMLImageElement) => e.naturalWidth > 0), 'the drawing renders');
  await page.screenshot({ path: join(shots, 'desktop-section.png') });
  const before = await drawing();
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'height'], 3.2)));
  await ready();
  const after = await drawing();
  assert.notEqual(after, before, 'the drawing follows the edit');
  await undo();
  assert.equal(await drawing(), before, 'and undo');
  await page.click('#section-view [data-act=zoom]');
  assert(await page.locator('#section-view img').evaluate((e) => e.getBoundingClientRect().width > e.parentElement!.clientWidth));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#section-view').count(), 0);
  // the line deleted while the view is open: the view goes with it
  await click([-0.5, 2.96]);
  await page.click('#section-bar [data-act=show]');
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['sections'])));
  await ready();
  assert.equal(await page.locator('#section-view').count(), 0);
  await undo();

  // ---- a wall from the front, both sides ----------------------------------------------------------------
  await click([2.5, 0]);
  assert.equal(await selection(), 'main.walls[0]');
  await page.getByRole('button', { name: 'Front view' }).click();
  await page.locator('#section-view img').waitFor();
  let svg = await drawing();
  assert.match(svg, /data-face-side="inner"/);
  assert.equal(svg.match(/data-opening=/g)?.length, 2);
  assert.match(svg, /data-point="o1"/);
  assert.equal(await page.locator('#section-view h2').innerText(), 'Front view · Inside');
  await page.screenshot({ path: join(shots, 'desktop-front-inside.png') });
  await page.click('#section-view [data-act=outer]');
  svg = await drawing();
  assert.match(svg, /data-face-side="outer"/);
  assert.doesNotMatch(svg, /data-point="o1"/);
  assert.equal(await page.locator('#section-view [data-act=outer]').getAttribute('aria-pressed'), 'true');
  await page.screenshot({ path: join(shots, 'desktop-front-outside.png') });
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['floors', 0, 'walls', 0, 'openings', 1])));
  await ready();
  assert.equal((await drawing()).match(/data-opening=/g)?.length, 1, 'follows the edit');
  await undo();
  assert.equal((await drawing()).match(/data-opening=/g)?.length, 2);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#section-view').count(), 0);
  assert.equal(await selection(), 'main.walls[0]', 'Escape closed the view only');
  // an inner wall is seen from its two compass sides
  await click([5, 4.5]);
  await page.getByRole('button', { name: 'Front view' }).click();
  await page.locator('#section-view img').waitFor();
  assert.deepEqual(await page.locator('#section-view .faces button').allInnerTexts(), ['From the west', 'From the east']);
  await page.click('#section-view [data-act=right]');
  assert.match(await drawing(), /data-face-side="right"/);
  await page.click('#section-view [data-act=close]');
  assert.equal(await page.locator('#section-view').count(), 0);
  assert((await page.evaluate(() => (window as any).studio.ed.doc.toString() as string)).includes('# keep me'));

  // ---- a phone ------------------------------------------------------------------------------------------
  await page.setViewportSize({ width: 375, height: 760 });
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await settle();
  await page.click('#tools-more');
  await page.click('#extra-tools [data-tool=section]');
  await page.keyboard.press('f');
  await page.waitForTimeout(400);
  await tool('select');
  const [cut] = await sections();
  await click([-0.6, cut.from[1] + (cut.to[1] - cut.from[1]) * 0.4 / (cut.to[0] - cut.from[0])]);
  assert.equal(await selected(), 1);
  const inside = (css: string) => page.locator(css).evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });
  assert(await inside('#section-bar'), 'the bar is on screen');
  await page.screenshot({ path: join(shots, 'phone-line.png') });
  await page.click('#section-bar [data-act=show]');
  await page.locator('#section-view img').waitFor();
  assert(await inside('#section-view') && await inside('#section-view [data-act=close]'));
  await page.screenshot({ path: join(shots, 'phone-section.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[0]' })); });
  await settle();
  await page.getByRole('button', { name: 'Front view' }).click();
  await page.locator('#section-view img').waitFor();
  assert(await inside('#section-view [data-act=close]'));
  await page.screenshot({ path: join(shots, 'phone-front.png') });
  await page.click('#section-view [data-act=close]');
  assert.deepEqual(errors, []);
  console.log('section-line: ok');
} finally {
  await browser.close();
  server.stop(true);
}
