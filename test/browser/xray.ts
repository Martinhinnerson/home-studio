// #337: the momentary X-ray view. Held by the key left of 1 or by the button: walls and big furniture turn see-through
// and a click goes through them; release, lost focus, Escape and a view or floor change give every mesh its own
// material back; a model change while held comes out right. Nothing reaches the house or the undo history. At
// 1280 px in English and 390 px by touch in Swedish. bun test/browser/xray.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { closeShow, openShow } from './show-open.ts';

deadline(180000);
const dir = await mkdtemp(join(tmpdir(), 'xray-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Xray
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 5.5, width: 1.5}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 4}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: chair, type: chair, name: Low chair, at: [2.5, 0.6], rot: 0}
      - {id: wardrobe, type: wardrobe, name: Wardrobe, at: [1, 5.4], rot: 0}
      - {id: sofa, type: sofa, name: Blue sofa, at: [2.5, 3], rot: 0}
    lamps:
      - {id: hall_lamp, name: Hall lamp, kind: ceiling, at: [6.5, 3]}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
    rooms:
      - {key: loft, name: Loft, rects: [[0, 0, 8, 6]]}
`);
const server = serveEditor(() => new Map([['xray', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const frames = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
async function open(width: number, height: number, language = 'en', touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=xray');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await frames(page);
  return page;
}
const shot = async (page: Page, name: string) => { if (shots) { await frames(page); await page.screenshot({ path: join(shots, name + '.png') }); } };
/** Every mesh of the model with the material it has: the same list before and after means all came back. */
const materials = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  (window as any).studio.vp.model.traverse((o: any) => { if (o.isMesh) out.push(o.uuid + ':' + [o.material].flat().map((m: any) => m.uuid).join('+')); });
  return out.join(' ');
});
const state = (page: Page) => page.evaluate(() => {
  const { vp } = (window as any).studio;
  const ghost: Record<string, number> = {};
  let n = 0;
  vp.model.traverse((o: any) => {
    if (!o.isMesh || [o.material].flat()[0].name !== 'xray') return;
    let p = o;
    while (p && p.userData.role === undefined) p = p.parent;
    const role = p?.userData.role === 'furniture' ? String(o.userData.uid ?? p.userData.uid) : String(p?.userData.role);
    ghost[role] = (ghost[role] ?? 0) + 1;
    n++;
  });
  return { on: vp.xray.on as boolean, ghost, n, copies: vp.root.getObjectByName('xray').children.length as number,
    pressed: document.querySelector('#xray')!.getAttribute('aria-pressed') };
});
const saved = (page: Page) => page.evaluate(() => {
  const { ed } = (window as any).studio;
  return { yaml: ed.doc.toString() as string, dirty: ed.dirty as boolean, undo: (document.querySelector('#undo') as HTMLButtonElement).disabled,
    storage: JSON.stringify(Object.entries(localStorage).filter(([k]) => !k.includes('draft') && !k.includes(':camera:')).sort()) };
});
const selected = (page: Page) => page.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.uid ?? s.src) as string[]);
const off = async (page: Page, before: string, what: string) => {
  const s = await state(page);
  assert.deepEqual([s.on, s.n, s.copies, s.pressed], [false, 0, 0, 'false'], what);
  assert.equal(await materials(page), before, what + ': every mesh has its own material back');
};
const down = async (page: Page) => { await page.keyboard.down('Backquote'); assert.equal((await state(page)).on, true, 'held'); };
const up = (page: Page) => page.keyboard.up('Backquote');
/** A camera in front of the south wall, looking north and down, so the wall hides what is just behind it. */
const lookNorth = async (page: Page) => {
  await page.evaluate(() => {
    const { vp } = (window as any).studio;
    vp.controls.target.set(2.5, 0.5, -2);
    vp.persp.position.set(2.5, 6, 7);
    vp.controls.update();
    vp.requestRender();
  });
  await frames(page);
};
/** Where a house point is on the page. */
const screen = (page: Page, p: [number, number, number]) => page.evaluate((p) => {
  const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen(p);
  return [r.left + x, r.top + y] as [number, number];
}, p);

try {
  const page = await open(1280, 860);
  // whole walls on (the default since #744), without lowering them automatically
  await openShow(page);
  if (await page.locator('#whole').getAttribute('aria-pressed') !== 'true') await page.locator('#whole').click();
  if (await page.locator('#auto-half-walls').getAttribute('aria-pressed') === 'true') await page.locator('#auto-half-walls').click();
  await closeShow(page);
  await lookNorth(page);
  await page.waitForTimeout(400);
  await lookNorth(page);
  const before = await materials(page), house = await saved(page);
  await shot(page, '1280-off');

  // --- held and released ----------------------------------------------------------------------------------------------
  await down(page);
  let s = await state(page);
  assert.equal(s.pressed, 'true');
  assert.ok(s.ghost.walls! > 0 && s.ghost.wall_upper! > 0 && s.ghost.window! > 0 && s.ghost.door! > 0, JSON.stringify(s.ghost));
  assert.ok(Object.keys(s.ghost).some((k) => k.includes('wardrobe')) && Object.keys(s.ghost).some((k) => k.includes('sofa')), 'big furniture: ' + JSON.stringify(s.ghost));
  assert.ok(!Object.keys(s.ghost).some((k) => k.includes('chair')) && !s.ghost.floor && !s.ghost.lamp, 'the chair, floor and lamp stay: ' + JSON.stringify(s.ghost));
  await shot(page, '1280-held');
  // a repeating key does no work again
  await page.evaluate(() => { const x = (window as any).studio.vp.xray; (window as any).applies = 0; const f = x.apply.bind(x); x.apply = () => { (window as any).applies++; f(); }; });
  for (let i = 0; i < 5; i++) await page.keyboard.down('Backquote');
  await frames(page);
  assert.equal(await page.evaluate(() => (window as any).applies), 0, 'key repeat does nothing');
  await up(page);
  await off(page, before, 'released');
  assert.deepEqual(await saved(page), house, 'nothing written to the house, undo or the settings');

  // --- a click goes through what is see-through ----------------------------------------------------------------------
  const chair = await screen(page, [2.5, 0.6, 0.45]);
  await page.mouse.click(...chair);
  assert.ok((await selected(page))[0]!.includes('walls'), 'without X-ray the wall takes the click: ' + await selected(page));
  await page.keyboard.press('Escape');
  await down(page);
  await page.mouse.click(...chair);
  assert.ok((await selected(page))[0]!.includes('chair'), 'the chair behind the wall: ' + await selected(page));
  await up(page);
  await page.evaluate(() => (window as any).studio.ed.select(null));

  // --- a selected wall stays solid and still takes a click -----------------------------------------------------------
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.walls[0]' })); });
  await down(page);
  s = await state(page);
  assert.ok(s.copies > 0, 'a solid copy of the selected wall');
  await shot(page, '1280-wall-selected');
  await page.mouse.click(...chair);
  assert.deepEqual(await selected(page), ['ground.walls[0]'], 'the solid wall takes the click');
  // --- Escape lets go and keeps the selection; still held, the key does not bring it back ------------------------------
  await page.keyboard.press('Escape');
  await off(page, before, 'Escape');
  assert.deepEqual(await selected(page), ['ground.walls[0]']);
  await page.keyboard.down('Backquote');
  await off(page, before, 'a repeat after Escape');
  await up(page);
  await page.evaluate(() => (window as any).studio.ed.select(null));

  // --- a selected piece of furniture stays solid ---------------------------------------------------------------------
  await down(page);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'wardrobe' }) ?? ed.selectionFrom({ src: 'ground.furniture[1]' })); });
  await frames(page);
  s = await state(page);
  assert.ok(!Object.keys(s.ghost).some((k) => k.includes('wardrobe')), 'the selected wardrobe: ' + JSON.stringify(s.ghost));
  await up(page);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await off(page, before, 'after a selection while held');

  // --- lost focus, a hidden page, a cancelled pointer -----------------------------------------------------------------
  for (const [what, lose] of [
    ['blur', () => window.dispatchEvent(new Event('blur'))],
    ['hidden page', () => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); delete (document as any).hidden; }],
    ['pointercancel', () => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 9 }))],
  ] as const) {
    await down(page);
    await page.evaluate(lose as () => unknown);
    await off(page, before, what);
    await up(page);
  }

  // --- typing, a modifier, a dialog: nothing happens -----------------------------------------------------------------
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').waitFor();
  await page.keyboard.press('Backquote');
  assert.equal(await page.locator('#find-input').inputValue(), '`', 'the field gets the character');
  await page.keyboard.down('Backquote');
  await off(page, before, 'typing');
  await up(page);
  await page.locator('#find-input').fill('');
  await page.keyboard.press('Escape');
  for (const mod of ['Control', 'Alt', 'Meta']) {
    await page.keyboard.down(mod);
    await page.keyboard.down('Backquote');
    await off(page, before, mod);
    await up(page);
    await page.keyboard.up(mod);
  }
  await page.locator('#help-button').click();
  await page.keyboard.down('Backquote');
  await off(page, before, 'the shortcut sheet is open');
  await up(page);
  await page.keyboard.press('Escape');

  // --- the command box toggles it -------------------------------------------------------------------------------------
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('>x-ray');
  await page.keyboard.press('Enter');
  await frames(page);
  assert.equal((await state(page)).on, true, 'from the command box');
  await page.keyboard.press('Escape');
  await off(page, before, 'Escape after the command');

  // --- the model changes while held: an edit, then a new wall colour (the old material is freed) ---------------------
  await down(page);
  for (const command of [{ op: 'move' }, { op: 'paint' }]) {
    const version = await page.evaluate(async (c) => {
      const { ed, vp } = (window as any).studio;
      const v = vp.modelVersion;
      if (c.op === 'move') ed.edit((d: any) => d.set(['floors', 0, 'furniture', 2, 'at'], [3.5, 3]));
      else ed.edit((d: any) => d.set(['floors', 0, 'walls', 0, 'finish'], { n: '#aa3322' }));
      return v;
    }, command);
    await page.waitForFunction((v) => (window as any).studio.ed.ready && (window as any).studio.vp.modelVersion > v, version);
    await frames(page);
    s = await state(page);
    assert.ok(s.on && s.ghost.walls! > 0 && Object.keys(s.ghost).some((k) => k.includes('sofa')), 'the new model is see-through: ' + JSON.stringify(s));
  }
  await shot(page, '1280-edited-held');
  await up(page);
  s = await state(page);
  assert.deepEqual([s.on, s.n, s.copies], [false, 0, 0], 'released after the edits');
  const after = await materials(page);
  await down(page);
  await up(page);
  assert.equal(await materials(page), after);
  assert.equal(await page.evaluate(() => {
    const { vp } = (window as any).studio, cache = new Set((vp.mats.cache as Map<string, unknown>).values());
    let lost = 0;                                      // a shared material that the cache no longer holds (cut copies aside)
    vp.model.traverse((o: any) => { if (o.isMesh && !o.userData.cutPatched && o.userData.room === undefined) for (const m of [o.material].flat()) if (!cache.has(m)) lost++; });
    return lost;
  }), 0, 'every mesh holds a material of the cache');
  await page.locator('#undo').click();
  await page.locator('#undo').click();
  await page.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.dirty);
  await page.waitForTimeout(300);

  // --- a floor or view change and Render let go ----------------------------------------------------------------------
  await down(page);
  await page.keyboard.press('PageUp');
  assert.equal((await state(page)).on, false, 'another floor');
  assert.equal((await state(page)).n, 0);
  await up(page);
  await page.keyboard.press('PageDown');
  await down(page);
  await page.keyboard.press('2');
  s = await state(page);
  assert.deepEqual([s.on, s.n], [false, 0], 'the plan');
  assert.equal(await page.locator('#xray').isDisabled(), true, 'grey in the plan');
  await up(page);
  await page.keyboard.down('Backquote');
  assert.equal((await state(page)).on, false, 'no X-ray in the plan');
  await up(page);
  await page.keyboard.press('3');
  assert.equal(await page.locator('#xray').isEnabled(), true);
  await down(page);
  await page.evaluate(() => (document.querySelector('#render-button') as HTMLButtonElement).click());
  s = await state(page);
  assert.deepEqual([s.on, s.n], [false, 0], 'Render');
  await up(page);
  await page.keyboard.press('Escape');

  // --- the Site: the roof and the slabs above go see-through; with ambient occlusion on ------------------------------
  await page.keyboard.press('1');
  await frames(page);
  await down(page);
  s = await state(page);
  assert.ok(s.ghost.floor! > 0 && s.ghost.walls! > 0, 'the upper floor plate: ' + JSON.stringify(s.ghost));
  await shot(page, '1280-site-held');
  await up(page);
  await page.getByRole('button', { name: 'Ground floor' }).first().click();
  await page.locator('#settings-button').click();
  await page.locator('#ambient-occlusion').check();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await page.evaluate(() => { const { vp } = (window as any).studio; vp.controls.target.set(4, 0.5, -3); vp.persp.position.set(9, 9, 6); vp.controls.update(); vp.requestRender(); });
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.walls[0]' })); });
  await down(page);
  await page.waitForTimeout(200);
  s = await state(page);
  assert.ok(s.on && s.copies > 0, JSON.stringify(s));
  await shot(page, '1280-ao-wall-selected');
  await up(page);

  // --- a phone, by touch, in Swedish ---------------------------------------------------------------------------------
  const phone = await open(390, 844, 'sv', true);
  await openShow(phone);
  const button = phone.locator('#xray');
  assert.equal(await button.getAttribute('aria-label'), 'Se genom väggar (röntgen)');
  assert.match((await button.getAttribute('title'))!, /^Se genom väggar \(röntgen\): .*\(håll § eller `\)$/);
  const at = (await button.boundingBox())!, size = phone.viewportSize()!;
  assert.ok(at.x + at.width <= size.width && at.y + at.height <= size.height && at.width >= 32 && at.height >= 43, JSON.stringify(at));
  const start = await materials(phone);
  const cdp = await phone.context().newCDPSession(phone);
  const touch = (type: string) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: at.x + at.width / 2, y: at.y + at.height / 2 }] });
  await touch('touchStart');
  await frames(phone);
  assert.equal((await state(phone)).on, true, 'on while pressed');
  await phone.waitForTimeout(900);                      // past a long press
  assert.equal((await state(phone)).on, true, 'still on');
  await shot(phone, '390-sv-held');
  await touch('touchEnd');
  await frames(phone);
  await off(phone, start, 'the finger lifted');
  await touch('touchStart');
  await touch('touchCancel');
  await frames(phone);
  await off(phone, start, 'the touch cancelled');
  await button.focus();
  await phone.keyboard.press('Enter');
  assert.equal((await state(phone)).pressed, 'true', 'Enter toggles on');
  await phone.keyboard.press('Enter');
  await off(phone, start, 'Enter again');
  await shot(phone, '390-sv-off');
  // a tap switches it on, another off
  await button.tap();
  assert.equal((await state(phone)).on, true, 'a tap switches it on');
  await button.tap();
  await off(phone, start, 'a tap again');
  // a short view: the row can be reached and is not covered
  await phone.setViewportSize({ width: 390, height: 640 });
  await frames(phone);
  await button.scrollIntoViewIfNeeded();
  assert.equal(await phone.evaluate(() => { const r = document.querySelector('#xray')!.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button')?.id; }), 'xray');
  await shot(phone, '390-sv-short');

  assert.deepEqual(errors, []);
  console.log('xray: ok');
} finally {
  await browser.close();
}
process.exit(0);
