// #215: the Contents tab. The tree and its counts; hover, click, Shift-click and Ctrl-click as on the canvas and
// without moving the camera; the canvas marking rows without taking focus; go there; hide, lock, find a hidden lamp
// and show it with the rest left hidden; isolation and layers; filter; keys; no edit; 390 px in Swedish; times.
// #843: a level's and a room's eye, mixed state, a part made from the selection and toggled, planned, kept over a reload,
// Show everything. #843: Include planned parts in Export drawing. #844: a planned part pale in 3D and marked in the plan.
// bun test/browser/navigator.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'navigator-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const walls = (points = '') => `    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1}]${points}}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}`;
await mkdir(join(dir, 'small'), { recursive: true });
await writeFile(join(dir, 'small', 'house.yaml'), `house: Contents   # keep me
site:
  ground: grass
  plot: [-12, -10, 16, 14]
  features:
    - {type: lawn, name: Front lawn, points: [[-9, 0], [-3, 0], [-3, 5], [-9, 5]]}
  outdoor:
    - {id: shed, type: shed, name: Tool shed, at: [-6, 9]}
  roofs:
    - {name: Main roof, type: gable, pitch: 30}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
${walls(', electrical: [{type: outlet, offset: 6, side: left}]')}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
      - {id: table, type: table, name: Oak table, at: [3, 4.5]}
      - {id: stray, type: chair, name: Stray chair, at: [20, 3]}
    lamps:
      - {id: lamp_a, kind: ceiling, name: Pantry lamp, at: [1.5, 1], entity: light.made_up_pantry}
      - {id: lamp_b, kind: ceiling, name: Hall lamp, at: [6.5, 3]}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
${walls()}
    rooms:
      - {key: study, name: Study, rects: [[0, 0, 8, 6]]}
    lamps:
      - {id: lamp_c, kind: ceiling, name: Study lamp, at: [2, 2]}
`);
// some 400 made-up things
await mkdir(join(dir, 'many'), { recursive: true });
const floors = [0, 1].map((f) => `  - id: f${f}
    name: Floor ${f}
    z: ${f * 3}
    walls:
      - {from: [0, 0], to: [50, 0], outer: true}
    rooms:
${Array.from({ length: 10 }, (_, r) => `      - {key: r${r}, name: Room ${r}, rects: [[${(r % 5) * 10}, ${Math.floor(r / 5) * 10}, ${(r % 5) * 10 + 10}, ${Math.floor(r / 5) * 10 + 10}]]}`).join('\n')}
    furniture:
${Array.from({ length: 180 }, (_, i) => `      - {id: c${f}_${i}, type: chair, name: Chair ${i}, at: [${(i % 50) + 0.5}, ${(i % 19) + 0.5}]}`).join('\n')}`);
await writeFile(join(dir, 'many', 'house.yaml'), `house: Many\nsite: {ground: false}\nfloors:\n${floors.join('\n')}\n`);
const server = serveEditor(() => new Map([['contents', join(dir, 'small')], ['many', join(dir, 'many')]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const ready = async (page: Page) => {
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 90000 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
async function open(width: number, height: number, example = 'contents', language = 'en', touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));      // never a real Home Assistant
  await page.goto(server.url + `?example=${example}&view=plan`);
  await ready(page);
  return page;
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const state = (page: Page) => page.evaluate(() => {
  const { ed, vp } = (window as any).studio;
  return {
    level: vp.site ? 'site' : vp.roof ? 'roof' : vp.floors[vp.floor].id, undo: ed.history.canUndo as boolean, dirty: !!ed.dirty,
    selected: ed.selected.map((s: any) => s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src)) as string[],
    target: [vp.controls.target.x, -vp.controls.target.z].map((n: number) => Math.round(n * 100) / 100),
    hovered: (ed.hovered ? ed.hovered.uid ?? ed.hovered.src ?? ed.hovered.path.join('.') : null) as string | null,
    hidden: ed.states.hidden as number, locked: ed.states.locked as number,
  };
});
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const row = (page: Page, id: string) => page.locator(`.nav-row[data-id="${id}"]`);
const rows = (page: Page) => page.locator('.nav-row').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.id!));
const marked = (page: Page) => page.locator('.nav-row[aria-selected=true]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.id!));
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.nav-row')?.dataset.id ?? document.activeElement?.tagName ?? '');
const twist = (page: Page, id: string) => row(page, id).locator('.nav-twist').click();
const act = async (page: Page, id: string, what: string) => { await row(page, id).hover(); await row(page, id).locator(`[data-act=${what}]`).click(); await ready(page); };
/** A real click on the canvas at a point of the plan. */
async function canvasClick(page: Page, x: number, y: number): Promise<void> {
  const at = await page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, v = vp.controls.target.clone().set(x, vp.floorZ(), -y!).project(vp.camera), r = vp.el.getBoundingClientRect();
    return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
  }, [x, y] as const);
  await page.mouse.click(at[0]!, at[1]!);
  await ready(page);
}

try {
  const page = await open(1280, 860);
  const before = await yaml(page);
  assert.equal(await page.locator('.nav').count(), 0, 'nothing is built before the tab is opened');

  // --- one way in, and a command ----------------------------------------------------------------------------------------
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('contents');
  await page.keyboard.press('Enter');
  await page.locator('.nav-row').first().waitFor();
  assert.equal(await page.locator('#panel-tabs [data-tab=tree]').getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('tree', { name: 'Contents of the house' }).count(), 1);
  assert.deepEqual(await rows(page), ['level:roof', 'level:upper', 'level:ground', 'ground/kitchen', 'ground/hall', 'loose:ground', 'level:site'],
    'roof, floors from the top, site; the shown floor is open');
  assert.match((await row(page, 'level:ground').getAttribute('aria-label'))!, /^Ground floor, \d+ things$/);
  assert.equal(await row(page, 'level:ground').getAttribute('aria-expanded'), 'true');
  await twist(page, 'ground/kitchen');
  await twist(page, 'ground/hall');
  assert.equal((await state(page)).selected.length, 0, 'opening a branch selects nothing');
  assert.equal(await row(page, 'lamp_a').locator('.nav-ha').getAttribute('title'), 'light.made_up_pantry');
  assert.doesNotMatch(await page.locator('.nav').innerText(), /made_up/);
  assert.ok((await page.locator('#panel-tabs').boundingBox())!.height < 50, 'the tabs stay on one line');
  await shot(page, 'desktop-tree');

  // --- hover and click are the canvas's ------------------------------------------------------------------------------------
  await row(page, 'sofa').hover();
  assert.equal((await state(page)).hovered, 'sofa');
  await page.mouse.move(400, 400);
  const target = (await state(page)).target;
  await row(page, 'sofa').locator('.nav-name').click();
  await ready(page);
  let s = await state(page);
  assert.deepEqual([s.selected, s.target, await marked(page)], [['sofa'], target, ['sofa']]);
  assert.equal(await page.locator('#panel-tabs [data-tab=tree]').getAttribute('aria-selected'), 'true', 'selecting keeps the tab');
  await row(page, 'table').locator('.nav-name').click({ modifiers: ['Shift'] });
  await row(page, 'lamp_a').locator('.nav-name').click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });   // on a Mac, Ctrl-click is the right click
  assert.deepEqual((await state(page)).selected, ['sofa', 'table', 'lamp_a']);
  assert.deepEqual((await marked(page)).sort(), ['lamp_a', 'sofa', 'table']);
  await row(page, 'table').locator('.nav-name').click({ modifiers: ['Shift'] });
  assert.deepEqual((await state(page)).selected, ['sofa', 'lamp_a']);
  await page.locator('.nav-row[data-id="ground.walls[0].openings[0]"] .nav-name').click();
  assert.deepEqual((await state(page)).selected, ['ground.walls[0].openings[0]']);
  await row(page, 'ground/hall').locator('.nav-name').click();
  assert.deepEqual((await state(page)).selected, ['ground.rooms[1]']);

  // --- the canvas marks the row, opens its branch, and leaves the focus alone ----------------------------------------------------
  await twist(page, 'ground/kitchen');
  assert.equal(await row(page, 'sofa').count(), 0);
  await page.locator('#look-back').focus();
  await canvasClick(page, 2, 2);
  assert.deepEqual((await state(page)).selected, ['sofa']);
  assert.deepEqual(await marked(page), ['sofa']);
  assert.ok(await row(page, 'sofa').isVisible());
  assert.doesNotMatch(await focused(page), /sofa/);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.walls[4].openings[0]' })); });
  assert.deepEqual(await marked(page), ['ground.walls[4].openings[0]']);

  // --- another level: shown, then selected ----------------------------------------------------------------------------------------
  await twist(page, 'level:upper');
  await twist(page, 'upper/study');
  await row(page, 'lamp_c').locator('.nav-name').click({ modifiers: ['Shift'] });
  await ready(page);
  s = await state(page);
  assert.deepEqual([s.level, s.selected], ['upper', ['lamp_c']]);
  await twist(page, 'level:site');
  await row(page, 'site.features[0]').locator('.nav-name').click();
  await ready(page);
  s = await state(page);
  assert.deepEqual([s.level, s.selected, await marked(page)], ['site', ['site.features[0]'], ['site.features[0]']]);

  // --- go there ---------------------------------------------------------------------------------------------------------------------
  await row(page, 'lamp_b').locator('.nav-name').dblclick();
  await ready(page);
  s = await state(page);
  assert.deepEqual([s.level, s.selected], ['ground', ['lamp_b']]);
  assert.ok(Math.hypot(s.target[0]! - 6.5, s.target[1]! - 3) < 0.5, String(s.target));
  await act(page, 'sofa', 'go');
  s = await state(page);
  assert.deepEqual(s.selected, ['sofa']);
  assert.ok(Math.hypot(s.target[0]! - 2, s.target[1]! - 2) < 0.5, String(s.target));

  // --- hide and lock; a hidden lamp is found and shown, the rest stays hidden --------------------------------------------------------
  await act(page, 'lamp_a', 'eye');
  await act(page, 'table', 'eye');
  s = await state(page);
  assert.deepEqual([s.hidden, s.selected], [2, ['sofa']]);
  assert.match((await row(page, 'lamp_a').getAttribute('aria-label'))!, /hidden/);
  assert.equal(await row(page, 'ground/kitchen').locator('.nav-note-of').innerText(), 'Hidden: 2');
  await row(page, 'lamp_a').locator('.nav-name').click();
  assert.deepEqual((await state(page)).selected, ['sofa'], 'a hidden thing is not picked, as on the canvas');
  assert.match(await page.locator('#toast').innerText(), /is hidden/);
  await shot(page, 'desktop-hidden');
  await act(page, 'lamp_a', 'eye');
  s = await state(page);
  assert.equal(s.hidden, 1);
  assert.doesNotMatch((await row(page, 'lamp_a').getAttribute('aria-label'))!, /hidden/);
  assert.match((await row(page, 'table').getAttribute('aria-label'))!, /hidden/);
  await act(page, 'sofa', 'lock');
  assert.equal((await state(page)).locked, 1);
  assert.match((await row(page, 'sofa').getAttribute('aria-label'))!, /locked/);
  assert.equal(await row(page, 'sofa').locator('[data-act=lock]').getAttribute('aria-label'), 'Unlock Blue sofa');
  await act(page, 'sofa', 'lock');
  assert.equal((await state(page)).locked, 0);
  for (const id of ['ground.walls[0].openings[0]', 'ground.walls[0].electrical[0]']) {
    if (id.includes('openings')) assert.ok(await row(page, id).locator('[data-act=eye]').isHidden(), 'a window is not hidden alone');
  }
  // hidden on the canvas, shown on the row; isolating marks the others
  await page.evaluate(() => (window as any).studio.ed.states.showAll());
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.isolate(ed.raw, [ed.selectionFrom({ uid: 'sofa' })]); ed.select(null); ed.rebuild(); });
  await ready(page);
  assert.match((await row(page, 'lamp_b').getAttribute('aria-label'))!, /hidden/);
  assert.doesNotMatch((await row(page, 'sofa').getAttribute('aria-label'))!, /hidden/);
  const many = (await state(page)).hidden;
  await act(page, 'lamp_b', 'eye');
  assert.equal((await state(page)).hidden, many - 1, 'only it');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.showAll(); ed.rebuild(); });
  await ready(page);
  // a plan layer switched off
  const outlet = 'ground.walls[0].electrical[0]';
  if (!await row(page, outlet).count()) await twist(page, 'ground/kitchen');
  const where = await rows(page);
  const id = where.includes(outlet) ? outlet : (await twist(page, 'ground/hall'), outlet);
  assert.match((await row(page, id).getAttribute('aria-label'))!, /layer is off/, 'sockets are off by default');
  await act(page, id, 'eye');
  assert.doesNotMatch((await row(page, id).getAttribute('aria-label'))!, /layer is off/);
  await page.evaluate(() => (window as any).studio.vp.setLayerVisible('items', false));
  await page.waitForFunction(() => /layer is off/.test(document.querySelector('.nav-row[data-id=sofa]')!.getAttribute('aria-label')!), null, { timeout: 5000 });
  await act(page, 'sofa', 'eye');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.hiddenLayers.has('items')), false);

  // --- the filter -----------------------------------------------------------------------------------------------------------------------
  const filter = page.locator('.nav-filter');
  await filter.fill('study lamp');
  assert.deepEqual(await rows(page), ['level:upper', 'upper/study', 'lamp_c']);
  await filter.fill('made_up_pantry');
  assert.deepEqual(await rows(page), ['level:ground', 'ground/kitchen', 'lamp_a']);
  await shot(page, 'desktop-filter');
  await filter.fill('nothing like it');
  assert.deepEqual(await rows(page), []);
  assert.equal(await page.locator('.nav-note').innerText(), 'No matches.');
  await filter.press('Escape');
  assert.equal(await filter.inputValue(), '');
  assert.ok((await rows(page)).includes('loose:ground'), 'the open branches come back');

  // --- keys -------------------------------------------------------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await filter.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(page), 'level:roof');
  assert.equal(await page.locator('.nav-row[tabindex="0"]').count(), 1);
  await page.keyboard.press('End');
  assert.equal(await focused(page), (await rows(page)).at(-1));
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(page), 'level:upper');
  if (await row(page, 'level:upper').getAttribute('aria-expanded') === 'true') await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(page), 'level:ground');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await row(page, 'level:ground').getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await focused(page), 'ground/kitchen');
  await page.keyboard.press('ArrowLeft');       // close, or already closed: to the floor
  if (await focused(page) !== 'level:ground') await page.keyboard.press('ArrowLeft');
  assert.equal(await focused(page), 'level:ground');
  await page.keyboard.type('hal');
  assert.equal(await focused(page), 'ground/hall');
  const still = (await state(page)).target;
  await page.waitForTimeout(800);       // the type-ahead has ended: Space selects
  await page.keyboard.press(' ');
  s = await state(page);
  assert.deepEqual([s.selected, s.target], [['ground.rooms[1]'], still], 'arrows and Space do not move the camera');
  await page.keyboard.press('ArrowDown');
  const second = await focused(page);
  await page.keyboard.press('Shift+ ');
  assert.equal((await state(page)).selected.length, 2);
  await page.keyboard.press('Enter');
  await ready(page);
  assert.equal((await state(page)).selected.length, 1);
  assert.equal(await focused(page), second, 'going there keeps the focus');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.act), 'go', 'the row\'s buttons are next');

  s = await state(page);
  assert.deepEqual([s.undo, s.dirty, await yaml(page) === before], [false, false, true], 'the house is not edited');

  // an edit on the canvas rebuilds the tree, keeping what is open and focused
  await row(page, 'sofa').count() || await twist(page, 'ground/kitchen');
  await row(page, 'sofa').focus();
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'name'], 'Green sofa')); });
  await page.waitForFunction(() => document.querySelector('.nav-row[data-id=sofa] .nav-name')?.textContent === 'Green sofa', null, { timeout: 5000 });
  await ready(page);
  assert.equal(await focused(page), 'sofa');

  // --- #843: eyes on levels and rooms, parts, kept over a reload, Show everything ------------------------------------------------
  {
    const p = await open(1280, 860);
    const hides = (ref: string) => p.evaluate((r) => (window as any).studio.ed.states.hides(r) as boolean, ref);
    const hiddenCount = async () => (await state(p)).hidden;
    await p.locator('#panel-tabs [data-tab=tree]').click();
    await row(p, 'level:upper').waitFor();
    // a level's eye: everything on it, walls too; then all back
    await act(p, 'level:upper', 'eye');
    assert.equal(await row(p, 'level:upper').locator('[data-act=eye]').getAttribute('aria-pressed'), 'true');
    for (const r of ['lamp_c', 'upper.rooms[0]', 'upper.walls[0]']) assert.ok(await hides(r), `${r} hidden with its floor`);
    assert.equal(await hides('sofa'), false, 'another floor stays');
    await act(p, 'level:upper', 'eye');
    assert.equal(await hiddenCount(), 0);
    // some hidden: mixed, and a click shows all
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.states.hide(ed.raw, [ed.selectionFrom({ uid: 'lamp_c' })]); ed.rebuild(); });
    await ready(p);
    await p.waitForFunction(() => document.querySelector('.nav-row[data-id="level:upper"] [data-act=eye]')?.getAttribute('aria-pressed') === 'mixed', null, { timeout: 5000 });
    await act(p, 'level:upper', 'eye');
    assert.equal(await hiddenCount(), 0);
    // a room's eye takes its furniture and lamps, not its walls; Alt the room alone
    await act(p, 'ground/kitchen', 'eye');
    for (const r of ['ground.rooms[0]', 'sofa', 'table', 'lamp_a']) assert.ok(await hides(r), `${r} hidden with the kitchen`);
    assert.equal(await hides('ground.walls[0]'), false, 'walls are shared: they stay');
    assert.match((await row(p, 'ground/hall').locator('[data-act=eye]').getAttribute('title'))!, /walls/);
    await row(p, 'ground/hall').hover();
    await row(p, 'ground/hall').locator('[data-act=eye]').click({ modifiers: ['Alt'] });
    await ready(p);
    assert.ok(await hides('ground.rooms[1]'));
    assert.equal(await hides('lamp_b'), false, 'Alt: the room alone');
    // Show everything
    await p.locator('.nav-everything').click();
    await ready(p);
    assert.equal(await hiddenCount(), 0);
    assert.ok(await p.locator('.nav-everything').isHidden());

    // a part from the selection, found by "extension" in Ctrl/⌘+K
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.rooms[1]' }), [ed.selectionFrom({ uid: 'lamp_b' }), ed.selectionFrom({ src: 'ground.walls[4]' })]); });
    await p.keyboard.press('Control+k');
    await p.locator('#find-input').fill('extension');
    await p.locator('#find .cmd-row[data-command="make-part"]').first().click();
    await p.locator('dialog[data-ask-dialog] [data-ask-input]').fill('Extension');
    await p.locator('dialog[data-ask-dialog] [data-ask=ok]').click();
    await ready(p);
    assert.match(await yaml(p), /house_parts:[\s\S]*name: Extension/);
    await p.locator('#panel-tabs [data-tab=tree]').click();
    await row(p, 'part:extension').waitFor();
    assert.equal((await rows(p))[0], 'parts', 'parts on top');
    // its eye hides its things, and again shows them
    await act(p, 'part:extension', 'eye');
    for (const r of ['ground.rooms[1]', 'lamp_b', 'ground.walls[4]']) assert.ok(await hides(r), `${r} hidden with the part`);
    assert.equal(await hides('sofa'), false);
    await act(p, 'part:extension', 'eye');
    assert.equal(await hiddenCount(), 0);
    // a click selects its things
    await row(p, 'part:extension').locator('.nav-name').click();
    await ready(p);
    assert.deepEqual((await state(p)).selected.sort(), ['ground.rooms[1]', 'ground.walls[4]', 'lamp_b']);
    // "Include planned parts" in Export drawing: only with a planned part, off each time (#843)
    const plannedBox = async () => {
      await p.click('#file-button'); await p.click('#export-drawing');
      await p.waitForSelector('.drawing-dialog');
      const shown = await p.locator('.drawing-dialog .planned-parts').isVisible();
      const on = shown && await p.locator('.drawing-dialog [name=planned]').isChecked();
      await p.locator('.drawing-dialog [data-cancel]').click();
      await p.waitForSelector('.drawing-dialog', { state: 'detached' });
      return { shown, on };
    };
    assert.deepEqual(await plannedBox(), { shown: false, on: false }, 'no planned part: no choice');
    // planned: in the file, marked in the tree; the eye still works
    await act(p, 'part:extension', 'part');
    await p.locator('.nav-part-menu [data-act=built]').click();
    await ready(p);
    assert.match(await yaml(p), /built: false/);
    await p.waitForFunction(() => document.querySelector('.nav-row[data-id="part:extension"]')?.classList.contains('nav-planned'), null, { timeout: 5000 });
    assert.match((await row(p, 'lamp_b').count()) ? (await row(p, 'lamp_b').getAttribute('aria-label'))! : 'planned', /planned/);
    assert.deepEqual(await plannedBox(), { shown: true, on: false }, 'a planned part: the choice, off');
    // #844: drawn pale in 3D and marked in the plan, still there to pick
    await p.waitForFunction(() => document.querySelector('#plan-paper [data-src="ground.rooms[1]"]')?.classList.contains('planned'), null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => document.querySelector('#plan-paper [data-src="ground.rooms[0]"]')?.classList.contains('planned')), false);
    const looks = await p.evaluate(() => {
      const out: Record<string, number[]> = {};
      (window as any).studio.vp.model.traverse((o: any) => {
        let u = o; while (u && !u.userData?.uid && !u.userData?.src) u = u.parent;
        const id = u?.userData?.uid ?? u?.userData?.src;
        if (o.isMesh && id) (out[id] ??= []).push(...[o.material].flat().map((m: any) => (m.transparent ? m.opacity : 1)));
      });
      return out;
    });
    assert.ok(looks.lamp_b?.length && looks.lamp_b.every((o) => o < 0.5), `the planned lamp is see-through: ${looks.lamp_b}`);
    assert.ok(looks['ground.walls[4]']?.every((o) => o < 0.5), 'the planned wall is a pale ghost of its own');
    assert.ok(looks.sofa?.every((o) => o === 1), 'the rest is as it was');
    await act(p, 'part:extension', 'eye');
    assert.ok(await hides('lamp_b'));
    await shot(p, 'desktop-parts');

    // what is hidden is kept in this browser over a reload, and Show everything forgets it
    await act(p, 'level:upper', 'eye');
    const kept = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('home-studio:hidden:')));
    assert.equal(kept.length, 1, 'one key for the house');
    assert.doesNotMatch(await yaml(p), /hidden/, 'never in the file');
    p.on('dialog', (d) => void d.accept());
    await p.reload();
    await ready(p);
    await p.waitForFunction(() => (window as any).studio.ed.states.hidden > 0, null, { timeout: 10000 });
    assert.ok(await hides('lamp_c'), 'the upper floor is hidden again');
    assert.ok(await hides('lamp_b'), 'so is what the part hid, by its uid');
    await p.locator('#panel-tabs [data-tab=tree]').click();
    await p.locator('.nav-everything').click();
    await ready(p);
    assert.equal(await hiddenCount(), 0);
    assert.equal(await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('home-studio:hidden:')).length), 0);
    await p.reload();
    await ready(p);
    await p.waitForTimeout(300);
    assert.equal(await hiddenCount(), 0, 'nothing comes back');
    await p.context().close();
  }

  // --- many things --------------------------------------------------------------------------------------------------------------------------
  const big = await open(1280, 860, 'many');
  const time = (what: string, fn: string) => big.evaluate(`(() => { const t = performance.now(); ${fn}; document.body.offsetHeight; return performance.now() - t; })()`)
    .then((ms) => { console.log(`${what}: ${(ms as number).toFixed(1)} ms`); return ms as number; });
  await time('400 things, first open', `document.querySelector('#panel-tabs [data-tab=tree]').click()`);
  console.log(`  of which build: ${await big.locator('.nav').getAttribute('data-built')} ms, rows ${(await rows(big)).length}`);
  await time('open a room of 36', `document.querySelector('.nav-row[data-id="f0/r0"] .nav-twist').click()`);
  await time('select on the canvas', `window.studio.ed.select(window.studio.ed.selectionFrom({uid: 'c0_55'}))`);
  await time('select again', `window.studio.ed.select(window.studio.ed.selectionFrom({uid: 'c0_56'}))`);
  await time('filter "chair"', `const i = document.querySelector('.nav-filter'); i.value = 'chair'; i.dispatchEvent(new Event('input'))`);
  assert.equal((await rows(big)).length, 300);
  assert.match(await big.locator('.nav-note').innerText(), /\d+ more are not listed/);
  // a row is not made again by a selection or a preview
  await big.evaluate(() => ((window as any).kept = document.querySelector('.nav-row[data-id=c0_1]')));
  await big.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'c0_1' })); ed.live([{ op: 'turn', id: 'c0_1', deg: 90 }]); });
  await big.waitForTimeout(100);
  await big.evaluate(() => (window as any).studio.ed.live(null));
  assert.ok(await big.evaluate(() => (window as any).kept === document.querySelector('.nav-row[data-id=c0_1]')));

  // --- the lists under the tree (#868): folds, remembered, by keyboard, from any level, reached from Search --------------
  const lists = await open(1280, 860);
  await lists.evaluate(() => (window as any).studio.setSite());
  await lists.locator('#panel-tabs [data-tab=tree]').click();
  const fold = lists.locator('[data-nav-list=collections]');
  assert.equal(await fold.evaluate((e) => (e as HTMLDetailsElement).open), true);
  assert.match(await fold.locator('summary').innerText(), /^Collections · \d+$/);
  await fold.locator('summary').focus();
  await lists.keyboard.press('Enter');
  assert.equal(await fold.evaluate((e) => (e as HTMLDetailsElement).open), false);
  await lists.reload();
  await ready(lists);
  await lists.locator('#panel-tabs [data-tab=tree]').click();
  assert.equal(await fold.evaluate((e) => (e as HTMLDetailsElement).open), false, 'as it was left');
  assert.equal(await fold.evaluate((e) => e.childElementCount), 1, 'nothing is worked out while it is closed');
  await lists.locator('#panel-tabs [data-tab=house]').click();
  assert.equal(await lists.locator('#properties .collections').count(), 0, 'in one place');
  await lists.keyboard.press('Control+k');
  await lists.locator('#find-input').fill('collections');
  assert.match(await lists.locator('#find .cmd-row[data-command=collections]').innerText(), /Contents/);
  await lists.locator('#find .cmd-row[data-command=collections]').click();
  await lists.waitForFunction(() => document.activeElement?.parentElement?.matches('[data-nav-list=collections][open]'));
  // the name being typed for a collection stays while more is selected
  await lists.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'sofa' })); });
  await lists.locator('#collection-name').fill('Seats');
  await lists.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'sofa' }), [ed.selectionFrom({ uid: 'lamp_a' })]); });
  assert.equal(await lists.locator('#collection-name').inputValue(), 'Seats');
  await lists.locator('.collection-new button').click();
  await lists.waitForFunction(() => (window as any).studio.ed.raw.collections?.[0]?.members.length === 2);
  assert.match(await fold.locator('summary').innerText(), /· 1$/);

  // --- a phone, in Swedish -----------------------------------------------------------------------------------------------------------------------
  const phone = await open(390, 780, 'contents', 'sv', true);
  await phone.locator('#panel-tabs [data-tab=tree]').tap();
  await phone.locator('.nav-row[data-id="ground/kitchen"] .nav-twist').tap();
  await phone.locator('.nav-row[data-id=sofa] .nav-name').tap();
  assert.deepEqual((await state(phone)).selected, ['sofa']);
  await phone.locator('.nav-row[data-id=sofa] [data-act=eye]').tap();
  await ready(phone);
  assert.equal((await state(phone)).hidden, 1);
  await phone.locator('.nav-row[data-id=lamp_a] .nav-name').tap();
  const fits = await phone.evaluate(() => {
    const body = document.querySelector<HTMLElement>('#panel-body')!;
    return { over: body.scrollWidth - body.clientWidth, names: [...document.querySelectorAll<HTMLElement>('.nav-name')].filter((n) => n.offsetWidth < 60).map((n) => n.textContent),
      outside: [...document.querySelectorAll<HTMLElement>('.nav-act')].filter((b) => b.offsetParent && b.getBoundingClientRect().right > 390).length };
  });
  assert.deepEqual(fits, { over: 0, names: [], outside: 0 });
  await shot(phone, '390-tree');
  await phone.locator('.nav-filter').fill('lampa');
  await shot(phone, '390-filter');

  assert.deepEqual(errors, []);
  console.log('navigator: ok');
} finally {
  await browser.close();
  await server.stop(true);
}
