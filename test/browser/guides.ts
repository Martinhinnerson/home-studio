// #211: construction guides. Pull a guide off a wall edge (dragged and typed, also off an angled wall), draw
// walls and rooms onto guides and their crossings, suspend snapping with Shift, check the reach in screen
// pixels at two zooms, and clear guides: the house text and the undo history never change through a guide.
// Run with bun test/browser/guides.ts. Screenshots: GUIDES_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'guides-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.GUIDES_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Guides   # keep me
site: {ground: false}
defaults: {wall: 0.2, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 6]}
      - {from: [8, 6], to: [3, 6]}
      - {from: [3, 6], to: [0, 2]}   # at an angle: direction (0.6, 0.8)
      - {from: [0, 2], to: [0, 0]}
    rooms: []
  - id: upper
    z: 3
    walls: [{from: [0, 0], to: [8, 0]}]
    rooms: []
`);
const server = serveEditor(() => new Map([['guides', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=guides&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  type P = [number, number];
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const pt = (p: P, dx = 0, dy = 0) => page.evaluate(([x, y, dx, dy]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left + dx, y: v + r.top + dy };
  }, [...p, dx, dy]);
  const move = async (p: P, dx = 0, dy = 0) => { const q = await pt(p, dx, dy); await page.mouse.move(q.x, q.y, { steps: 2 }); };
  const click = async (p: P, dx = 0, dy = 0) => { await move(p, dx, dy); await page.mouse.down(); await page.mouse.up(); await settle(); };
  const drag = async (a: P, b: P) => { await move(a); await page.mouse.down(); await move(b); await move(b); await page.mouse.up(); await settle(); };
  const tool = async (name: string) => { await page.locator(`[data-tool=${name}]`).first().evaluate((e: HTMLElement) => e.click()); await settle(); };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const layer = () => page.evaluate(() => {
    const l = (window as any).studio.tools.guides.layer;
    return { offsets: l.shown().map((g: any) => g.offset) as number[], count: l.guides.count as number, hot: l.hot as string };
  });
  const tag = () => page.evaluate(() => (window as any).studio.tools.walls.ov.tagText('snap') as string | null);
  const canUndo = () => page.evaluate(() => (window as any).studio.ed.history.canUndo as boolean);
  const floor = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  const before = await text();
  assert(before.includes('# keep me'));

  // ---- pull: dragged, typed beside the pointer, typed in the bar, off the angled wall -------------------
  await tool('guides');
  assert.equal(await page.locator('#ctx-tool').innerText(), 'Guides · temporary');
  await drag([4, 0.1], [4, 1.6]);
  assert.deepEqual((await layer()).offsets, [1.5], 'dragged 1.5 m off the wall face');
  await page.keyboard.type('1,25');
  await page.screenshot({ path: join(shots, 'typing.png') });
  await page.keyboard.press('Enter');
  assert.deepEqual((await layer()).offsets, [1.25], 'a typed distance moves the selected guide');
  await page.keyboard.press('Escape');
  await click([7.92, 3]);                                  // the east wall's inner face
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  assert.deepEqual((await layer()).offsets, [1.25, 2]);
  await page.keyboard.press('Escape');
  await click([1.5, 4], 4, 4);                             // the angled wall, on its inner side
  await page.fill('#guide-distance', '1');
  await page.press('#guide-distance', 'Enter');
  assert.deepEqual((await layer()).offsets, [1.25, 2, 1], 'typed in the option bar');
  assert.equal(await page.locator('#guide-clear').innerText(), 'Clear all (3)');
  // a drag that is given up changes nothing
  await move([2, 1.35]); await page.mouse.down(); await move([2, 2.5]);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual((await layer()).offsets, [1.25, 2, 1]);
  assert.equal(await text(), before);
  assert.equal(await canUndo(), false, 'a guide is not an undo step');
  await page.screenshot({ path: join(shots, 'guides.png') });

  // ---- draw onto them ---------------------------------------------------------------------------------
  // level guide y = 0.1 + 1.25 = 1.35; upright guide x = 7.9 - 2 = 5.9; the slope's is 1.1 m square off its centre line
  await tool('walls');
  await move([5.9, 1.35], 5, -5);
  assert.match((await tag())!, /^guide × guide · 5\.90, 1\.35$/);
  assert.equal((await layer()).hot.split('|').length, 2, 'both guides light up');
  await page.screenshot({ path: join(shots, 'snap.png') });
  await page.keyboard.down('Alt');
  assert.equal(await tag(), null, 'Alt suspends the snap at once');
  assert.equal((await layer()).hot, '');
  await page.keyboard.up('Alt');
  assert.match((await tag())!, /^guide × guide/);
  await click([5.9, 1.35], 5, -5);
  await click([8, 1.35], -3, 4);                           // the guide × the east wall
  await ready();
  await page.keyboard.press('Escape');
  // the drawn wall follows the five there were; after it, the rest of the east wall it splits (#363)
  let w = (await floor()).walls[5];
  assert.deepEqual([w.from, w.to], [[5.9, 1.35], [8, 1.35]], 'a wall from the crossing to the wall it meets');
  assert.deepEqual((await floor()).walls.slice(6).map((x: any) => [x.from, x.to]), [[[8, 1.35], [8, 6]]], 'which is split there');
  await click([4, 3]);
  await click([5.9, 3], 4, 6);                             // near the upright guide, a little off level
  await ready();
  await page.keyboard.press('Escape');
  w = (await floor()).walls.at(-1);
  assert.deepEqual([w.from, w.to], [[4, 3], [5.9, 3]], 'level, and exactly on the guide');
  // the same six pixels off with Alt held: no snap to anything
  await page.keyboard.down('Alt');
  await click([4, 4.013]);
  await click([5.9, 4.013], 6, 0);
  await page.keyboard.up('Alt');
  await ready();
  await page.keyboard.press('Escape');
  w = (await floor()).walls.at(-1);
  assert(Math.abs(w.to[0] - 5.9) > 0.01, `free of the guide: ${JSON.stringify(w)}`);
  while (await canUndo()) { await page.click('#undo'); await ready(); }
  assert.equal(await text(), before);
  assert.equal((await layer()).count, 3, 'undo leaves the guides');

  await tool('rooms');
  await page.uncheck('#room-walls');                      // the bare outline
  await drag([0.5, 0.5], [5.93, 1.38]);
  await ready();
  const rect = (await floor()).rooms[0].rects[0];
  assert.deepEqual(rect.slice(2), [5.9, 1.35], 'a room corner on the crossing');
  await click([2, 0.8]); await ready();                   // a click gives the new room its handles (#413)
  // its top edge dragged away and back: grabbed a little beside the edge, it still lands on the guide itself
  await drag([4.5, 1.35], [4.5, 2.5]); await ready();
  const away = (await floor()).rooms[0].rects[0][3];
  assert(Math.abs(away - 2.5) < 0.06, `edge moved to ${away}`);
  await move([4.5, away], 0, 4); await page.mouse.down(); await move([4.5, 1.8]); await move([4.5, 1.35], 0, 7); await page.mouse.up(); await ready();
  assert.equal((await floor()).rooms[0].rects[0][3], 1.35, 'a room edge on the guide');
  while (await canUndo()) { await page.click('#undo'); await ready(); }
  await page.click('#room-modes button[data-value=outline]');
  // the slope's guide meets the level one: its line passes 1.1 m from (0, 2) along (0.8, -0.6)
  const x = 0.88 + (0.6 / 0.8) * (1.35 - 1.34);
  await move([x, 1.35], 4, 4);
  assert.match((await tag())!, new RegExp(`^guide × guide · ${x.toFixed(2)}, 1\\.35$`));

  // ---- the reach is in screen pixels: ten pixels off snaps, sixteen does not, near and far -----------
  await page.evaluate(() => { (window as any).studio.ed.gridStep = 0; });
  for (const zoom of [6, 1 / 18]) {
    await page.evaluate((z) => {
      const { vp } = (window as any).studio;
      vp.zoomBy(z);
    }, zoom);
    await page.waitForTimeout(400);
    const at = await page.evaluate(() => {
      // a point of the level guide on screen, clear of walls and the other guides
      const { vp, tools } = (window as any).studio, m = vp.metresPerPixel(), t = vp.controls.target;
      const y = 1.35, W = vp.el.clientWidth;
      return { m, y, xs: [-0.3, -0.2, -0.1, 0.1, 0.2, 0.3].map((f) => t.x + f * W * m), shown: tools.guides.layer.shown().length };
    });
    const on = await page.evaluate(() => { const { vp } = (window as any).studio; const [, v] = vp.toScreen([0, 1.35, 0]); return v > 80 && v < vp.el.clientHeight - 160; });
    if (!on) await page.evaluate(() => { const { vp } = (window as any).studio; vp.panBy(0, 1.35 + vp.controls.target.z); });
    await settle();
    let found = false;
    for (const x of at.xs) {
      await move([x, at.y], 0, 10);
      const close = (await layer()).hot;
      await move([x, at.y], 0, 16);
      const off = (await layer()).hot;
      if (close === 'guide-1' && !off) { found = true; break; }
    }
    assert(found, `ten pixels snap and sixteen do not at ${at.m} m per pixel`);
  }
  await page.evaluate(() => { (window as any).studio.ed.gridStep = 0.05; });
  await page.keyboard.press('f');
  await page.waitForTimeout(400);

  // ---- floors, views, clearing -----------------------------------------------------------------------
  await page.keyboard.press('PageUp'); await settle();
  assert.deepEqual((await layer()).offsets, [], 'the guides belong to their floor');
  await page.keyboard.press('PageDown'); await settle();
  await page.keyboard.press('3'); await settle();
  assert.deepEqual((await layer()).offsets, [], 'plan only');
  await tool('guides');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'plan', 'the tool opens the plan');
  await click([3, 1.35]);
  await page.keyboard.press('Delete');
  assert.deepEqual((await layer()).offsets, [2, 1], 'one guide removed');
  await page.click('#guide-clear');
  assert.equal((await layer()).count, 0);
  assert.equal(await page.locator('#guide-clear').isDisabled(), true);
  assert.equal(await text(), before, 'the house text is byte-identical');

  // the sheet says how to suspend snapping
  await page.keyboard.press('?');
  assert.match(await page.locator('#help').innerText(), /Suspend all snapping[^\n]*\n?\s*hold\s*Alt/);
  await page.keyboard.press('Escape');

  // ---- a phone: the tool is in More and its bar stays inside the screen --------------------------------
  await page.setViewportSize({ width: 375, height: 760 });
  await settle();
  await page.click('#tools-more');
  await page.click('#extra-tools [data-tool=guides]');
  await page.keyboard.press('f');
  await page.waitForTimeout(400);
  await drag([6, 5.9], [6, 4.9]);                          // the north wall: clear of the option bar
  assert.equal((await layer()).count, 1);
  assert(await page.locator('#context-bar').evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  await page.locator('#guide-clear').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'phone.png') });
  await page.click('#guide-clear');
  assert.equal((await layer()).count, 0);
  assert.equal(await text(), before);
  assert.deepEqual(errors, []);
  console.log('guides: ok');
} finally {
  await browser.close();
  server.stop(true);
}
