// #211: construction guides. Pull a guide off a wall edge (dragged and typed, also off an angled wall), draw
// walls and rooms onto guides and their crossings, suspend snapping with Alt, check the reach in screen
// pixels at two zooms, and clear guides: the house text and the undo history never change through a guide.
// Then (#376) guides square to a wall and from another guide, furniture, a door and a whole wall onto them,
// hidden guides, and all of it by an emulated finger on a phone and a tablet.
// Run with bun test/browser/guides.ts. Screenshots: GUIDES_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import { toggleLayers } from './show-open.ts';

deadline(230000);        // four pages, two of them by touch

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
// #376: a box of a house with a wall across it, a door in that wall and a table
const plain = await mkdtemp(join(tmpdir(), 'guides-plain-'));
track(() => rm(plain, { recursive: true, force: true }));
await writeFile(join(plain, 'house.yaml'), `house: Plain
site: {ground: false}
defaults: {wall: 0.2, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 6]}
      - {from: [8, 6], to: [0, 6]}
      - {from: [0, 6], to: [0, 0]}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 4, width: 0.9}]}
    furniture:
      - {id: board, type: table, at: [2, 3], size: [1.6, 0.8, 0.75]}
    rooms: []
`);
const server = serveEditor(() => new Map([['guides', dir], ['plain', plain]]));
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
  assert.equal(await page.locator('#ctx-tool').innerText(), 'Guides');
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
  assert.match(await page.locator('#help').innerText(), /Suspend all snapping[^\n]*\n?\s*hold\s*(Alt|⌥)/);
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

  // ---- #376: more guides, and what snaps to them ------------------------------------------------------
  type Setup = { width: number; height: number; touch?: boolean; local?: Record<string, string> };
  const open = async ({ width, height, touch = false, local = {} }: Setup) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
    await context.addInitScript((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, local);
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.url + '?example=plain&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
    const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
    const at = (p: P, dx = 0, dy = 0) => page.evaluate(([x, y, dx, dy]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return { x: u + r.left + dx!, y: v + r.top + dy! };
    }, [...p, dx, dy] as number[]);
    const cdp = await context.newCDPSession(page);
    const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ ...p, id: 0 }] : [] });
    type Spot = { x: number; y: number };
    /** Press, move in steps, and let go unless `hold`. */
    const drag = async (a: Spot, b: Spot, hold = false) => {
      const step = (i: number) => ({ x: a.x + (b.x - a.x) * i / 5, y: a.y + (b.y - a.y) * i / 5 });
      if (touch) await finger('touchStart', a); else { await page.mouse.move(a.x, a.y); await page.mouse.down(); }
      for (let i = 1; i <= 5; i++) if (touch) await finger('touchMove', step(i)); else await page.mouse.move(step(i).x, step(i).y);
      await settle();
      if (!hold) await lift();
    };
    const lift = async () => { if (touch) await finger('touchEnd'); else await page.mouse.up(); await ready(); };
    const tap = async (q: Spot) => { if (touch) await page.touchscreen.tap(q.x, q.y); else await page.mouse.click(q.x, q.y); await settle(); };
    const tool = async (name: string) => { await page.locator(`[data-tool=${name}]`).first().evaluate((e: HTMLElement) => e.click()); await settle(); };
    const guides = () => page.evaluate(() => {
      const s = (window as any).studio, l = s.tools.guides.layer;
      return { list: l.guides.list('main').map((g: any) => [g.of ?? g.from, g.offset]) as [string, number][], shown: l.shown().length as number, hot: (l.hot ? l.hot.split('|') : []) as string[], tag: s.tools.guides.ov.tagText('guide-tag') as string | null };
    });
    const floor = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
    const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const undo = async () => { while (await page.evaluate(() => (window as any).studio.ed.history.canUndo)) { await page.evaluate(() => (window as any).studio.ed.undo()); await ready(); } };
    return { page, context, at, drag, lift, tap, tool, guides, floor, text, undo, settle, ready, shot: (name: string) => page.screenshot({ path: join(shots, name + '.png') }) };
  };
  const near = (a: number, b: number, what: string, by = 0.0011) => assert(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);
  {
    const e = await open({ width: 1280, height: 860 }), { page } = e, was = await e.text();
    const tagOf = (name: string) => page.evaluate((n) => (window as any).studio.tools.walls.ov.tagText(n) as string | null, name);
    await e.tool('guides');
    // square to the south wall: a click on its end, then a drag along it, measured from the nearer end
    await page.click('#guide-direction button[data-value=square]');
    assert.equal(await page.locator('#guide-from').isVisible(), false);
    const beside = await e.at([0.1, 0]);
    await page.mouse.move(beside.x, beside.y); await e.settle();
    assert.equal((await e.guides()).tag, '0.000 m from the wall end', 'the place shows before the click');
    await e.tap(beside);
    assert.deepEqual((await e.guides()).list, [['end', 0]], 'through the end of the wall');
    await page.keyboard.press('Escape');
    await e.drag(await e.at([2, 0]), await e.at([3.5, 0]));
    assert.deepEqual((await e.guides()).list, [['end', 0], ['end', 3.5]]);
    // from that guide: with the copy key, then with the button and a typed distance
    await page.keyboard.down('Control');
    await e.drag(await e.at([3.5, 3]), await e.at([2.5, 3]), true);
    assert.equal((await e.guides()).tag, '1.000 m from the guide');
    await e.shot('from-guide');
    await e.lift();
    await page.keyboard.up('Control');
    assert.deepEqual((await e.guides()).list, [['end', 0], ['end', 3.5], ['guide', 1]], 'a new guide, the first where it was');
    await e.tap(await e.at([3.5, 2]));
    await page.click('#guide-pull');
    await page.fill('#guide-distance', '0.6');
    await page.press('#guide-distance', 'Enter');
    assert.deepEqual((await e.guides()).list[3], ['guide', 0.6]);        // x = 4.1
    await page.keyboard.press('Delete');
    await page.click('#guide-direction button[data-value=parallel]');
    await e.drag(await e.at([1.5, 0.1]), await e.at([1.5, 2.1]));          // level, y = 2.1
    await page.keyboard.press('Escape');
    assert.equal((await e.guides()).list.length, 4);
    await e.shot('square');

    // furniture: the table's corner on the crossing of x = 3.5 and y = 2.1
    await e.tool('select');
    const board = async () => (await e.floor()).furniture[0].at as P;
    await e.tap(await e.at([2, 3]));
    const to = await e.at([2.7, 2.5], 4, 5);
    await e.drag(await e.at([2, 3]), to, true);
    assert.equal((await e.guides()).hot.length, 2, 'both guides light up');
    await e.shot('furniture');
    await e.lift();
    assert.deepEqual(await board(), [2.7, 2.5], 'the table\'s corner on the crossing');
    assert.deepEqual((await e.guides()).hot, [], 'and rest again');
    await e.undo();
    // Alt: no snapping
    await e.tap(await e.at([2, 3]));
    await page.keyboard.down('Alt');
    await e.drag(await e.at([2, 3]), await e.at([2.7, 2.5], 4, 5), true);
    assert.deepEqual((await e.guides()).hot, []);
    await e.lift();
    await page.keyboard.up('Alt');
    assert((await board())[0] !== 2.7);
    await e.undo();

    // a new table from the library: its corner there too
    const put = await e.at([4.3, 2.5], 4, 5);
    const placed = await page.evaluate(([x, y]) => {
      const s = (window as any).studio, ev = new PointerEvent('pointermove', { clientX: x!, clientY: y! });
      s.tools.place.choose('table');
      const [w, d] = s.tools.place.item.size, [px, py] = s.tools.place.point(ev);
      const hot = s.tools.guides.layer.hot as string;
      s.tools.place.deactivate();
      return { left: px - w / 2, right: px + w / 2, near: py - d / 2, middle: [px, py], hot };
    }, [put.x, put.y]);
    assert(placed.hot, 'the guides light up while placing');
    assert([placed.left, placed.right, placed.middle[0]!].some((v) => Math.abs(v - 3.5) < 0.002) || [placed.near, placed.middle[1]!].some((v) => Math.abs(v - 2.1) < 0.002), `placed on a guide: ${JSON.stringify(placed)}`);

    // the door: its side on the level guide (y = 2.1), and a new one placed the same way
    await e.tap(await e.at([5, 4.45]));
    await e.drag(await e.at([5, 4.45]), await e.at([5, 2.55], 0, 5), true);
    assert.equal((await e.guides()).hot.length, 1);
    assert.match((await tagOf('op-at'))!, / · on a guide$/);
    await e.shot('door');
    await e.lift();
    near((await e.floor()).walls[4].openings[0].offset, 2.1, 'the door\'s side on the guide');
    await e.undo();
    await e.tool('openings');
    const spot = await e.at([5, 1.65], 0, 5);
    await page.mouse.move(spot.x, spot.y); await e.settle();
    assert.equal((await e.guides()).hot.length, 1, 'a new door shows its guide');
    await e.tap(spot);
    await e.ready();
    near((await e.floor()).walls[4].openings.find((o: any) => o.offset < 3).offset, 1.2, 'its other side');
    await e.undo();

    // the wall across: its face on x = 3.5
    await e.tool('select');
    await e.tap(await e.at([5, 1]));
    await e.drag(await e.at([5, 1]), await e.at([3.6, 1], 5, 0), true);
    assert.equal((await e.guides()).hot.length, 1);
    assert.match((await tagOf('move-len'))!, / · on a guide/);
    await e.shot('wall');
    await e.lift();
    near((await e.floor()).walls[4].from[0], 3.6, 'the wall\'s face on the guide');
    await e.undo();

    // hidden: kept, out of sight, and nothing snaps to them; the Layers menu does it with any tool
    await toggleLayers(page);
    await page.uncheck('#guides-shown');
    await toggleLayers(page);
    assert.deepEqual([(await e.guides()).shown, (await e.guides()).list.length], [0, 4]);
    await e.tap(await e.at([5, 1]));
    await e.drag(await e.at([5, 1]), await e.at([3.6, 1], 5, 0), true);
    assert.deepEqual((await e.guides()).hot, []);
    assert.doesNotMatch((await tagOf('move-len'))!, /guide/);
    await e.lift();
    await e.undo();
    await e.tool('guides');
    assert.equal(await page.locator('#guide-hide').innerText(), 'Show');
    await e.shot('hidden');
    await page.click('#guide-hide');
    assert.equal((await e.guides()).shown, 4);
    assert.equal(await page.isChecked('#guides-shown'), true);
    await page.click('#guide-hide');
    await e.drag(await e.at([6.5, 0.1]), await e.at([6.5, 1.1]));
    assert.equal((await e.guides()).shown, 5, 'a new guide shows them all again');
    assert.equal(await e.text(), was, 'the house text is byte-identical');
    await e.context.close();
  }

  // ---- by finger (emulated), on a phone and a tablet -----------------------------------------------------
  for (const [name, size, local] of [
    ['phone', { width: 390, height: 844 }, {}],
    ['tablet', { width: 820, height: 1180 }, { 'home-studio:language': 'sv', 'home-studio:units': 'ft', 'home-studio:theme': 'dark', 'home-studio:dark-canvas': '1' }],
  ] as const) {
    const e = await open({ ...size, touch: true, local }), { page } = e, was = await e.text();
    await e.tool('guides');
    await page.evaluate(() => { (window as any).studio.ed.gridStep = 0.05; });      // feet and inches have a step of their own
    // pulled from 18 px beside the wall's face: it starts at the face, not at the finger
    const a = await e.at([6.5, 0.1], 0, -18), b = await e.at([6.5, 1.6], 0, -18);
    await e.drag(a, b, true);
    assert.match((await e.guides()).tag!, name === 'phone' ? /^1\.500 m from the wall face$/ : /från väggsidan$/);
    const label = await page.locator('.tool-tag.dim').first().boundingBox();
    assert(label && label.y + label.height < b.y - 20, 'its measure clear of the finger');
    await e.shot(name + '-pull');
    await e.lift();
    assert.deepEqual((await e.guides()).list, [['face', 1.5]]);
    // held 18 px off it, it moves by as much as the finger
    await e.drag(await e.at([6, 1.6], 0, 18), await e.at([6, 2.1], 0, 18));
    assert.deepEqual((await e.guides()).list, [['face', 2]]);
    // another from it, and one square to the wall
    await page.locator('#guide-pull').tap();
    await e.drag(await e.at([6, 2.1], 0, 10), await e.at([6, 3.1], 0, 10));
    assert.deepEqual((await e.guides()).list, [['face', 2], ['guide', 1]]);
    await page.locator('#guide-direction button[data-value=square]').tap();
    await e.tap(await e.at([3.5, 0]));
    assert.deepEqual((await e.guides()).list[2], ['end', 3.5]);
    const bar = await page.locator('#context-bar').boundingBox();
    assert(bar && bar.x >= 0 && bar.x + bar.width <= size.width, 'the bar stays on the screen');
    await e.shot(name + '-bar');
    // a finger beside every line moves the view
    const before = await page.evaluate(() => (window as any).studio.vp.controls.target.x as number);
    await e.drag(await e.at([1.6, 4.6]), await e.at([2.2, 4.6]));
    assert.notEqual(await page.evaluate(() => (window as any).studio.vp.controls.target.x), before, 'elsewhere the view pans');
    assert.equal((await e.guides()).list.length, 3);
    // the table dragged onto the crossing of x = 3.5 and y = 2.1
    await e.tool('select');
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'board' })); });
    await e.settle();
    const from = await e.at([2, 3]), to = await e.at([2.7, 2.5], 3, 3);
    await e.drag(from, to, true);
    assert.equal((await e.guides()).hot.length, 2);
    await e.shot(name + '-snap');
    await e.lift();
    assert.deepEqual((await e.floor()).furniture[0].at, [2.7, 2.5]);
    await e.undo();
    // a wall tapped from guide to guide
    await e.tool('walls');
    await e.tap(await e.at([3.5, 2.1], 5, 5));
    await e.tap(await e.at([3.5, 3.1], 5, -5));
    await e.ready();
    const wall = (await e.floor()).walls.at(-1);
    assert.deepEqual([wall.from, wall.to], [[3.5, 2.1], [3.5, 3.1]], 'tapped onto two crossings');
    await e.undo();
    // taken away: tapped, then Remove
    await e.tool('guides');
    await e.tap(await e.at([6.5, 3.1], 0, 14));
    const bin = (await page.locator('#guide-remove').boundingBox())!, box = (await page.locator('#context-bar').boundingBox())!;
    assert(bin.y + bin.height <= box.y + box.height + 1 && bin.x + bin.width <= box.x + box.width, 'Remove is in sight without opening the bar');
    await e.shot(name + '-selected');
    await page.locator('#guide-remove').tap();
    assert.deepEqual((await e.guides()).list, [['face', 2], ['end', 3.5]]);
    assert.equal(await e.text(), was);
    await e.context.close();
  }
  assert.deepEqual(errors, []);
  console.log('guides: ok');
} finally {
  await browser.close();
  server.stop(true);
}
