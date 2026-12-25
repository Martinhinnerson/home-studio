// #219: bun test/browser/touch-layout.ts (installed Chrome or CHROME_PATH). Inspect, measure, place a motion sensor
// and review a proposal on a phone, a tablet (both ways) and a desktop, with simulated finger and pen pointers: the
// phone's sheet and the view above it, pen beside finger and palm, option bar height and 40 px targets. A made-up
// house, no Home Assistant and no AI. Screenshots go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'touch-layout-'));
mkdirSync(shots, { recursive: true });
const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'proposal-review-page.ts')], format: 'iife', target: 'browser' });
assert(built.success, String(built.logs));
const script = await built.outputs[0]!.text();
const house = mkdtempSync(join(tmpdir(), 'touch-layout-house-'));
writeFileSync(join(house, 'house.yaml'), readFileSync(join(root, 'test/fixtures/editor/house.yaml'), 'utf8'));
const server = serveEditor(() => new Map([['workshop', house]]), 0, true);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

type Pt = { x: number; y: number };
async function open(width: number, height: number, touch: boolean) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  const page = await context.newPage();
  // no draft from the page before: its offer comes or not depending on how busy the computer is, and moves the view down
  await page.addInitScript(() => { indexedDB.deleteDatabase('home-studio'); });
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  const go = async (tool = 'select') => {
    await page.goto(`${server.url}?example=workshop&view=plan&tool=${tool}`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready && document.querySelector('#plan-paper [data-room-index]'));
  };
  /** Client coordinates of a house point on the floor looked at. */
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x!, y!, vp.floorZ()]);
    return { x: r.left + u, y: r.top + v };
  }, [x, y]);
  const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: (Pt & { id: number })[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const tap = async (p: Pt) => { if (touch) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y); };
  const pen = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', p: Pt) =>
    cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen' });
  const penTap = async (p: Pt) => { await pen('mousePressed', p); await pen('mouseReleased', p); };
  const drag = async (from: Pt, to: Pt, by: 'finger' | 'pen') => {
    const step = (i: number) => ({ x: from.x + (to.x - from.x) * i / 5, y: from.y + (to.y - from.y) * i / 5, id: 0 });
    if (by === 'finger') await finger('touchStart', step(0)); else await pen('mousePressed', from);
    for (let i = 1; i <= 5; i++) if (by === 'finger') await finger('touchMove', step(i)); else await pen('mouseMoved', step(i));
    if (by === 'finger') await finger('touchEnd'); else await pen('mouseReleased', to);
  };
  const file = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const target = () => page.evaluate(() => (window as any).studio.vp.controls.target.toArray() as number[]);
  const shot = (name: string) => page.screenshot({ path: join(shots, `${width}x${height}-${name}.png`) });
  return { context, page, go, at, finger, tap, pen, penTap, drag, file, target, shot };
}

/** The shown controls matched by `selector` that are under 40 px either way. */
const small = (page: Page, selector: string) => page.evaluate((selector) => [...document.querySelectorAll(selector)].flatMap((e) => {
  const r = e.getBoundingClientRect();
  return r.width && r.height && (r.width < 39.5 || r.height < 39.5) ? [`${e.id || e.textContent!.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`] : [];
}), selector);
const frames = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const TARGETS = '#undo, #redo, #chat-button, #tools button, #views button, #nav button, #panel-tabs button, #context-bar button, #sheet-handle';

/** The cabinet's screen box, and where the sheet or option bar over it begins. */
const cabinet = (page: Page) => page.evaluate(() => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect();
  const ys = [[2.5, 1.7], [3.5, 1.7], [3.5, 2.3], [2.5, 2.3]].map(([x, y]) => r.top + vp.toScreen([x, y, vp.floorZ()])[1]);
  const tops = ['#panel', '#chat', '#sheet-handle', '#context-bar'].flatMap((s) => {
    const b = document.querySelector(s)?.getBoundingClientRect();
    return b?.height ? [b.top] : [];
  });
  return { top: Math.min(...ys), bottom: Math.max(...ys), cover: Math.min(r.bottom, ...tops) };
});
const sheetTop = (page: Page, el = '#panel') => page.evaluate((el) => document.querySelector(el)!.getBoundingClientRect().top, el);

/** Measure two points, place a motion sensor, then review a proposal: the same at every size. */
async function activities(v: Awaited<ReturnType<typeof open>>, touch: boolean): Promise<void> {
  const { page, go, at, tap, file, shot } = v;
  await go('measure');
  const before = await file();
  await tap(await at(1, 1));
  await tap(await at(3, 1));
  await page.locator('#viewport').getByText('2.000 m').first().waitFor();
  assert.equal(await file(), before, 'measuring writes nothing');
  if (touch) assert.deepEqual(await small(page, TARGETS), []);
  await shot('measure');

  await go('devices');
  await page.locator('#tool-options select').first().selectOption('motion');
  await tap(await at(1.5, 3));
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].motion?.length === 1);
  if (touch) assert.deepEqual(await small(page, TARGETS + ', #context-bar select'), []);
  await shot('motion');
}

async function review(v: Awaited<ReturnType<typeof open>>, width: number, touch: boolean): Promise<void> {
  const { page, go, shot } = v;
  await go();
  await page.click('#chat-button');
  await page.waitForSelector('#chat .chat-head');
  await page.addScriptTag({ content: script });
  await page.evaluate(() => {
    const w = window as any, ed = w.studio.ed, text = ed.doc.toString();
    const p = w.review.createProposal(text, w.review.revisionOf(text), w.review.parseProposalInput({ title: 'Move the cabinet', reason: 'More room by the wall.', by: 'agent',
      groups: [{ id: 'cabinet', title: 'Move the cabinet', ops: [{ op: 'move', id: 'cabinet', at: [4, 2] }] }] }), { id: 'trial', house: 'house.yaml', created: '2026-12-23T00:00:00.000Z' });
    const log = document.querySelector<HTMLElement>('#chat .chat-log')!;
    log.hidden = false;
    log.append(w.review.proposalCard(ed, p));
  });
  const card = page.locator('.proposal-card');
  await card.locator('.pr-link').first().scrollIntoViewIfNeeded();
  if (touch) assert.deepEqual(await small(page, '.proposal-card .pr-actions button, .proposal-card button.pr-link'), []);
  await card.locator('.pr-link').first().click();
  await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'cabinet');
  await frames(page);
  if (width <= 820) {
    // the view moves in a frame of its own, later on a busy computer
    let c = await cabinet(page);
    for (const until = Date.now() + 10000; c.bottom > c.cover + 1 && Date.now() < until; c = await cabinet(page)) await page.waitForTimeout(50);
    assert.ok(c.bottom <= c.cover + 1, `the proposal's cabinet shows above the chat: ${JSON.stringify(c)}`);
  }
  await shot('proposal');
  await card.locator('.pr-accept').scrollIntoViewIfNeeded();
  await card.locator('.pr-accept').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].at[0] === 4);
}

try {
  { // phone
    const v = await open(390, 844, true);
    const { page, go, at, tap, drag, target, shot } = v;
    await go();
    const handle = page.locator('#sheet-handle');
    await handle.waitFor();
    const smallTop = await sheetTop(page);
    const canvas = await page.locator('#viewport').boundingBox();
    // the cabinet low in the view, where a taller sheet would hide it
    await page.evaluate(() => (window as any).studio.vp.panBy(0, 1.6));
    await frames(page);
    await tap(await at(3, 2));
    await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'cabinet');
    await frames(page);
    let c = await cabinet(page);
    assert.ok(c.bottom <= c.cover + 1, `selecting keeps it above the option bar: ${JSON.stringify(c)}`);
    assert.deepEqual(await small(page, TARGETS), []);
    await shot('inspect-small');

    await handle.tap();
    await page.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === 'half');
    await frames(page);
    assert.ok(await sheetTop(page) < smallTop - 100, 'half is taller');
    assert.deepEqual(await page.locator('#viewport').boundingBox(), canvas, 'the view keeps its size; the sheet grows over it');
    c = await cabinet(page);
    assert.ok(c.bottom <= c.cover + 1, `half: the cabinet moved up above the sheet: ${JSON.stringify(c)}`);
    assert.deepEqual(await page.evaluate(() => ['#display-options', '#floor-chip', '#nav'].map((q) => getComputedStyle(document.querySelector(q)!).visibility)), ['hidden', 'hidden', 'visible'], 'a raised sheet leaves the view to the drawing');
    await shot('inspect-half');

    // remembered across a reload
    await go();
    await page.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === 'half');

    // by drag: up to full, down to small
    const grip = async () => { const b = (await handle.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    await drag(await grip(), { x: 195, y: 60 }, 'finger');
    await page.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === 'full');
    await shot('inspect-full');
    const top = await page.evaluate(() => {
      const box = (q: string) => { const r = document.querySelector(q)!.getBoundingClientRect(); return [r.top, r.bottom]; };
      return { bar: box('#toolbar')[1]!, handle: box('#sheet-handle')[0]!, sheet: box('#panel'), main: box('main'), tools: box('#tools') };
    });
    assert(top.handle >= top.bar - 0.5, `the handle of a full sheet covers no top bar button: ${JSON.stringify(top)}`);
    await drag(await grip(), { x: 195, y: 800 }, 'finger');
    await page.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === 'small');
    assert.ok(Math.abs(await sheetTop(page) - smallTop) < 1);

    // panned out of sight, then the sheet grows: left where it was put
    await tap(await at(3, 2));
    await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'cabinet');
    await page.evaluate(() => (window as any).studio.vp.panBy(0, 7));
    await frames(page);
    const away = await target();
    await handle.tap();
    await page.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === 'half');
    await frames(page);
    assert.deepEqual(await target(), away, 'a thing panned away is not brought back');
    await handle.press('ArrowDown');
    await page.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === 'small');

    // the options take a third of the view at most
    await go('devices');
    const h = await page.evaluate(() => [document.querySelector<HTMLElement>('#context-bar')!.offsetHeight, document.querySelector<HTMLElement>('#viewport')!.offsetHeight]);
    assert.ok(h[0]! <= h[1]! / 3 + 1, `options ${h[0]} of ${h[1]}`);

    await activities(v, true);
    await review(v, 390, true);
    await v.context.close();
    console.log('phone: ok');
  }
  for (const [width, height] of [[820, 1180], [1180, 820]] as const) {
    const v = await open(width, height, true);
    const { page, go, at, finger, tap, pen, penTap, drag, file, target, shot } = v;
    await go();
    assert.equal(await page.locator('#sheet-handle').isVisible(), width <= 820);
    await tap(await at(3, 2));
    await page.locator('#panel-body').getByText('Cabinet').first().waitFor();
    assert.deepEqual(await small(page, TARGETS), []);
    await shot('inspect');
    await activities(v, true);
    await review(v, width, true);

    // a palm that lands before the pen, and one that lands while it is down, neither draw nor move the view
    await go('measure');
    const palm = { ...(await at(4.5, 3)), id: 3 };
    const view = await target();
    await finger('touchStart', palm);
    await penTap(await at(1, 1));
    await finger('touchMove', { ...palm, x: palm.x + 60 });
    await finger('touchEnd');
    await pen('mousePressed', await at(3, 1));
    await finger('touchStart', palm);
    await finger('touchMove', { ...palm, x: palm.x - 60 });
    await finger('touchEnd');
    await pen('mouseReleased', await at(3, 1));
    await page.locator('#viewport').getByText('2.000 m').first().waitFor();
    assert.deepEqual(await target(), view, 'the palm moved nothing');

    // after the pen a finger moves the view and draws nothing; two fingers zoom
    await go('walls');
    await penTap(await at(1, 1));
    const drawing = await file();
    await tap(await at(3, 1));
    assert.equal(await file(), drawing, 'no wall from a finger');
    const from = await at(2, 3), moved = await target();
    await drag(from, { x: from.x + 70, y: from.y }, 'finger');
    assert.notDeepEqual(await target(), moved, 'one finger pans');
    const zoom = () => page.evaluate(() => (window as any).studio.vp.camera.zoom as number);
    const z = await zoom(), a = { ...(await at(2, 2)), id: 0 }, b = { ...(await at(4, 2)), id: 1 };
    await finger('touchStart', a, b);
    await finger('touchMove', { ...a, x: a.x - 40 }, { ...b, x: b.x + 40 });
    await finger('touchEnd');
    assert.ok(await zoom() > z, 'two fingers zoom');
    await penTap(await at(3, 1));
    await page.waitForFunction((was) => (window as any).studio.ed.doc.toString() !== was, drawing);

    // with Select the pen drags the selected thing, a finger only picks it
    await go();
    await penTap(await at(5, 3.5));
    const start = await file(), p = await at(3, 2), to = await at(4, 2);
    await tap(p);
    await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'cabinet');
    await drag(p, to, 'finger');
    assert.equal(await file(), start, 'a finger drag moves nothing after the pen');
    await frames(page);                                  // the finger moved the view: the places again
    await penTap(await at(3, 2));
    await drag(await at(3, 2), await at(4, 2), 'pen');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].at[0] !== 3);
    await shot('pen');
    await v.context.close();
    console.log(`tablet ${width}x${height}: ok`);
  }
  { // desktop: as before
    const v = await open(1440, 900, false);
    const { page, go, at, tap, shot } = v;
    await go();
    assert.equal(await page.locator('#sheet-handle').isVisible(), false);
    assert.equal((await page.locator('#undo').boundingBox())!.height, 32, 'mouse sizes stay');
    await tap(await at(3, 2));
    await page.locator('#panel-body').getByText('Cabinet').first().waitFor();
    await shot('inspect');
    await activities(v, false);
    await review(v, 1440, false);
    await v.context.close();
    console.log('desktop: ok');
  }
  assert.deepEqual(errors, []);
  console.log('touch-layout: ok; screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true);
}
