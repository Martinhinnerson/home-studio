// #340: what a menu entry would do is drawn while the mouse rests on it or the keyboard is on it, and taken back on
// leaving, another entry, Escape or closing: no edit, no undo step, no draft, nothing asked or sent. Running it
// commits as before. The context menu, the Selection menu and Arrange; a touch shows nothing. At 1280 px in English
// and 390 px in Swedish. bun test/browser/menu-preview.ts   Screenshots: SHOTS.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import type { Page } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'menu-preview-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const HOUSE = `house: Previews
site:
  ground: false
floors:
  - id: ground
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
      - {id: cabinet, type: box, name: Cabinet, at: [2, 2], size: [2, 0.8, 0.8]}
      - {id: stool, type: box, name: Stool, at: [3.6, 4], size: [0.5, 0.5, 0.5]}
      - {id: tv, type: box, name: TV, at: [2, 4.5], size: [1, 0.3, 0.6], entity: media_player.tv}
`;
await writeFile(join(dir, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['previews', dir]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [], dialogs: string[] = [], sent: string[] = [];

async function open(width: number, height: number, view: string, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  (await answerAsks(page, false)).asked = dialogs;
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.method() + ' ' + r.url()); });
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + `?example=previews&view=${view}&floor=ground`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
const settle = async (page: Page) => { await page.waitForFunction(() => (window as any).studio.ed.ready); await page.waitForTimeout(150); };
const select = async (page: Page, ...refs: string[]) => {
  await page.evaluate((refs) => {
    const { ed } = (window as any).studio;
    const sels = refs.map((r) => ed.selectionFrom(r.includes('[') ? { src: r } : { uid: r }));
    ed.select(sels[0] ?? null, sels.slice(1));
  }, refs);
  await page.waitForTimeout(150);
};
/** What is drawn: the furniture's places and turns, the walls and the door, and what the edit history holds. */
const state = (page: Page) => page.evaluate(() => {
  const { ed } = (window as any).studio, h = ed.drawnHouse.floors[0];
  return {
    drawn: h.furniture.map((f: any) => `${f.uid} ${f.at.join(',')} ${f.rot ?? 0}`).join('; '),
    walls: h.walls.length, door: JSON.stringify(h.doors.map((d: any) => [d.hinge, d.opens])),
    file: ed.doc.toString() as string, undo: ed.history.changes.length as number, dirty: ed.dirty as boolean,
    selected: ed.selected.map((s: any) => s.uid ?? s.src ?? `${s.wall}/${s.index}`).join(' '),
  };
});
const waitDrawn = async (page: Page, ok: (s: Awaited<ReturnType<typeof state>>) => boolean, what: string) => {
  let s = await state(page);
  for (let i = 0; i < 60 && !ok(s); i++) { await page.waitForTimeout(50); s = await state(page); }
  assert.ok(ok(s), `${what}: ${s.drawn} ${s.walls} ${s.door}`);
  return s;
};
const entry = (action: string) => `#context-menu [data-action="${action}"]`;
const openMenu = async (page: Page) => { await page.click('#more-actions'); await page.waitForSelector('#context-menu:not([hidden])'); };
const escape = (page: Page) => page.keyboard.press('Escape');
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

try {
  const page = await open(1280, 860, 'plan');
  await select(page, 'cabinet');
  const start = await state(page);
  assert.equal(start.undo, 0);
  const unchanged = async (what: string) => {
    const s = await waitDrawn(page, (s) => s.drawn === start.drawn && s.walls === start.walls && s.door === start.door, what);
    assert.deepEqual([s.file, s.undo, s.dirty, s.selected], [start.file, 0, false, 'cabinet'], what);
  };

  // --- hovering shows it, after a moment; the menu stays as it is; leaving takes it back
  await openMenu(page);
  await unchanged('opening shows nothing');
  await page.evaluate(() => { (window as any).entryNode = document.querySelector('#context-menu [data-action=turn]'); });
  await page.hover(entry('turn'));
  assert.equal((await state(page)).drawn, start.drawn, 'not at once');
  let s = await waitDrawn(page, (s) => s.drawn.includes('cabinet 2,2 90'), 'turn shown');
  assert.deepEqual([s.file, s.undo, s.dirty, s.selected], [start.file, 0, false, 'cabinet']);
  assert.ok(await page.evaluate(() => (window as any).entryNode === document.querySelector('#context-menu [data-action=turn]')), 'the menu did not redraw');
  await shot(page, '1280-hover-turn');
  await page.hover(entry('turn-back'));
  await waitDrawn(page, (s) => / cabinet 2,2 (-90|270)/.test(' ' + s.drawn), 'the other way');
  await page.hover(entry('duplicate'));
  await waitDrawn(page, (s) => s.drawn.split(';').length === 4, 'a copy');
  await page.hover(entry('delete'));
  await waitDrawn(page, (s) => !s.drawn.includes('cabinet'), 'gone');
  assert.equal(await page.locator('.label.size').count(), 0, 'no sizes of what is gone');
  await shot(page, '1280-hover-delete');
  await page.hover(entry('hide'));
  await waitDrawn(page, (s) => !s.drawn.includes('cabinet'), 'hidden');
  assert.equal(await page.locator('#object-states:visible').count(), 0, 'nothing is really hidden');
  await page.hover(entry('properties'));
  await unchanged('an entry that changes no geometry');
  await page.hover(entry('turn'));
  await waitDrawn(page, (s) => s.drawn.includes('2,2 90'), 'again');
  await page.mouse.move(700, 100);
  await unchanged('leaving the menu');
  await page.hover(entry('turn'));
  await waitDrawn(page, (s) => s.drawn.includes('2,2 90'), 'again');
  await escape(page);
  await unchanged('Escape');
  await openMenu(page);
  await page.hover(entry('delete'));
  await waitDrawn(page, (s) => !s.drawn.includes('cabinet'), 'gone again');
  await page.mouse.click(900, 100);                                  // a click outside closes
  await waitDrawn(page, (s) => s.drawn === start.drawn, 'closed from outside');
  await select(page, 'cabinet');

  // --- the keyboard: the Menu key and the arrows
  await page.evaluate(() => (window as any).studio.vp.renderer.domElement.focus());
  await page.keyboard.press('Shift+F10');
  await waitDrawn(page, (s) => s.drawn.includes('2,2 90'), 'the first entry, by keyboard');
  await page.keyboard.press('ArrowDown');
  await waitDrawn(page, (s) => / cabinet 2,2 (-90|270)/.test(' ' + s.drawn), 'arrow down');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.action), 'turn-back');
  await escape(page);
  await unchanged('Escape by keyboard');

  // --- running the entry commits it, one undo step
  await openMenu(page);
  await page.hover(entry('turn'));
  await waitDrawn(page, (s) => s.drawn.includes('2,2 90'), 'shown before the click');
  await page.click(entry('turn'));
  await settle(page);
  s = await state(page);
  assert.ok(s.drawn.includes('cabinet 2,2 90') && s.undo === 1 && s.dirty, `committed: ${s.drawn} ${s.undo}`);
  await page.keyboard.press('Control+z');
  await settle(page);
  assert.equal((await state(page)).file, start.file);

  // --- what would ask is not shown: a linked thing
  await select(page, 'tv');
  await openMenu(page);
  await page.hover(entry('delete'));
  await page.waitForTimeout(400);
  assert.ok((await state(page)).drawn.includes('tv'), 'Delete would ask about the link');
  await escape(page);

  // --- a door's hinge and swing
  await select(page, 'ground.walls[4]');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('ground.walls[4]', 0)); });
  await openMenu(page);
  for (const flip of ['flip-hinge', 'flip-swing']) {
    await page.hover(entry(flip));
    s = await waitDrawn(page, (s) => s.door !== start.door, flip);
    assert.equal(s.undo, 1 - 1);
    await page.hover(entry('select-wall'));
    await waitDrawn(page, (s) => s.door === start.door, flip + ' back');
  }
  await escape(page);

  // --- the Selection menu: Hide
  await select(page, 'cabinet');
  await page.click('#selection-button');
  await page.waitForTimeout(250);
  assert.equal((await state(page)).drawn, start.drawn, 'opening it by the mouse shows nothing');
  await page.hover('#selection-menu [data-action=hide]');
  await waitDrawn(page, (s) => !s.drawn.includes('cabinet'), 'Selection ▸ Hide');
  await escape(page);
  await unchanged('Selection menu closed');

  // --- Arrange: align, mirror, by mouse and keyboard
  await select(page, 'cabinet', 'stool');
  const two = await state(page);
  await page.click('#arrange-button');
  await page.waitForTimeout(250);
  assert.equal((await state(page)).drawn, two.drawn);
  await page.hover('#arrange-menu [data-arrange=align-left]');
  s = await waitDrawn(page, (s) => s.drawn !== two.drawn, 'aligned left');
  assert.deepEqual([s.file, s.undo, s.selected], [two.file, two.undo, 'cabinet stool']);
  await shot(page, '1280-hover-align');
  await page.hover('#arrange-menu [data-arrange=mirror-x]');
  const aligned = s.drawn;
  await waitDrawn(page, (s) => s.drawn !== two.drawn && s.drawn !== aligned, 'mirrored');
  await escape(page);
  await waitDrawn(page, (s) => s.drawn === two.drawn, 'Arrange closed');
  await page.focus('#arrange-button');
  await page.keyboard.press('Enter');
  await waitDrawn(page, (s) => s.drawn === aligned, 'Arrange by keyboard shows the focused button');
  await page.keyboard.press('ArrowRight');
  await waitDrawn(page, (s) => s.drawn !== aligned && s.drawn !== two.drawn, 'the next button');
  await page.keyboard.press('Enter');
  await settle(page);
  assert.equal((await state(page)).undo, two.undo + 1, 'run by Enter: one step');
  await escape(page);
  await page.keyboard.press('Control+z');
  await settle(page);
  assert.equal((await state(page)).file, two.file);
  await page.context().close();

  // --- 3D: the model itself shows it, and is put back
  const three = await open(1280, 860, 'floor');
  await select(three, 'cabinet');
  const box = () => three.evaluate(() => {
    const { vp } = (window as any).studio, inverse = vp.root.matrixWorld.clone().invert();
    let w = 0;
    for (const o of vp.objectsWhere((x: any) => x.uid === 'cabinet')) o.traverse((m: any) => {
      if (!m.isMesh) return;
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox.clone().applyMatrix4(inverse.clone().multiply(m.matrixWorld));
      w = Math.max(w, b.max.x - b.min.x);
    });
    return Math.round(w * 10) / 10;
  });
  const waitWide = async (w: number, what: string) => { for (let i = 0; i < 80 && await box() !== w; i++) await three.waitForTimeout(50); assert.equal(await box(), w, what); };
  await waitWide(2, 'as built');
  await openMenu(three);
  await three.hover(entry('turn'));
  await waitWide(0.8, 'turned in 3D');
  assert.equal(await three.evaluate(() => (window as any).studio.ed.history.changes.length), 0);
  await shot(three, '1280-3d-hover-turn');
  await three.hover(entry('properties'));
  await waitWide(2, 'back');
  await escape(three);
  await three.context().close();

  // --- a narrow window in Swedish: the mouse shows, a touch does not
  const small = await open(390, 844, 'plan', 'sv');
  await select(small, 'cabinet');
  const before = await state(small);
  await openMenu(small);
  assert.ok((await small.textContent(entry('turn')))!.includes('Vrid'), 'Swedish');
  await small.hover(entry('turn'));
  await waitDrawn(small, (s) => s.drawn.includes('2,2 90'), 'shown at 390 px');
  await shot(small, '390-sv-hover-turn');
  await escape(small);
  await waitDrawn(small, (s) => s.drawn === before.drawn, 'put back');
  await small.context().close();
  const phone = await open(390, 844, 'plan', 'sv', true);
  await select(phone, 'cabinet', 'stool');
  const touched = await state(phone);
  await phone.tap('#more-actions');
  await phone.waitForTimeout(300);
  assert.equal((await state(phone)).drawn, touched.drawn, 'a touch opens without showing');
  await phone.tap(entry('duplicate'));
  await settle(phone);
  s = await state(phone);
  assert.equal(s.undo, 1, 'the first tap runs the entry');
  await phone.context().close();

  assert.equal(await readFile(join(dir, 'house.yaml'), 'utf8'), HOUSE, 'the file is untouched');
  assert.deepEqual(dialogs, [], 'nothing asked');
  assert.deepEqual(sent.filter((r) => r.includes('/api/ha/')), [], 'nothing sent to Home Assistant');
  assert.deepEqual(errors, []);
  console.log('menu preview: ok', sent.length ? `(non-GET: ${[...new Set(sent)].join(', ')})` : '');
} finally {
  await browser.close();
}
process.exit(0);
