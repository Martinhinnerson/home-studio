// The wall, opening and room tools in the browser (W02, W04, W05, R04, R05, G07, task #8). Run with
// `bun test/browser/tools.ts` (installed Chrome or CHROME_PATH). Screenshots go to the temp folder.
import { stripIds } from '../stable-id-strip.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Page } from './guard.ts';
import { houseFolders } from '../../src/app/server.ts';
import { serveEditor } from './guard.ts';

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
  // generated durable ids (D5) are left out: test/stable-ids.test.ts covers them
  const raw = async (path: string) => stripIds(await page.evaluate((p) => p.split('.').reduce((o: any, k) => o?.[k], (window as any).studio.ed.raw), path));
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

async function paintOpenings(browser: import('playwright-core').Browser): Promise<void> {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    try {
      await page.goto(server.url + '?example=workshop&view=plan');
      const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
      await ready();
      await page.evaluate(() => (window as any).studio.ed.edit((d: any) => {
        d.set(['floors', 0, 'walls', 0, 'openings'], [
          { type: 'door', offset: 1, width: 0.9 },
          { type: 'window', offset: 2.2, width: 0.8 },
          { type: 'open', offset: 3.8, width: 0.8 },
        ]);
        d.set(['floors', 0, 'walls', 0, 'finish'], { n: ['wall', { material: 'wall_tiles', z: [0, 0.6] }] });
      }));
      await ready();
      await page.keyboard.press('p');
      const point = (x: number) => page.evaluate((x) => {
        const { vp } = (window as any).studio;
        const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, 0, 0]);
        return { x: u + r.left, y: v + r.top - 2 };
      }, x);
      const click = async (x: number) => {
        const p = await point(x);
        await page.mouse.click(p.x, p.y);
        await ready();
      };
      const last = () => page.evaluate(() => (window as any).studio.tools.paint.lastPainted);
      const history = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
      const undo = await history();
      await click(4.2);
      assert.equal(await history(), undo, 'the passage contains no paintable wall face');
      // a door is itself, not the wall it is in (#997): the click colours its leaf
      await click(1.45);
      await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].door?.material === '#c8d6e5');
      assert.equal(await last(), null, 'the wall round the door is not painted');
      // between the window and the passage: the part goes past the door and the window
      const hover = await point(3.4);
      await page.mouse.move(hover.x, hover.y);
      await page.waitForFunction(() => /this part · /.test(document.querySelector('.paint-tag:not([hidden])')?.textContent ?? ''));
      await click(3.4);
      assert.deepEqual(await last(), { src: 'main.walls[0]', side: 'n', a: 0, b: 3.8, whole: false });
      await page.evaluate(() => { (window as any).studio.tools.paint.material = '#d7bfa1'; });
      await click(5.2);
      assert.deepEqual(await last(), { src: 'main.walls[0]', side: 'n', a: 4.6, b: 6, whole: false });
      assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].finish), {
        n: ['wall', { material: '#c8d6e5', width: 3.8 }, { material: '#d7bfa1', offset: 4.6 }, { material: 'wall_tiles', z: [0, 0.6] }],
      });
    } finally { await page.close(); }
  }
  console.log('Paint across doors and windows and beside a passage passed at 1280px and 375px');
}

/** #47: painting the hall's side of the bungalow's north wall (next to the front door) paints only the
 *  part between the kitchen and bedroom junctions, including both jambs. One undo step; the whole wall
 *  line is a choice. Before and after screenshots from the owner's camera. */
async function paintSegments(browser: import('playwright-core').Browser): Promise<void> {
  const homes = serveEditor(() => houseFolders());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  try {
    await page.goto(homes.url + '?example=bungalow&view=floor&floor=ground&tool=paint');
    await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.vp.floors.length > 0, null, { timeout: 60000 });
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.building);
    const frame = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    // the owner's camera (task #47)
    await page.evaluate(() => {
      const { vp } = (window as any).studio;
      vp.persp.position.set(4.137, 5.96, -3.269); vp.controls.target.set(6.35, 0.905, -8.2); vp.controls.update(); vp.requestRender();
    });
    await frame();
    /** The colour of the north wall's inside face at x (a ray from the room towards the wall, walls only). */
    const colourAt = (x: number) => page.evaluate((x) => {
      const { vp } = (window as any).studio;
      const rc = new vp.raycaster.constructor(), T = rc.ray.origin.constructor;   // its own: the viewport's picks stay as they are
      rc.ray.origin.copy(new T(x, 1.0, -7.5)); rc.ray.direction.copy(new T(0, 0, -1));
      for (const h of rc.intersectObjects(vp.model.children, true)) {
        let o = h.object, wall = false;
        while (o) { if (o.userData?.wallPart || o.userData?.role === 'walls') { wall = true; break; } o = o.parent; }
        if (!wall) continue;
        const m = Array.isArray(h.object.material) ? h.object.material[h.face.materialIndex] : h.object.material;
        return '#' + m.color.getHexString();
      }
      return null;
    }, x);
    const finish = () => page.evaluate(() => (window as any).studio.ed.raw.floors[1].walls[3].finish ?? null);
    const before = { hall: await colourAt(6.6), acrossDoor: await colourAt(4.8), kitchen: await colourAt(9.5), bedroom: await colourAt(1.2) };
    assert.ok(before.hall && before.acrossDoor && before.kitchen && before.bedroom, 'the wall faces are hit: ' + JSON.stringify(before));
    const shotB = join(tmpdir(), 'tools-paint-before.png');
    await page.screenshot({ path: shotB }); shots.push(shotB);
    const undo0 = await page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
    // pick the colour, hover the hall's side of the wall beside the front door, click
    await page.evaluate(() => { (window as any).studio.tools.paint.material = '#3366cc'; });
    const p = await page.evaluate(() => {
      const { vp } = (window as any).studio;
      const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([6.6, 8.85, 0.8]);
      return { x: u + r.left, y: v + r.top };
    });
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await page.waitForFunction(() => !!document.querySelector('.paint-tag:not([hidden])')?.textContent);
    assert.match(await page.locator('.paint-tag').innerText(), / · this part · 2\.50 m$/, 'the hover shows only the hall part');
    await page.mouse.click(p.x, p.y);
    await ready();
    await page.waitForTimeout(300);
    assert.deepEqual(await finish(), { s: [{ material: '#3366cc', offset: 5, width: 2.5 }] }, 'a band between the kitchen and bedroom junctions');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.history.undoStack.length), undo0 + 1, 'one undo step');
    const after = { hall: await colourAt(6.6), acrossDoor: await colourAt(4.8), kitchen: await colourAt(9.5), bedroom: await colourAt(1.2) };
    assert.equal(after.hall, '#3366cc', 'the hall part is painted');
    assert.equal(after.acrossDoor, '#3366cc', 'the wall across the opening shares the paint');
    assert.equal(after.kitchen, before.kitchen, 'the kitchen part keeps its colour');
    assert.equal(after.bedroom, before.bedroom, 'the bedroom part keeps its colour');
    await frame();
    const shotA = join(tmpdir(), 'tools-paint-after.png');
    await page.screenshot({ path: shotA }); shots.push(shotA);
    // repainting the same part replaces its band
    await page.evaluate(() => { (window as any).studio.tools.paint.material = '#aa3344'; });
    await page.mouse.click(p.x, p.y);
    await ready();
    assert.deepEqual(await finish(), { s: [{ material: '#aa3344', offset: 5, width: 2.5 }] }, 'repainting replaces');
    // the whole wall line, as chosen in the panel (#1006)
    await page.evaluate(() => { (window as any).studio.tools.paint.reach = 'line'; });
    await page.mouse.click(p.x, p.y);
    await ready();
    assert.deepEqual(await finish(), { s: '#aa3344' }, 'the whole face is painted');
    await page.waitForTimeout(300);
    assert.equal(await colourAt(9.5), '#aa3344');
    for (let i = 0; i < 3; i++) await page.click('#undo');
    await ready();
    assert.equal(await finish(), null, 'undone');
    assert.equal(await colourAt(6.6), before.hall, 'undo restores the rendered paint');
    assert.deepEqual(errs, []);
  } finally { await context.close(); homes.stop(true); }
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
    await h.hover(7.5, 4);
    const joins = await h.ov('walls');
    assert.match(joins.tags['wall-join-tag'] ?? '', /joins walls\[1\], walls\[2\]/, JSON.stringify(joins));
    assert.match(joins.tags['wall-len'] ?? '', /1\.50 m/);
    await h.shot('wall-joins');
    await page.keyboard.press('Escape');
    assert.equal(await h.undo(), u0 + 4);

    // ---- R04: a room from the enclosure, and a leak ---------------------------------------------
    await h.tool('rooms');
    await h.hover(3, 2);
    const found = await h.ov('rooms');
    // inside the 0.12 m walls (#712): 5.88 x 3.88 = 22.81 m² of the 6 x 4 outline
    assert.match(found.tags['room-find-tag'] ?? '', /22\.81 m² .*click to add/, JSON.stringify(found));
    await h.click(3, 2);
    await h.ready();
    assert.deepEqual(await h.raw('floors.1.rooms.0.rects'), [[0, 0, 6, 4]]);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'room');
    // R05: drag the east edge 1 m out (a rect stays a rect), with the area change previewed
    await h.drag([6, 2], [7, 2], { check: async () => {
      const o = await h.ov('rooms');
      // 6.88 x 3.88 inside with the wall 1 m further out
      assert.match(o.tags['room-drag-area'] ?? '', /22\.81 m² → 26\.69 m² \(\+3\.88\)/, JSON.stringify(o));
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
    assert.match((await h.ov('rooms')).note ?? '', /not closed/);
    // a dragged rectangle, without walls
    await page.uncheck('#room-walls');
    await h.drag([8, 1], [9, 2]);
    await h.ready();
    assert.deepEqual((await h.raw('floors.1.rooms')).at(-1).rects, [[8, 1, 9, 2]]);
    await page.check('#room-walls');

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
    // a window that would hit the door is placed all the same, and told of (#914)
    await page.selectOption('#op-kind', 'window');
    const refuse = (on: boolean) => page.evaluate((on) => { const box = document.querySelector<HTMLInputElement>('#refuse-breaks')!; if (box.checked !== on) box.click(); }, on);
    const u2 = await h.undo();
    await h.hover(0.3, 4);
    await h.click(0.3, 4);
    await h.ready();
    assert.equal(await h.undo(), u2 + 1);
    await page.waitForFunction(() => /breaks a design rule/.test(document.querySelector('#toast')?.textContent ?? ''));
    await page.click('#undo');
    await h.ready();
    assert.equal(await h.undo(), u2);
    // with the setting on it is shown red and refused
    await refuse(true);
    await h.hover(0.35, 4);
    await h.hover(0.3, 4);
    await h.click(0.3, 4);
    assert.equal(await h.undo(), u2);
    assert.match((await h.ov('openings')).note ?? '', /./);

    // ---- W05: move a wall; one that strands an opening is refused (the setting is still on) ------
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 0, 'openings'], [{ type: 'window', offset: 4.5, width: 1.2 }])));
    await h.ready();
    await h.tool('walls');
    // the refused window's toast (#464) may still be up: below, only a toast from the moves counts
    await page.evaluate(() => document.getElementById('toast')!.classList.add('hidden'));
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
    await refuse(false);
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
    await h.tool('select');
    await h.click(3, 2);   // a drag moves what is selected (#483)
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
    assert.equal(await page.evaluate(() => (window as any).studio.tools.select.selected.length), 2);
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
      const [x,y] = vp.toScreen(tools.select.lift.at);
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
  await paintSegments(browser);
  await paintOpenings(browser);
  console.log('Paint segments passed. Screenshots:\n  ' + shots.filter((s) => s.includes('paint')).join('\n  '));
} finally {
  await browser.close();
  server.stop(true);
}

// tasks #46 and #49 (wall snapping onto walls, sliding doors and windows): their own page
await import('./tools-open.ts');
