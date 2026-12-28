// "Side by side" (#220): the plan and a 3D pane, one selection and one undo, cameras of their own. A drag in the
// plan shows in 3D before release. Run with bun run test:split (installed Chrome or CHROME_PATH).
// SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';
import { closeShow, openShow, pressInShow } from './show-open.ts';

deadline(300000);
const server = serveEditor(() => new Map([['small-villa', join(import.meta.dir, '../../examples/small-villa')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const frames = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
/** The model on screen is built from the document as it is. */
const built = (page: Page) => page.waitForFunction(() => { const ed = (window as any).studio?.ed; return !!ed?.lastBuild && ed.lastBuild.revision === ed.revision && !ed.building; });
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await frames(page); await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); } };
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const undos = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
const selected = (page: Page) => page.evaluate(() => { const s = (window as any).studio.ed.selection; return s ? { kind: s.kind, path: s.path.join('/'), uid: s.uid, src: s.src } : null; });
const marked = (page: Page) => page.evaluate(() => { const { vp, split } = (window as any).studio; return [vp.highlight.selected.length, split.view.marked]; });
const planCamera = (page: Page) => page.evaluate(() => { const { vp } = (window as any).studio; return [...vp.ortho.position.toArray(), ...vp.controls.target.toArray(), vp.ortho.zoom, vp.ortho.top]; });
const camera3d = (page: Page) => page.evaluate(() => { const v = (window as any).studio.split.view; return [...v.camera.position.toArray(), ...v.controls.target.toArray()]; });
const box = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!;
/** A sum over the walls the 3D pane draws: it changes when a wall moves. */
const walls3d = (page: Page) => page.evaluate(() => {
  let sum = 0;
  (window as any).studio.split.view.model.traverse((o: any) => {
    if (!o.isMesh || !/^wall/.test(String(o.userData.role))) return;
    const a = o.geometry.attributes.position.array;
    for (let i = 0; i < a.length; i++) sum += a[i] * ((i % 7) + 1);
  });
  return Math.round(sum * 100) / 100;
});

/** Pixels of the outline's blue in the 3D pane. */
const outlined = (page: Page) => page.evaluate(async () => {
  const view = (window as any).studio.split.view;
  view.draw();
  const url = view.renderer.domElement.toDataURL(), img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - 26) < 20 && Math.abs(d[i + 1]! - 109) < 25 && d[i + 2]! > 235) n++;
  return n;
});

/** Screen points in the plan pane that pick a thing of this kind, with the direction across it. */
const planPoints = (page: Page, kind: 'wall' | 'opening' | 'item') => page.evaluate((kind) => {
  const { ed, vp } = (window as any).studio;
  const out: { x: number; y: number; path: string; across: [number, number] }[] = [];
  const r = vp.el.getBoundingClientRect(), fi = vp.floor, floor = ed.raw.floors[fi];
  const add = (p: [number, number], across: [number, number]) => {
    const [sx, sy] = vp.toScreen([p[0], p[1], vp.floorZ()]);
    const x = r.left + sx, y = r.top + sy;
    if (document.elementFromPoint(x, y)?.closest('.float') || x < r.left + 90 || x > r.right - 90 || y < r.top + 90 || y > r.bottom - 160) return;
    const s = ed.pickSelection({ clientX: x, clientY: y });
    if (s?.kind === kind && !ed.states.isLocked(s.path)) out.push({ x, y, path: s.path.join('/'), across });
  };
  if (kind === 'item') for (const f of ed.house.floors[fi].furniture) add(f.at, [1, 0]);
  else for (const w of floor.walls) {
    const from = w.from ?? [w[0], w[1]], to = w.to ?? [w[2], w[3]];
    if (!from || !to || w.bulge) continue;
    const dx = to[0] - from[0], dy = to[1] - from[1], len = Math.hypot(dx, dy);
    const at = (m: number): [number, number] => [from[0] + (dx * m) / len, from[1] + (dy * m) / len];
    const across: [number, number] = [-dy / len, -dx / len];
    if (kind === 'opening') for (const o of w.openings ?? []) add(at((o.offset ?? 0) + (o.width ?? 0.9) / 2), [dx / len, -dy / len]);
    else for (const k of [0.15, 0.5, 0.85]) add(at(len * k), across);
  }
  return out;
}, kind);

/** A screen point of the 3D pane where its own pick finds a thing of this kind. */
const point3d = (page: Page, kind: string) => page.evaluate((kind) => {
  const view = (window as any).studio.split.view, r = view.renderer.domElement.getBoundingClientRect();
  for (let y = r.top + 60; y < r.bottom - 80; y += 9) for (let x = r.left + 30; x < r.right - 30; x += 9) {
    const s = view.pick({ clientX: x, clientY: y });
    if (s?.kind === kind && s.path[0] === 'floors' && (kind !== 'item' || s.path[2] === 'furniture') && view.pick({ clientX: x + 2, clientY: y + 2 })?.path.join('/') === s.path.join('/')) return { x, y, path: s.path.join('/') };
  }
  return null;
}, kind);

/** Press at p in the plan and move by (dx, dy) pixels, holding on. */
async function dragStart(page: Page, p: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(p.x + (dx * i) / 6, p.y + (dy * i) / 6);
  await frames(page);
}

/** The 3D pane's walls (#780): whether the parts above the cut are drawn, how many walls are lowered, and the
 *  height of the first outline above the floor. */
const pane = (page: Page) => page.evaluate(() => {
  const { vp, split, ed } = (window as any).studio, view = split.view;
  view.draw();
  let upper = 0;
  for (const root of view.model.children) {             // the viewed floor's: floors below always stand whole
    if (root.userData.floor !== vp.floors[vp.floor].id || !root.visible) continue;
    root.traverseVisible((o: any) => { if (o.isMesh && o.userData.upper && o.userData.role === 'wall_upper') upper++; });
  }
  const mesh = view.highlight.selected[0]?.meshes[0], floor = ed.house.floors[vp.floor];
  mesh?.geometry.computeBoundingBox();
  return { whole: vp.wholeWalls as boolean, upper, lowered: view.cutaway.boxes.length as number,
    mark: mesh?.userData.solid ? mesh.geometry.boundingBox.max.z - floor.z : null, height: floor.height as number, cut: floor.cut as number };
});
/** What the pane's pick finds over a grid of the pane. */
const picks = (page: Page) => page.evaluate(() => {
  const view = (window as any).studio.split.view, r = view.renderer.domElement.getBoundingClientRect(), out: string[] = [];
  for (let y = r.top + 40; y < r.bottom - 60; y += 12) for (let x = r.left + 20; x < r.right - 20; x += 12) out.push(view.pick({ clientX: x, clientY: y })?.path.join('/') ?? '');
  return out.join();
});
/** Wait until the pane has drawn what is chosen and its walls have stopped moving. */
const settled = async (page: Page) => {
  await frames(page);
  await page.evaluate(() => { (window as any).lastBoxes = null; });
  await page.waitForFunction(() => {
    const w = window as any, view = w.studio.split.view;
    const now = JSON.stringify(view.cutaway.boxes), same = w.lastBoxes === now;
    w.lastBoxes = now;
    view.draw();
    return same;
  }, null, { polling: 150 });
};

async function walls(page: Page) {
  // a link to the plan opens the house without choosing whole walls: side by side shows them whole all the same
  await page.goto(server.url + '?example=small-villa&view=plan');
  await built(page);
  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  await settled(page);
  let now = await pane(page);
  assert.ok(now.whole && now.upper > 0, `whole walls by default: ${JSON.stringify(now)}`);
  assert.ok(now.lowered > 0, 'the walls in the way are lowered');
  assert.equal(await page.getAttribute('#split-whole', 'aria-pressed'), 'true');
  await shot(page, 'split-1440-whole');

  const wall = (await planPoints(page, 'wall'))[0]!;
  await page.mouse.click(wall.x, wall.y);
  await frames(page);
  now = await pane(page);
  assert.ok(Math.abs(now.mark! - now.height) < 0.01, `the outline is as high as the wall: ${JSON.stringify(now)}`);
  await shot(page, 'split-1440-whole-selected');

  // H: cut, and whole again; the outline follows
  await page.keyboard.press('h');
  await settled(page);
  now = await pane(page);
  assert.deepEqual([now.whole, now.upper, now.lowered], [false, 0, 0]);
  assert.ok(Math.abs(now.mark! - now.cut) < 0.01, `the outline ends at the cut: ${JSON.stringify(now)}`);
  assert.equal(await page.getAttribute('#split-whole', 'aria-pressed'), 'false');
  await shot(page, 'split-1440-half');
  // closed and opened again, half walls stay as asked for
  await page.click('#split-view');
  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  assert.equal((await pane(page)).whole, false, 'half walls stay as asked for');
  await page.click('#split-whole');
  assert.equal((await pane(page)).whole, true, 'the button in the pane');

  // the Show list's rows work here
  await openShow(page);
  assert.equal(await page.isEnabled('#whole'), true);
  assert.equal(await page.getAttribute('#whole', 'aria-pressed'), 'true');
  assert.equal(await page.isEnabled('#auto-half-walls'), true);
  await shot(page, 'split-1440-show');
  await closeShow(page);
  await pressInShow(page, '#whole');
  assert.equal((await pane(page)).upper, 0, 'the Show row cuts them');
  await openShow(page);
  assert.equal(await page.isEnabled('#auto-half-walls'), true, 'nothing to lower when cut, and the choice can still be made (#864)');
  await page.locator('#whole').click();
  await closeShow(page);
  await settled(page);

  // lowered walls are clicked through; without lowering they are picked
  const through = await picks(page);
  await pressInShow(page, '#auto-half-walls');
  await settled(page);
  now = await pane(page);
  assert.equal(now.lowered, 0, 'all walls stand');
  assert.ok(now.upper > 0);
  assert.notEqual(await picks(page), through, 'picking follows what is drawn');
  await shot(page, 'split-1440-all-walls');

  // at the whole plot walls are always whole; the row's Switch keeps side by side
  await page.evaluate(() => (window as any).studio.setSite());
  await frames(page);
  assert.equal(await page.isDisabled('#split-whole'), true);
  await openShow(page);
  await page.locator('#show-list [data-show=whole] .why button').click();
  await page.waitForFunction(() => !(window as any).studio.vp.site);
  assert.equal(await page.locator('#split-3d').count(), 1, 'still side by side');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'plan');
  await closeShow(page);

  // reload: whole again (as a house opens), and the lowering stays off as chosen
  await page.reload();
  await built(page);
  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  await settled(page);
  now = await pane(page);
  assert.ok(now.whole && now.upper > 0);
  assert.equal(now.lowered, 0, 'the lowering stays off');
  assert.equal(await page.getAttribute('#auto-half-walls', 'aria-pressed'), 'false');
  await pressInShow(page, '#auto-half-walls');
  await settled(page);

  // narrow
  await page.setViewportSize({ width: 960, height: 800 });
  await frames(page);
  await page.click('#frame');
  await page.click('#split-fit');
  await settled(page);
  await shot(page, 'split-960-whole');
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** The camera keys move the pane used last (#851). */
async function keys(page: Page) {
  await page.goto(server.url + '?example=small-villa&view=plan');
  await built(page);
  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  await settled(page);
  const used = () => page.getAttribute('#work', 'data-keys');
  const cameras = async () => JSON.stringify([await planCamera(page), await camera3d(page)], (_, v) => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v);
  /** Which panes a key moves; a key that is held is let go once something has moved. */
  const moves = async (key: string) => {
    const plan = JSON.stringify(await planCamera(page)), three = JSON.stringify(await camera3d(page)), was = await cameras();
    await page.keyboard.down(key);
    for (let i = 0; i < 100 && await cameras() === was; i++) await frames(page);
    await page.keyboard.up(key);
    await frames(page);
    return [JSON.stringify(await planCamera(page)) !== plan ? 'plan' : '', JSON.stringify(await camera3d(page)) !== three ? '3d' : ''].join('');
  };
  const middle = async (sel: string) => { const b = await box(page, sel); return [b.x + b.width / 2, b.y + b.height / 2] as const; };

  // to begin with the plan, as when there is no other pane
  assert.equal(await used(), 'plan');
  for (const key of ['w', 'ArrowLeft', '+', '-']) assert.equal(await moves(key), 'plan', `${key} at first`);
  await shot(page, 'split-keys-plan');

  // scrolled over: the 3D pane, with Q and E too
  await page.mouse.move(...await middle('#split-3d'));
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(() => document.querySelector<HTMLElement>('#work')!.dataset.keys === '3d');
  await frames(page);
  for (const key of ['w', 'a', 's', 'd', 'q', 'e', 'ArrowUp', 'ArrowRight', '+', '-', 'Home', 'f']) assert.equal(await moves(key), '3d', `${key} after scrolling in 3D`);
  await shot(page, 'split-keys-3d');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, 'split-keys-3d-dark');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  // the plan's lists choose nothing; its zoom buttons and its drawing do
  await openShow(page);
  await closeShow(page);
  assert.equal(await used(), '3d', 'the Show list is not the plan');
  await page.click('#zoom-in');
  assert.equal(await used(), 'plan');
  assert.equal(await moves('d'), 'plan');
  await page.click('#split-zoom-in');
  assert.equal(await moves('d'), '3d', "the 3D pane's own buttons");

  // a selection made in 3D: the arrows nudge it and no camera moves; W A S D still move the pane
  const at = (await point3d(page, 'item'))!;
  await page.mouse.click(at.x, at.y);
  assert.equal((await selected(page))?.path, at.path);
  const before = await yaml(page), stood = await cameras();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((was) => (window as any).studio.ed.doc.toString() !== was, before);
  await built(page);
  assert.equal(await cameras(), stood, 'a nudge moves no camera');
  assert.equal(await moves('d'), '3d');
  await page.keyboard.press('ControlOrMeta+z');
  await built(page);
  assert.equal(await yaml(page), before, 'one undo takes the nudge back');
  assert.equal((await selected(page))?.path, at.path);
  await page.keyboard.press('Delete');
  await page.waitForFunction((was) => (window as any).studio.ed.doc.toString() !== was, before);
  await page.keyboard.press('ControlOrMeta+z');
  await built(page);
  await page.evaluate(() => (window as any).studio.ed.select(null));

  // the keyboard alone: Tab into a pane chooses it
  await page.locator('#viewport > canvas').focus();
  assert.equal(await used(), 'plan');
  await page.focus('#split-divider');
  assert.equal(await used(), 'plan', 'the divider is neither');
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement === (window as any).studio.split.view.renderer.domElement), 'Tab reaches the 3D pane');
  assert.equal(await moves('w'), '3d');
  await shot(page, 'split-keys-3d-focus');

  // the whole plot: no wall is lowered in the pane either (#845)
  assert.ok((await pane(page)).lowered > 0, 'on the floor they are');
  await page.evaluate(() => (window as any).studio.setSite());
  await built(page);
  await settled(page);
  assert.equal((await pane(page)).lowered, 0);
  await shot(page, 'split-site-whole');
  await page.evaluate(() => (window as any).studio.setFloor(0));

  // closed: the keys are the plan's again, also the next time
  await page.click('#split-view');
  assert.equal(await used(), null);
  const plan = await planCamera(page);
  await page.keyboard.down('w');
  await page.waitForFunction((z) => (window as any).studio.vp.ortho.position.z !== z, plan[2]!);
  await page.keyboard.up('w');
  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  assert.equal(await used(), 'plan');
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en' });
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Render asks for Home Assistant, which a test server has not got
  page.on('response', (r) => { const path = new URL(r.url()).pathname; if (r.status() >= 400 && !path.startsWith('/api/ha/')) errors.push(`${r.status()} ${path}`); });
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
  await page.goto(server.url + '?example=small-villa&view=plan');
  await built(page);
  assert.equal(await page.locator('#split-3d').count(), 0, 'closed: no 3D pane');
  assert.equal(await page.locator('canvas').count(), 1);

  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  await frames(page);
  assert.equal(await page.getAttribute('#split-view', 'aria-pressed'), 'true');
  assert.equal(await page.locator('#views [data-view].on').count(), 0, 'only Side by side is lit');
  let plan = await box(page, '#viewport'), pane = await box(page, '#split-3d');
  assert.ok(plan.x + plan.width <= pane.x && Math.abs(plan.width - pane.width) < 3, 'two equal panes');
  await shot(page, 'split-1440');

  // it draws only when something changed
  const drawn = () => page.evaluate(() => (window as any).studio.split.view.frames as number);
  await settled(page);                               // the walls in the camera's way are down (#780)
  const before = await drawn();
  await page.waitForTimeout(400);
  assert.equal(await drawn(), before, 'idle: nothing drawn');

  // cameras of their own
  let p3 = await camera3d(page), p2 = await planCamera(page);
  await page.mouse.move(plan.x + plan.width / 2, plan.y + plan.height / 2);
  await page.mouse.wheel(0, -200);
  await frames(page);
  assert.notDeepEqual(await planCamera(page), p2, 'the plan zoomed');
  assert.deepEqual(await camera3d(page), p3, '3D did not move');
  p2 = await planCamera(page);
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
  await page.mouse.wheel(0, -200);
  await page.mouse.down();
  await page.mouse.move(pane.x + pane.width / 2 + 80, pane.y + pane.height / 2 + 10, { steps: 5 });
  await page.mouse.up();
  await frames(page);
  assert.notDeepEqual(await camera3d(page), p3, '3D orbited');
  assert.deepEqual(await planCamera(page), p2, 'the plan did not move');
  assert.equal(await selected(page), null, 'an orbit drag is not a click');
  await page.click('#split-fit');
  await page.click('#frame');
  await frames(page);

  // select in the plan: outlined in both
  await frames(page);
  const plain = await outlined(page);
  const wall = (await planPoints(page, 'wall'))[0]!;
  await page.mouse.click(wall.x, wall.y);
  assert.equal((await selected(page))?.path, wall.path);
  await frames(page);
  assert.ok((await marked(page)).every((n) => n > 0), 'outlined in both panes');
  assert.ok(await outlined(page) > plain + 100, 'the wall is drawn outlined in 3D');
  await shot(page, 'split-1440-wall-selected');
  await page.keyboard.press('Escape');

  // select in 3D: the same selection, outlined in both
  for (const kind of ['item', 'wall']) {
    const at = (await point3d(page, kind))!;
    assert.ok(at, `something of kind ${kind} to click in 3D`);
    await page.mouse.click(at.x, at.y);
    assert.equal((await selected(page))?.path, at.path, `${kind} picked in 3D`);
    await frames(page);
    const m = await marked(page); assert.ok(m.every((n) => n > 0), `${kind} outlined in both panes: ${m} ${JSON.stringify(await selected(page))}`);
  }
  await shot(page, 'split-1440-selected-in-3d');

  // the pointer over something in 3D outlines it faintly in both
  await page.evaluate(() => (window as any).studio.ed.select(null));
  const over = (await point3d(page, 'item'))!;
  await page.mouse.move(over.x, over.y);
  await page.waitForFunction(() => { const { ed, vp, split } = (window as any).studio; return !!ed.hovered && !!vp.highlight.hovered && !!split.view.highlight.hovered; });

  // another tool: a click in 3D does nothing
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.keyboard.press('l');
  const house = await yaml(page), steps = await undos(page);
  const floorPoint = (await point3d(page, 'item'))!;
  await page.mouse.click(floorPoint.x, floorPoint.y);
  await page.mouse.click(floorPoint.x, floorPoint.y);
  await frames(page);
  assert.equal(await selected(page), null);
  assert.equal(await yaml(page), house);
  assert.equal(await undos(page), steps);
  await page.keyboard.press('v');

  // drag a wall in the plan: the 3D pane shows the draft before release
  const still = await walls3d(page);
  let dragged: { x: number; y: number; path: string; across: [number, number] } | null = null;
  for (const w of await planPoints(page, 'wall')) {
    await page.mouse.click(w.x, w.y);
    if ((await selected(page))?.path !== w.path) continue;
    await dragStart(page, w, w.across[0] * 14, w.across[1] * 14);
    const moved = await page.waitForFunction((was) => (window as any).studio.ed.drawnHouse !== was, null, { timeout: 1500 }).then(() => true, () => false);
    if (moved && await page.evaluate(() => !!(window as any).studio.ed.trial)) { dragged = w; break; }
    await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  assert.ok(dragged, 'a wall that can be dragged');
  await page.waitForFunction(() => !(window as any).studio.ed.building);
  await frames(page);
  assert.notEqual(await walls3d(page), still, 'the 3D walls follow while the button is down');
  assert.equal(await yaml(page), house, 'nothing written before release');
  assert.equal(await undos(page), steps);
  await shot(page, 'split-1440-wall-drag');
  await page.mouse.up();
  await built(page);
  await frames(page);
  assert.notEqual(await yaml(page), house);
  assert.equal(await undos(page), steps + 1, 'one undo step');
  assert.notEqual(await walls3d(page), still);
  await page.keyboard.press('ControlOrMeta+z');
  await built(page);
  await frames(page);
  assert.equal(await yaml(page), house, 'one undo takes it back');
  assert.equal(await walls3d(page), still, 'and 3D with it');

  // Escape during a drag puts 3D back
  await page.mouse.click(dragged.x, dragged.y);
  await dragStart(page, dragged, dragged.across[0] * 14, dragged.across[1] * 14);
  await page.waitForFunction(() => !!(window as any).studio.ed.trial && !(window as any).studio.ed.building);
  await frames(page);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await built(page);
  await frames(page);
  assert.equal(await walls3d(page), still, 'dropped drag: 3D as it was');

  // furniture: the 3D copy moves with it
  const item = (await planPoints(page, 'item'))[0]!;
  await page.mouse.click(item.x, item.y);
  const where = () => page.evaluate(() => {
    const { ed, split } = (window as any).studio;
    let at: number[] | null = null;
    split.view.model.traverse((o: any) => { if (!at && o.userData.uid === ed.selection.uid) at = o.position.toArray(); });
    return at as number[] | null;
  });
  const was = (await where())!;
  await dragStart(page, item, 45, 20);
  await page.waitForTimeout(100);
  const during = (await where())!;
  assert.ok(Math.hypot(during[0]! - was[0]!, during[1]! - was[1]!) > 0.05, 'the furniture moves in 3D while dragged');
  assert.equal(await yaml(page), house);
  await page.mouse.up();
  await built(page);
  assert.equal(await undos(page), steps + 1);
  await page.keyboard.press('ControlOrMeta+z');
  await built(page);
  await frames(page);
  assert.deepEqual(await where(), was);

  // a door or window slides: its 3D copy follows
  const openings = await planPoints(page, 'opening');
  let slid = false;
  for (const o of openings) {
    await page.keyboard.press('Escape');
    await page.mouse.click(o.x, o.y);
    if ((await selected(page))?.path !== o.path) continue;
    const sum = () => page.evaluate(() => {
      let n = 0;
      (window as any).studio.split.view.model.traverse((m: any) => {
        if (!m.isMesh || !m.visible) return;
        const a = m.geometry.attributes.position.array;
        for (let i = 0; i < a.length; i += 3) n += a[i] * 3 + a[i + 1] * 7;
        n += m.position.x * 3 + m.position.y * 7;
      });
      return Math.round(n * 10);
    });
    const at = await sum();
    await dragStart(page, o, o.across[0] * 30, o.across[1] * 30);
    const trial = await page.waitForFunction(() => !!(window as any).studio.ed.trial && !(window as any).studio.ed.building, null, { timeout: 2000 }).then(() => true, () => false);
    await frames(page);
    const now = await sum();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await built(page);
    if (!trial) continue;
    assert.notEqual(now, at, 'the opening moves in 3D while dragged');
    slid = true;
    break;
  }
  assert.ok(slid, 'a door or window that can be slid');
  await page.keyboard.press('Escape');

  // hidden layers, floors, the site and the roof
  const furniture = () => page.evaluate(() => {
    let n = 0;
    (window as any).studio.split.view.model.traverseVisible((o: any) => { if (o.userData.role === 'furniture') n++; });
    return n;
  });
  const some = await furniture();
  assert.ok(some > 0);
  const layers = (on: boolean, names: string[]) => page.evaluate(([on, names]) => { const { vp } = (window as any).studio; for (const n of names as string[]) vp.setLayerVisible(n, on); vp.onLayers(); }, [on, names] as const);
  await layers(false, ['items']);
  await frames(page);
  assert.ok(await furniture() < some, 'the hidden layer is gone in 3D too');
  await layers(false, ['devices']);          // what is left of the furniture are devices (a TV, an appliance)
  await frames(page);
  assert.equal(await furniture(), 0);
  await layers(true, ['items', 'devices']);
  await frames(page);
  assert.equal(await furniture(), some);
  const height = (await camera3d(page))[4]!;
  await page.keyboard.press('PageUp');
  await frames(page);
  assert.ok((await camera3d(page))[4]! > height + 1, '3D follows the floor up');
  await page.keyboard.press('PageDown');
  await frames(page);
  assert.ok(Math.abs((await camera3d(page))[4]! - height) < 0.01);
  for (const level of ['setSite', 'setRoof']) {
    await page.evaluate((level) => level === 'setSite' ? (window as any).studio.setSite() : (document.querySelector('#floors [data-roof]') as HTMLElement | null)?.click(), level);
    await built(page);
    await frames(page);
    assert.equal(await page.locator('#split-3d').count(), 1);
    await shot(page, 'split-1440-' + level.slice(3).toLowerCase());
  }
  await page.evaluate(() => (window as any).studio.setFloor(0));
  await frames(page);

  // the divider: mouse, then keys; the plan's camera does not pan with the arrows
  const d = await box(page, '#split-divider');
  await page.mouse.move(d.x + d.width / 2, d.y + 200);
  await page.mouse.down();
  await page.mouse.move(d.x + 150, d.y + 200, { steps: 4 });
  await page.mouse.up();
  await frames(page);
  assert.ok((await box(page, '#viewport')).width > plan.width + 100, 'dragged wider');
  const share = async () => Number(await page.getAttribute('#split-divider', 'aria-valuenow'));
  const at = await share();
  p2 = await planCamera(page);
  await page.focus('#split-divider');
  await page.keyboard.press('Shift+ArrowLeft');
  assert.equal(await share(), at - 10);
  await page.keyboard.press('ArrowRight');
  assert.equal(await share(), at - 8);
  await frames(page);
  assert.deepEqual((await planCamera(page)).slice(0, 6), p2.slice(0, 6), 'the arrows did not pan the plan');
  const kept = await share();

  // a narrow window collapses to the plan; selection, tool and a drag under way survive
  await page.mouse.click((await planPoints(page, 'wall'))[0]!.x, (await planPoints(page, 'wall'))[0]!.y);
  const chosen = await selected(page);
  assert.ok(chosen);
  await page.setViewportSize({ width: 1000, height: 800 });
  await frames(page);
  await page.click('#frame');
  await shot(page, 'split-1000');
  const covers = await page.evaluate(() => {
    const [a, b] = ['views', 'floors'].map((id) => document.getElementById(id)!.getBoundingClientRect());
    return a!.left < b!.right && b!.left < a!.right && a!.top < b!.bottom && b!.top < a!.bottom;
  });
  assert.equal(covers, false, 'the floor list and the view switcher do not cover each other');
  assert.equal(await page.locator('#split-3d').count(), 1, '1000 px keeps the split');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => !(window as any).studio.split.view);
  await frames(page);
  assert.equal(await page.locator('#split-3d').count(), 0);
  assert.ok(await page.locator('#split-view').isHidden(), 'not offered on a phone');
  assert.deepEqual(await selected(page), chosen);
  assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'plan');
  await shot(page, 'split-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  assert.equal(await share(), kept);
  assert.deepEqual(await selected(page), chosen);
  await page.click('#frame');
  await frames(page);
  const again = (await planPoints(page, 'wall')).find((w) => w.path === dragged!.path) ?? (await planPoints(page, 'wall'))[0]!;
  await page.mouse.click(again.x, again.y);
  await dragStart(page, again, again.across[0] * 14, again.across[1] * 14);
  await page.waitForFunction(() => !!(window as any).studio.ed.trial);
  await page.setViewportSize({ width: 850, height: 900 });
  await page.waitForFunction(() => !(window as any).studio.split.view);
  assert.ok(await page.evaluate(() => !!(window as any).studio.ed.trial), 'the draft is still there');
  assert.equal(await yaml(page), house);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  await built(page);

  // Render covers both panes and gives them back
  await page.click('#render-button');
  await page.waitForFunction(() => !(window as any).studio.split.view);
  assert.equal(await page.locator('#split-3d').count(), 0);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  assert.equal(await page.locator('#views [data-view].on').count(), 0);

  // closing frees the 3D pane's renderer; opening and closing again and rebuilds do not pile up
  const memory = () => page.evaluate(() => { const { vp, split } = (window as any).studio; return [vp.renderer.info.memory.geometries, split.view?.renderer.info.memory.geometries ?? 0]; });
  const nudge = async () => {
    const w = (await planPoints(page, 'wall')).find((p) => p.path === dragged!.path)!;
    await page.mouse.click(w.x, w.y);
    await dragStart(page, w, w.across[0] * 14, w.across[1] * 14);
    await page.mouse.up();
    await built(page);
    await page.keyboard.press('ControlOrMeta+z');
    await built(page);
    await frames(page);
  };
  await page.keyboard.press('Escape');
  await page.click('#frame');
  await frames(page);
  await nudge();
  const [, held] = await memory();
  for (let i = 0; i < 3; i++) await nudge();
  assert.ok((await memory())[1]! <= held! * 1.1 + 5, `the 3D pane keeps no old geometry (${held} then ${(await memory())[1]})`);
  await page.evaluate(() => { const s = (window as any).studio; s.old = s.split.view.renderer; });
  await page.click('#split-view');
  await frames(page);
  assert.equal(await page.evaluate(() => (window as any).studio.old.getContext().isContextLost()), true, 'the renderer is released');
  assert.equal(await page.locator('canvas').count(), 1);
  assert.equal(await page.locator('#split-divider, #split-3d').count(), 0);
  assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>('#work')!.getAttribute('style') || ''), '');
  assert.equal(await page.locator('#views [data-view="plan"].on').count(), 1);

  // 3D or Plan leave the split, and a reload keeps the divider
  await page.click('#split-view');
  await page.click('#views [data-view="floor"]');
  await frames(page);
  assert.equal(await page.locator('#split-3d').count(), 0);
  assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'floor');
  await page.click('#split-view');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'plan');
  await page.keyboard.press('3');
  assert.equal(await page.locator('#split-3d').count(), 0);
  await page.goto(server.url + '?example=small-villa');
  await built(page);
  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  assert.equal(await share(), kept, 'the divider is remembered');

  await walls(page);
  await keys(page);

  assert.deepEqual(errors, []);
  console.log('split: ok');
} finally {
  await browser.close();
  server.stop(true);
}
