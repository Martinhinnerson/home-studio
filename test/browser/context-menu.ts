// #332 and #345: the canvas context menu (right click without movement, Menu key, Shift+F10, the tool bar's "more"
// button for touch; a right drag still moves the view) and room isolation with its way back. At 1280 px in English
// and 390 px by touch in Swedish. bun test/browser/context-menu.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import type { Page } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'context-menu-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Menus
site:
  ground: false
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
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
      - {id: table, type: table, name: Table, at: [2, 4.5], rot: 0}
      - {id: vase, type: cylinder, name: Vase, at: [7.2, 4.6], size: [0.5, 0.5], h: 0.4, z: 0.7}
      - {id: coats, type: box, name: Coats, at: [6.8, 1], rot: 0, size: [0.6, 0.6, 1]}
    lamps:
      - {id: hall_lamp, kind: ceiling, at: [6.5, 3]}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
`);
const server = serveEditor(() => new Map([['menus', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(width: number, height: number, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + '?example=menus&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
const settle = async (page: Page) => { await page.waitForFunction(() => (window as any).studio.ed.ready); await page.waitForTimeout(150); };
/** Where a house point is in the window. */
const at = (page: Page, x: number, y: number) => page.evaluate(([px, py]) => {
  const vp = (window as any).studio.vp, [sx, sy] = vp.toScreen([px, py, vp.floorZ()]), r = vp.el.getBoundingClientRect();
  return [r.left + sx, r.top + sy] as [number, number];
}, [x, y]);
const rightClick = async (page: Page, x: number, y: number) => { const p = await at(page, x, y); await page.mouse.click(p[0], p[1], { button: 'right' }); await page.waitForTimeout(60); };
const selected = (page: Page) => page.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src)) as string[]);
const entries = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#context-menu:not([hidden]) [role=menuitem]')].map((b) => b.dataset.action!));
const focused = (page: Page) => page.evaluate(() => document.activeElement === (window as any).studio.vp.renderer.domElement ? 'canvas' : (document.activeElement as HTMLElement)?.dataset.action ?? document.activeElement?.tagName ?? '');
const isOpen = (page: Page) => page.evaluate(() => !document.getElementById('context-menu')!.hidden);
const inside = async (page: Page) => {
  const r = await page.evaluate(() => { const b = document.getElementById('context-menu')!.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: innerWidth, h: innerHeight }; });
  assert.ok(r.l >= 0 && r.t >= 0 && r.r <= r.w && r.b <= r.h, `menu inside the window: ${JSON.stringify(r)}`);
};
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const camera = (page: Page) => page.evaluate(() => {
  const vp = (window as any).studio.vp, v = (p: any) => p.toArray().map((n: number) => +n.toFixed(3));
  return JSON.stringify([v(vp.controls.target), v(vp.camera.position), +(vp.ortho.top).toFixed(3), +vp.ortho.zoom.toFixed(3)]);
});
const shown = (page: Page) => page.evaluate(() => {
  const h = (window as any).studio.ed.shownHouse.floors[0];
  return { walls: h.walls.length, rooms: h.rooms.map((r: any) => r.key), furniture: h.furniture.map((f: any) => f.uid), lamps: h.lamps.map((l: any) => l.uid) };
});
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

try {
  const page = await open(1280, 860);

  // --- right click selects and opens; Escape closes and gives the focus back --------------------------------
  await rightClick(page, 2, 2);
  assert.deepEqual(await selected(page), ['sofa']);
  assert.deepEqual(await entries(page), ['turn', 'turn-back', 'edit-piece', 'replace', 'duplicate', 'make-component', 'delete', 'hide', 'isolate', 'lock', 'frame', 'properties']);
  assert.equal(await page.getAttribute('#context-menu', 'role'), 'menu');
  assert.equal(await focused(page), 'turn');
  await inside(page);
  await shot(page, '1280-furniture');
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(page), false);
  assert.equal(await focused(page), 'canvas');
  assert.deepEqual(await selected(page), ['sofa'], 'Escape closes the menu only');

  // --- a right drag moves the view and opens nothing --------------------------------------------------------
  const before = await camera(page), from = await at(page, 2, 2);
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(from[0] + 80, from[1] + 40, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(80);
  assert.equal(await isOpen(page), false, 'no menu after a right drag');
  assert.notEqual(await camera(page), before, 'the right drag still pans');
  await page.keyboard.press('f');
  await settle(page);

  // --- a part of a selection keeps the selection; several things ---------------------------------------------
  const table = await at(page, 2, 4.5);
  await page.keyboard.down('Shift');
  await page.mouse.click(table[0], table[1]);
  await page.keyboard.up('Shift');
  await rightClick(page, 2, 2);
  assert.deepEqual((await selected(page)).sort(), ['sofa', 'table']);
  assert.deepEqual(await entries(page), ['duplicate', 'make-component', 'delete', 'hide', 'isolate', 'lock', 'frame', 'properties']);

  // --- dismissal: outside click, wheel, undo, another tool --------------------------------------------------
  await page.mouse.click(5, 780);                      // the tool rail's empty foot
  assert.equal(await isOpen(page), false, 'a click outside');
  await rightClick(page, 2, 2);
  const corner = await at(page, 7.5, 5.5);
  await page.mouse.move(corner[0] + 60, corner[1]);
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(80);
  assert.equal(await isOpen(page), false, 'scrolling');
  await page.keyboard.press('f');
  await settle(page);
  await rightClick(page, 2, 2);
  await page.evaluate(() => (window as any).studio.vp.renderer.domElement.dispatchEvent(new Event('scroll')));
  assert.equal(await isOpen(page), false, 'scroll');
  await rightClick(page, 2, 2);
  await page.locator('#views [data-view=floor]').click();
  assert.equal(await isOpen(page), false, 'view change');
  await page.locator('#views [data-view=plan]').click();
  await page.waitForTimeout(500);

  // --- empty canvas ------------------------------------------------------------------------------------------
  const outside = await at(page, 9.2, 3);
  await page.mouse.click(outside[0], outside[1], { button: 'right' });
  assert.deepEqual(await entries(page), ['fit', 'measure']);
  await page.keyboard.press('Escape');

  // --- rename goes to the name field; copy, then paste from the empty canvas's menu ----------------------------
  await rightClick(page, 4, 1);
  await page.click('#context-menu [data-action=rename]');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement).value), 'Kitchen', 'the name field');
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const unpasted = await yaml(page);
  await page.mouse.click(outside[0], outside[1]);
  const chair = await at(page, 2, 2);
  await page.mouse.click(chair[0], chair[1]);
  await page.keyboard.press('Control+c');
  await page.mouse.click(outside[0], outside[1], { button: 'right' });
  assert.deepEqual(await entries(page), ['paste', 'fit', 'measure']);
  await page.click('#context-menu [data-action=paste]');
  await settle(page);
  assert.notEqual(await yaml(page), unpasted, 'pasted');
  await page.keyboard.press('Control+z');
  await settle(page);
  assert.equal(await yaml(page), unpasted);

  // --- the keyboard: Shift+F10 at the selection, arrows, Home, End, type-ahead, Enter; one undo step ----------
  await rightClick(page, 2, 2);
  await page.keyboard.press('Escape');
  await page.mouse.click(outside[0], outside[1]);
  const s = await at(page, 2, 2);
  await page.mouse.click(s[0], s[1]);
  await page.keyboard.press('Shift+F10');
  assert.equal(await isOpen(page), true, 'Shift+F10');
  assert.equal(await focused(page), 'turn');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(page), 'turn-back');
  await page.keyboard.press('End');
  assert.equal(await focused(page), 'properties');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(page), 'turn', 'arrows wrap');
  await page.keyboard.press('ArrowUp');
  assert.equal(await focused(page), 'properties');
  await page.keyboard.press('Home');
  assert.equal(await focused(page), 'turn');
  await page.keyboard.press('d');
  assert.equal(await focused(page), 'duplicate', 'type-ahead');
  const start = await yaml(page);
  await page.keyboard.press('Enter');
  await settle(page);
  assert.equal(await isOpen(page), false);
  assert.equal(await focused(page), 'canvas');
  assert.notEqual(await yaml(page), start, 'duplicated');
  await page.keyboard.press('Control+z');
  assert.equal(await yaml(page), start, 'one undo step');
  await settle(page);
  await page.mouse.click(s[0], s[1]);
  await page.keyboard.press('ContextMenu');
  assert.equal(await isOpen(page), true, 'the Menu key');
  await page.keyboard.press('Control+z');                 // the editor's keys pass, and the menu goes
  assert.equal(await isOpen(page), false, 'undo');
  await page.evaluate(() => (window as any).studio.ed.redo());
  await settle(page);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settle(page);
  // Space presses an entry
  await page.mouse.click(s[0], s[1]);
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Space');
  await settle(page);
  assert.match(await yaml(page), /id: sofa, type: sofa, name: Blue sofa, at: \[ ?2, 2 ?\], rot: 90/, 'Space turns');
  await page.keyboard.press('Control+z');
  await settle(page);

  // --- edges -------------------------------------------------------------------------------------------------
  for (const size of [{ width: 1280, height: 560 }, { width: 900, height: 420 }]) {
    await page.setViewportSize(size);
    await settle(page);
    const box = await page.locator('#viewport').boundingBox();
    for (const [x, y] of [[box!.x + box!.width - 3, box!.y + box!.height - 3], [box!.x + 60, box!.y + box!.height - 3], [box!.x + box!.width - 3, box!.y + 3]]) {
      const hit = await page.evaluate(([px, py]) => document.elementFromPoint(px!, py!) === (window as any).studio.vp.renderer.domElement, [x, y]);
      if (!hit) continue;
      await page.mouse.click(x!, y!, { button: 'right' });
      assert.equal(await isOpen(page), true);
      await inside(page);
      await page.keyboard.press('Escape');
    }
  }
  await page.setViewportSize({ width: 1280, height: 860 });
  await settle(page);
  await page.keyboard.press('f');

  // --- a locked thing: what would change it says why and does nothing ------------------------------------------
  await rightClick(page, 2, 2);
  await page.click('#context-menu [data-action=lock]');
  await rightClick(page, 2, 2);
  assert.equal(await page.getAttribute('#context-menu [data-action=delete]', 'aria-disabled'), 'true');
  assert.equal(await page.getAttribute('#context-menu [data-action=delete]', 'title'), 'Locked. Unlock it to change it.');
  assert.ok((await entries(page)).includes('unlock'));
  const locked = await yaml(page);
  await page.click('#context-menu [data-action=delete]', { force: true });
  assert.equal(await yaml(page), locked, 'a held entry does nothing');
  assert.equal(await isOpen(page), true);
  await shot(page, '1280-locked');
  await page.click('#context-menu [data-action=unlock]');

  // --- a door flips, a wall takes a window where it was clicked ------------------------------------------------
  await rightClick(page, 5, 2.45);
  assert.deepEqual((await entries(page)).slice(0, 3), ['flip-hinge', 'flip-swing', 'select-wall']);
  await page.click('#context-menu [data-action=flip-hinge]');
  await settle(page);
  assert.notEqual(await yaml(page), start);
  await page.keyboard.press('Control+z');
  await settle(page);
  assert.equal(await yaml(page), start);
  await rightClick(page, 2.5, 6);
  assert.deepEqual((await entries(page)).slice(0, 6), ['add-door', 'add-window', 'offset', 'extend', 'trim', 'split-joints']);
  await shot(page, '1280-wall');
  await page.click('#context-menu [data-action=add-window]');
  await settle(page);
  assert.match(await yaml(page), /type: window/);
  assert.match((await selected(page))[0]!, /walls\[2\]\.openings\[0\]/);
  await page.keyboard.press('Control+z');
  await settle(page);
  assert.equal(await yaml(page), start, 'one undo step');

  // --- isolation (#345): from the room's menu; editing inside; the way back ------------------------------------
  await rightClick(page, 6.8, 1);
  await page.click('#context-menu [data-action=hide]');           // hidden before: stays hidden after
  await settle(page);
  await page.locator('#show-layers, #plan-layers summary').first().isVisible();
  const view = await camera(page);
  await rightClick(page, 1, 1);
  assert.equal((await selected(page))[0], 'ground.rooms[0]');
  assert.deepEqual((await entries(page)).slice(0, 4), ['isolate-room', 'rename', 'split-room', 'merge-room']);
  await page.click('#context-menu [data-action=isolate-room]');
  await settle(page);
  assert.deepEqual(await shown(page), { walls: 4, rooms: ['kitchen'], furniture: ['sofa', 'table'], lamps: [] });
  assert.match((await page.textContent('#object-states'))!, /Showing only Kitchen.*Show whole house/);
  assert.notEqual(await camera(page), view, 'framed');
  await shot(page, '1280-isolated-plan');
  // a layer switched off meanwhile comes back
  await page.evaluate(() => { const d = document.querySelector<HTMLInputElement>('#plan-layers [data-layer=items]')!; d.click(); });
  await page.evaluate(() => { const d = document.querySelector<HTMLInputElement>('#plan-layers [data-layer=items]')!; d.click(); d.click(); });
  // editing inside still works
  await rightClick(page, 2, 2);
  await page.click('#context-menu [data-action=duplicate]');
  await settle(page);
  assert.equal((await shown(page)).furniture.length, 3, 'the copy shows');
  await page.keyboard.press('Control+z');
  await settle(page);
  // 3D, and back
  await page.locator('#views [data-view=floor]').click();
  await page.waitForTimeout(600);
  await shot(page, '1280-isolated-3d');
  assert.deepEqual((await shown(page)).rooms, ['kitchen']);
  await page.locator('#views [data-view=plan]').click();
  await page.waitForTimeout(600);
  // Escape first deselects, then leaves
  await page.locator('#viewport canvas').focus();
  if ((await selected(page)).length) await page.keyboard.press('Escape');
  assert.deepEqual((await shown(page)).rooms, ['kitchen'], 'Escape deselects first');
  await page.keyboard.press('Escape');
  await settle(page);
  assert.deepEqual(await shown(page), { walls: 5, rooms: ['kitchen', 'hall'], furniture: ['sofa', 'table', 'vase'], lamps: ['hall_lamp'] });
  assert.equal(await camera(page), view, 'the camera is back');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.showContext), true);
  assert.equal(await page.evaluate(() => (window as any).studio.vp.hiddenLayers.has('items')), false);
  assert.match((await page.textContent('#object-states'))!, /1 hidden/);
  assert.equal(await yaml(page), start, 'isolation never writes the house');
  // from Properties, and the chip
  await rightClick(page, 1, 1);
  await page.click('#properties [data-act=isolate-room]');
  await settle(page);
  assert.equal(await page.textContent('#properties [data-act=isolate-room]'), 'Show whole house');
  await page.click('#object-states button:has-text("Show whole house")');
  await settle(page);
  assert.deepEqual((await shown(page)).rooms, ['kitchen', 'hall']);
  // from the search, in 3D
  await page.locator('#views [data-view=floor]').click();
  await page.waitForTimeout(600);
  const view3d = await camera(page);
  await page.keyboard.press('Control+k');
  await page.fill('#find-input', 'isolate hall');
  await page.click('#find-out [data-isolate]');
  await settle(page);
  assert.deepEqual((await shown(page)).rooms, ['hall']);
  await shot(page, '1280-search-isolated-3d');
  await rightClickCanvasCentre(page);
  await page.keyboard.press('Escape');
  await page.click('#object-states button:has-text("Show whole house")');
  await settle(page);
  assert.equal(await camera(page), view3d, 'the 3D camera is back');
  // another floor leaves isolation
  await page.keyboard.press('Control+k');
  await page.fill('#find-input', 'isolate hall');
  await page.click('#find-out [data-isolate]');
  await settle(page);
  await page.keyboard.press('PageUp');
  await settle(page);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.states.room), null);

  // --- 390 px, touch, Swedish: the tool bar's button ------------------------------------------------------------
  const small = await open(390, 740, 'sv', true);
  const tap = async (x: number, y: number) => { const p = await at(small, x, y); await small.touchscreen.tap(p[0], p[1]); await small.waitForTimeout(120); };
  // a tap that selects makes the tool bar taller and lifts the floor buttons under the finger: they are not pressed (#503)
  const floorAt = () => small.evaluate(() => (window as any).studio.vp.floor);
  const floorBefore = await floorAt();
  await tap(2, 2);
  assert.equal(await floorAt(), floorBefore, 'the tap does not change floor');
  assert.deepEqual(await selected(small), ['sofa']);
  await small.evaluate(() => (window as any).studio.ed.select(null));
  await tap(2, 4.5);
  assert.deepEqual(await selected(small), ['table']);
  const more = small.locator('#more-actions');
  assert.equal(await more.getAttribute('title'), 'Fler åtgärder');
  await more.scrollIntoViewIfNeeded();
  await more.tap();
  assert.equal(await isOpen(small), true);
  await inside(small);
  assert.equal(await small.textContent('#context-menu [data-action=duplicate] .menu-label'), 'Duplicera');
  await shot(small, '390-sv-furniture');
  await small.touchscreen.tap(380, 100);
  assert.equal(await isOpen(small), false, 'a tap outside');
  await small.evaluate(() => { const w = window as any; w.studio.ed.select(w.studio.ed.selectionFrom({ src: 'ground.rooms[0]' })); });
  await more.scrollIntoViewIfNeeded();
  await more.tap();
  await inside(small);
  await shot(small, '390-sv-room');
  await small.locator('#context-menu [data-action=isolate-room]').tap();
  await settle(small);
  assert.match((await small.textContent('#object-states'))!, /Visar bara Kitchen.*Visa hela huset/);
  await shot(small, '390-sv-isolated');
  await small.locator('#object-states button').first().tap();
  await settle(small);
  assert.deepEqual((await shown(small)).rooms, ['kitchen', 'hall']);

  // #1001: a vase that hangs in the air is put down from the menu and from Properties; what stands well is not offered it
  const drop = await open(1280, 800), zOf = () => drop.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.find((i: any) => i.id === 'vase').z);
  await rightClick(drop, 7.2, 4.6);
  assert.deepEqual(await selected(drop), ['vase']);
  await drop.click('#context-menu [data-action=drop-down]');
  await settle(drop);
  assert.equal(await zOf(), 0, 'put down on the floor');
  assert.match((await drop.textContent('#toast'))!, /stands on the floor/);
  assert.equal(await drop.inputValue('#elevation-base'), '0');
  await rightClick(drop, 7.2, 4.6);
  assert.ok(!(await entries(drop)).includes('drop-down'), 'it stands: not offered');
  await drop.keyboard.press('Escape');
  await drop.click('#undo');
  await settle(drop);
  assert.equal(await zOf(), 0.7, 'one step of undo');
  await shot(drop, '1280-put-down');
  await drop.click('#properties [data-act=drop-down]');
  await settle(drop);
  assert.equal(await zOf(), 0, 'the button in Properties');

  assert.deepEqual(errors, []);
  console.log('context menu and room isolation: ok');
} finally {
  await browser.close();
  server.stop(true);
}

async function rightClickCanvasCentre(page: Page) {
  const box = await page.locator('#viewport canvas').boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, { button: 'right' });
  assert.equal(await isOpen(page), true, 'right click in 3D');
}
