// The wall, opening and room tools in the browser (W02, W04, W05, R04, R05, G07, task #8). Run with
// `bun test/browser/tools.ts` (installed Chrome or CHROME_PATH). Screenshots go to the temp folder.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Page } from 'playwright-core';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const shots: string[] = [];

function helpers(page: Page) {
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  const frame = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const point = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio;
    const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const raw = (path: string) => page.evaluate((p) => p.split('.').reduce((o: any, k) => o?.[k], (window as any).studio.ed.raw), path);
  const undo = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
  const ov = (tool: string) => page.evaluate((t) => {
    const o = (window as any).studio.tools[t].ov;
    return { names: o.names() as string[], note: o.noteText as string | null, tags: Object.fromEntries(o.names().map((n: string) => [n, o.tagText(n)])) };
  }, tool);
  const hover = async (x: number, y: number) => { const p = await point(x, y); await page.mouse.move(p.x, p.y, { steps: 2 }); await page.waitForTimeout(120); };
  const click = async (x: number, y: number) => { const p = await point(x, y); await page.mouse.click(p.x, p.y); };
  const drag = async (from: [number, number], to: [number, number], opts: { alt?: boolean; check?: () => Promise<void> } = {}) => {
    const a = await point(...from), b = await point(...to);
    await page.mouse.move(a.x, a.y);
    if (opts.alt) await page.keyboard.down('Alt');
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await page.waitForTimeout(150);
    if (opts.check) await opts.check();
    await page.mouse.up();
    if (opts.alt) await page.keyboard.up('Alt');
  };
  const shot = async (name: string) => { const path = join(tmpdir(), `tools-${name}.png`); await page.screenshot({ path }); shots.push(path); };
  const tool = async (name: string) => { await page.click(`[data-tool=${name}]`); await frame(); };
  return { ready, frame, point, raw, undo, ov, hover, click, drag, shot, tool };
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
  const h = helpers(page);
  try {
    await page.goto(server.url + '?example=workshop&view=plan&tool=select');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.evaluate(() => { (window as any).studio.ed.gridStep = 0.05; });
    await h.frame();
    const u0 = await h.undo();

    // ---- W02 / G07: a measured loop typed on the empty upper floor -------------------------------
    await page.keyboard.press('PageUp');
    await h.frame();
    await h.tool('walls');
    await h.click(0, 0);
    assert.equal(await page.evaluate(() => (window as any).studio.tools.walls.chain.length), 1);
    await h.hover(2, 0.3);
    for (const text of ['6 0', '4<90', '6 @ 180']) {
      if (!(await page.locator('#wall-input').isVisible())) await page.keyboard.press(text[0]);
      else await page.keyboard.type(text[0]);
      await page.keyboard.type(text.slice(1));
      if (text === '4<90') await h.shot('wall-typed');
      await page.keyboard.press('Enter');
    }
    // typed input beats snapping: a bare length runs toward the pointer
    await page.keyboard.type('4 270');
    await page.keyboard.press('Enter');
    assert.deepEqual(await h.raw('floors.1.walls'), [
      { from: [0, 0], to: [6, 0] }, { from: [6, 0], to: [6, 4] }, { from: [6, 4], to: [0, 4] }, { from: [0, 4], to: [0, 0] },
    ]);
    assert.equal(await page.evaluate(() => (window as any).studio.tools.walls.chain.length), 0, 'closing the loop ends the chain');
    assert.equal(await h.undo(), u0 + 4, 'one undo step per segment');
    // zero length and duplicates are refused before the commit; Escape drops only the pending segment
    await h.click(0, 0);
    await page.keyboard.press('0');
    await page.keyboard.press('Enter');
    assert.match(await page.locator('#wall-input + div').innerText(), /zero length/);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('6 0');
    await page.keyboard.press('Enter');
    assert.match(await page.locator('#wall-input + div').innerText(), /already a wall/);
    assert.equal(await h.undo(), u0 + 4);
    await page.keyboard.press('Escape');      // closes the input
    await page.keyboard.press('Escape');      // drops the pending segment
    assert.equal(await page.evaluate(() => (window as any).studio.tools.walls.chain.length), 0);
    assert.equal((await h.raw('floors.1.walls')).length, 4);
    // the joins preview: from the corner (6, 4) on to the east
    await h.click(6, 4);
    await h.hover(8, 4);
    const joins = await h.ov('walls');
    assert.match(joins.tags['wall-join-tag'] ?? '', /joins walls\[1\], walls\[2\]/, JSON.stringify(joins));
    assert.match(joins.tags['wall-len'] ?? '', /2\.00 m/);
    await h.shot('wall-joins');
    await page.keyboard.press('Escape');
    assert.equal(await h.undo(), u0 + 4);

    // ---- R04: a room from the enclosure, and a leak ---------------------------------------------
    await h.tool('rooms');
    await h.hover(3, 2);
    const found = await h.ov('rooms');
    assert.match(found.tags['room-find-tag'] ?? '', /24\.00 m² .*click to add/, JSON.stringify(found));
    await h.click(3, 2);
    await h.ready();
    assert.deepEqual(await h.raw('floors.1.rooms.0.rects'), [[0, 0, 6, 4]]);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'room');
    // R05: drag the east edge 1 m out (a rect stays a rect), with the area change previewed
    await h.drag([6, 2], [7, 2], { check: async () => {
      const o = await h.ov('rooms');
      assert.match(o.tags['room-drag-area'] ?? '', /24\.00 m² → 28\.00 m² \(\+4\.00\)/, JSON.stringify(o));
      await h.shot('room-handle');
    } });
    await h.ready();
    assert.deepEqual(await h.raw('floors.1.rooms.0.rects'), [[0, 0, 7, 4]]);
    // Alt-dragging an edge inserts a corner (the room becomes points); Delete over a corner removes it
    await h.drag([3.5, 0], [3.5, -1], { alt: true });
    await h.ready();
    assert.deepEqual(await h.raw('floors.1.rooms.0.points'), [[0, 0], [3.5, -1], [7, 0], [7, 4], [0, 4]]);
    await h.hover(3.5, -1);
    await page.keyboard.press('Delete');
    await h.ready();
    assert.deepEqual(await h.raw('floors.1.rooms.0.points'), [[0, 0], [7, 0], [7, 4], [0, 4]], 'a room of points keeps points');
    assert.equal((await h.raw('floors.1.rooms')).length, 1);
    // a leak: a box with a 1 m gap; the gap shows, the click is refused with the command's message
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => {
      const walls = d.raw().floors[1].walls.length;
      const box = [{ from: [10, 0], to: [13, 0] }, { from: [13, 0], to: [13, 3] }, { from: [13, 3], to: [10, 3] }, { from: [10, 3], to: [10, 1] }];
      box.forEach((w, k) => d.insert(['floors', 1, 'walls'], walls + k, w));
    }));
    await h.ready();
    await page.keyboard.press('Escape');
    await page.evaluate(() => (window as any).studio.vp.frame());
    await h.frame();
    await h.hover(11.5, 1.5);
    const leak = await h.ov('rooms');
    assert.match(leak.tags['room-find-tag'] ?? '', /leak/);
    assert.match(leak.tags['room-find-gap-0'] ?? '', /gap 1\.00 m/, JSON.stringify(leak));
    await h.shot('room-leak');
    const before = await page.evaluate(() => (window as any).studio.ed.doc.toString());
    await h.click(11.5, 1.5);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), before);
    assert.match((await h.ov('rooms')).note ?? '', /leak/);
    // a dragged rectangle
    await h.drag([8, 1], [9, 2]);
    await h.ready();
    assert.deepEqual((await h.raw('floors.1.rooms')).at(-1).rects, [[8, 1, 9, 2]]);

    // ---- W04: openings on the main floor --------------------------------------------------------
    await page.keyboard.press('PageDown');
    await h.frame();
    await h.tool('openings');
    await page.selectOption('#op-kind', 'door');
    await h.hover(2, 4);
    const ghost = await h.ov('openings');
    assert(ghost.names.includes('op-ghost'), JSON.stringify(ghost));
    assert.match(ghost.tags['op-before'] ?? '', /m$/);
    assert.match(ghost.tags['op-after'] ?? '', /m$/);
    await h.shot('opening-ghost');
    const u1 = await h.undo();
    await h.click(2, 4);
    await h.ready();
    // task #8: the hover tags went with the click
    assert.deepEqual((await h.ov('openings')).names.filter((n: string) => n.startsWith('op')), []);
    const door = await h.raw('floors.0.walls.2.openings.0');
    assert.equal(door.type, 'door');
    assert.equal(door.offset, 3.55);      // wall from x 6 to 0: 2 m from the west end, centre at 4 m from its start
    assert.equal(await h.undo(), u1 + 1);
    // flip hinge and swing; slide it by typing an offset from the end
    await page.keyboard.press('x');
    await page.keyboard.press('Shift+X');
    const flipped = await h.raw('floors.0.walls.2.openings.0.door');
    assert.equal(flipped.hinge, 'end');
    assert.ok(flipped.opens);
    await h.hover(3, 2);
    await page.keyboard.press('1');
    await page.keyboard.type(' e');
    await page.keyboard.press('Enter');
    await h.ready();
    assert.equal(await h.raw('floors.0.walls.2.openings.0.offset'), 4.1, '1 m from the end: 6 - 1 - 0.9');
    // drag it 0.5 m along (to the west end: offsets grow), then reload: its door data is kept
    await h.drag([1.45, 4], [0.95, 4]);
    await h.ready();
    assert.equal(await h.raw('floors.0.walls.2.openings.0.offset'), 4.6);
    const kept = await page.evaluate(async () => {
      const { ed } = (window as any).studio;
      ed.load(ed.doc.toString(), ed.source, { keepHistory: true });
      return ed.raw.floors[0].walls[2].openings[0];
    });
    assert.deepEqual({ ...kept.door }, { ...flipped }, 'door metadata after reload');
    assert.equal(kept.offset, 4.6);
    // a window that would hit the door is shown red and refused
    await page.selectOption('#op-kind', 'window');
    const u2 = await h.undo();
    await h.hover(0.3, 4);
    await h.click(0.3, 4);
    assert.equal(await h.undo(), u2);
    assert.match((await h.ov('openings')).note ?? '', /./);

    // ---- W05: move a wall; one that strands an opening is refused --------------------------------
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 0, 'openings'], [{ type: 'window', offset: 4.5, width: 1.2 }])));
    await h.ready();
    await h.tool('walls');
    const file = await page.evaluate(() => (window as any).studio.ed.doc.toString());
    const u3 = await h.undo();
    await h.drag([6, 2], [5, 2], { check: async () => {
      const o = await h.ov('walls');
      assert.match(o.note ?? '', /window|opening|outside|host/i, JSON.stringify(o));
      await h.shot('wall-strand');
    } });
    await h.ready();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), file, 'a stranding move changes nothing');
    assert.match((await h.ov('walls')).note ?? '', /./, 'the error stays beside the pointer');
    await h.drag([6, 2], [7, 2], { check: async () => {
      const o = await h.ov('walls');
      assert(o.names.includes('move-follow'), JSON.stringify(o));
      assert.match(o.tags['move-state'] ?? '', /2 joined walls follow · 2 openings go along/);
      assert(!o.note?.includes('strand'), 'refusal cleared on next gesture');
      assert(!await page.locator('#toast').isVisible(), 'no second refusal toast');
      await h.frame();
      const boxes = await page.evaluate(() => (window as any).studio.tools.walls.ov.tagBoxes());
      for (const [i,a] of boxes.entries()) for (const b of boxes.slice(i+1)) {
        assert(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, JSON.stringify([a,b]));
      }
      await h.shot('wall-move');
    } });
    await h.ready();
    assert.deepEqual(await h.raw('floors.0.walls.0'), { from: [0, 0], to: [7, 0], openings: [{ type: 'window', offset: 4.5, width: 1.2 }] });
    assert.deepEqual(await h.raw('floors.0.walls.2.from'), [7, 4]);
    assert.equal(await h.undo(), u3 + 1);
    // Alt: the end moves on its own
    await h.drag([7, 4], [7, 5], { alt: true });
    await h.ready();
    assert.deepEqual(await h.raw('floors.0.walls.1'), { from: [7, 0], to: [7, 5] });
    assert.deepEqual(await h.raw('floors.0.walls.2.from'), [7, 4]);
    // the end follows its neighbours without Alt
    await page.click('#undo');
    await h.ready();
    await h.drag([7, 4], [7, 5]);
    await h.ready();
    assert.deepEqual(await h.raw('floors.0.walls.2.from'), [7, 5]);
    // F07: duplicate, add the source to the selection, nudge together and undo once.
    await h.tool('move');
    await page.keyboard.down('Control');
    await h.drag([3,2], [4.5,2]);
    await page.keyboard.up('Control');
    await h.ready();
    const pair = await h.raw('floors.0.furniture');
    assert.equal(pair.length, 2);
    assert.deepEqual(pair[0].at, [3,2]);
    await page.keyboard.down('Shift');
    await h.click(3,2);
    await page.keyboard.up('Shift');
    assert.equal(await page.evaluate(() => (window as any).studio.tools.move.selected.length), 2);
    await page.keyboard.press('ArrowRight');
    await h.ready();
    const moved = await h.raw('floors.0.furniture');
    assert.equal(moved[0].at[0], 3.05);
    assert.equal(moved[1].at[0], pair[1].at[0] + 0.05);
    await page.keyboard.press('Control+z');
    await h.ready();
    assert.deepEqual(await h.raw('floors.0.furniture'), pair);
    await page.keyboard.press('Escape');
    await h.click(3,2);
    await h.frame();
    await h.drag([3.83,2], [3,2.83]);
    await h.ready();
    assert.equal(await h.raw('floors.0.furniture.0.rot'), 90);
    await page.click('[data-view=floor]');
    await h.frame();
    const knob = await page.evaluate(() => {
      const {vp,tools} = (window as any).studio;
      const [x,y] = vp.toScreen(tools.move.lift.at);
      const rect = vp.el.getBoundingClientRect();
      return { x: x + rect.left, y: y + rect.top };
    });
    await page.mouse.move(knob.x, knob.y);
    await page.mouse.down();
    await page.mouse.move(knob.x, knob.y-20, {steps: 3});
    await page.mouse.up();
    await h.ready();
    assert((await h.raw('floors.0.furniture.0.z')) > 0.12);
    assert.deepEqual(await h.raw('floors.0.furniture.0.at'), [3,2]);
    assert.deepEqual(errors, []);
    console.log('Tools passed. Screenshots:\n  ' + shots.join('\n  '));
  } catch (e) {
    const path = join(tmpdir(), 'tools-failure-' + process.pid + '.png');
    await page.screenshot({ path });
    console.error(path, errors);
    throw e;
  } finally { await context.close(); }
} finally {
  await browser.close();
  server.stop(true);
}
