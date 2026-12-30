// #219: bun test/browser/touch-layout.ts (installed Chrome or CHROME_PATH). Inspect, measure, place a motion sensor
// and review a proposal on a phone, a tablet (both ways) and a desktop, with simulated finger and pen pointers: the
// phone's sheet and the view above it, pen beside finger and palm, option bar height and 40 px targets. A made-up
// house, no Home Assistant and no AI. Screenshots go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';
import { closeShow, openShow } from './show-open.ts';

deadline(300000);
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
async function open(width: number, height: number, touch: boolean, language = 'en') {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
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

const sizeOfSheet = (page: Page, size: string) => page.waitForFunction((size) => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === size, size);
const FLOATING = ['views', 'floor-chip', 'context-bar', 'display-options', 'show-list', 'nav', 'floors', 'object-states', 'sheet-handle'];
/** The floating controls over the plan: none covers another or a size label of the selection; returns the share of the plan they take. */
async function covered(page: Page, what: string): Promise<number> {
  await frames(page);
  const { plan, boxes, labels } = await page.evaluate((ids) => {
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    const view = box(document.querySelector('#viewport')!), sheet = box(document.querySelector('#panel')!);
    return {
      plan: { ...view, bottom: Math.min(view.bottom, sheet.top) },
      boxes: ids.map((id) => document.getElementById(id)).filter((e) => e && e.checkVisibility({ visibilityProperty: true })).map((e) => ({ id: e!.id, ...box(e!) })),
      labels: [...document.querySelectorAll('#viewport .dim.size')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => ({ id: `label ${e.textContent}`, ...box(e) })),
    };
  }, FLOATING);
  const meet = (a: typeof plan, b: typeof plan) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.left >= -0.5 && a.right <= page.viewportSize()!.width + 0.5, `${what}: #${a.id} is on the screen: ${JSON.stringify(a)}`);
    for (const b of [...boxes.slice(i + 1), ...(a.id === 'show-list' ? [] : labels)])          // a list the person opened may lie over the drawing
      assert.ok(!meet(a, b), `${what}: #${a.id} covers ${b.id}: ${JSON.stringify({ a, b })}`);
  }
  const area = (r: typeof plan) => Math.max(0, Math.min(r.right, plan.right) - Math.max(r.left, plan.left)) * Math.max(0, Math.min(r.bottom, plan.bottom) - Math.max(r.top, plan.top));
  return boxes.reduce((sum, b) => sum + area(b), 0) / area(plan);
}
/** Every button of the top bar on screen, also with unsaved changes and the development server's Tasks and Chat. */
async function barFits(page: Page, what: string): Promise<void> {
  await page.evaluate(() => {
    for (const id of ['tasks-button', 'chat-button']) document.getElementById(id)!.hidden = false;
    const tasks = document.getElementById('tasks-button')!;
    if (!tasks.querySelector('.task-count')) tasks.append(Object.assign(document.createElement('span'), { className: 'task-count', textContent: '156' }));
  });
  const { right, scroll, bar, save } = await page.evaluate(() => ({
    right: Math.max(...[...document.querySelectorAll('#toolbar button')].filter((b) => !b.closest('.menu') && b.checkVisibility()).map((b) => b.getBoundingClientRect().right)),
    scroll: document.querySelector('#toolbar')!.scrollWidth, bar: document.querySelector('#toolbar')!.clientWidth,
    save: document.querySelector('#save')!.checkVisibility(),
  }));
  const width = page.viewportSize()!.width;
  assert.ok(right <= width + 0.5 && scroll <= bar, `${what}: the top bar fits ${width} px: rightmost ${right}, content ${scroll} of ${bar}`);
  assert.ok(save, `${what}: Save is there with unsaved changes`);
}

/** By hand on a phone (#577): draw a wall, place a sofa, move it, set its width, change floor. */
async function byHand(width: number, height: number, language: string): Promise<void> {
  const v = await open(width, height, true, language);
  const { page, go, at, tap, drag, shot } = v;
  const what = `${width}x${height} ${language}`;
  const tool = (name: string) => page.locator(`#tools [data-tool=${name}]`).tap();
  const sheetHeightNow = () => page.evaluate(() => document.querySelector('#panel')!.getBoundingClientRect().height);
  const walls = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls.length as number);
  const sofa = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.find((f: any) => f.type === 'sofa') as { at: number[]; size?: number[] } | undefined);
  await go();
  await sizeOfSheet(page, 'small');
  assert.ok(await sheetHeightNow() <= 70, `${what}: the lowest sheet is one line: ${await sheetHeightNow()}`);
  assert.ok(await covered(page, `${what} idle`) < 0.25);
  const clipped = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tools > button .txt')].filter((s) => {
    const b = s.closest('button')!.getBoundingClientRect(), r = s.getBoundingClientRect();
    return r.width && (s.scrollWidth > s.clientWidth + 1 || r.left < b.left - 0.5 || r.right > b.right + 0.5);
  }).map((s) => s.textContent));
  assert.deepEqual(await clipped(), [], `${what}: tool names are whole`);
  await shot(`${language}-idle`);
  await tool('select');
  await page.locator('#tools-more').tap();
  assert.equal(await page.locator('#extra-tools kbd:visible, #extra-tools .k:visible').count(), 0, `${what}: no shortcut letters on touch`);
  await page.locator('#tools-more').tap();

  // a raised sheet stays until the next tool is chosen
  await page.locator('#sheet-handle').tap();
  await sizeOfSheet(page, 'half');
  await tool('walls');
  await sizeOfSheet(page, 'small');
  await page.locator('#sheet-handle').tap();
  await sizeOfSheet(page, 'half');
  await tool('walls');                                  // the same button again is a choice too
  await sizeOfSheet(page, 'small');
  const before = await walls();
  await tap(await at(0, 2.5));
  await tap(await at(1.5, 2.5));
  await page.waitForFunction((n) => (window as any).studio.ed.raw.floors[0].walls.length > n, before);
  assert.ok(await covered(page, `${what} walls`) < 0.3);
  await shot(`${language}-walls`);
  await page.locator('#drawing-guide button:visible').first().tap();                  // Finish
  await page.locator('#bar-more').tap();
  assert.ok(await page.locator('#context-bar').evaluate((e) => e.classList.contains('all')));
  assert.deepEqual(await small(page, '#context-bar button, #context-bar select, #context-bar input[type=number]'), []);
  const opened = await page.locator('#context-bar').evaluate((e) => ({ height: e.clientHeight, content: e.scrollHeight, chips: [...e.querySelectorAll('.seg.chips button')].map((b) => [b.scrollWidth, b.clientWidth]) }));
  assert.ok(opened.height > 120, `${what}: all options opens the bar: ${JSON.stringify(opened)}`);
  assert.deepEqual(opened.chips.filter(([content, width]) => content! > width! + 1), [], `${what}: no chip is squeezed`);
  await shot(`${language}-walls-all`);
  await page.locator('#bar-more').tap();

  // furniture: the library opens at half, picking drops it
  await tool('furniture');
  await sizeOfSheet(page, 'half');
  await shot(`${language}-furniture`);
  await page.locator('#panel-body [data-place=sofa]').first().tap();
  await sizeOfSheet(page, 'small');
  await tap(await at(1.6, 0.8));
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture.some((f: any) => f.type === 'sofa'));
  await tool('select');
  await page.evaluate(() => (window as any).studio.ed.select(null));
  // the view may still be gliding after the sheet changed height: tap where the sofa is once it stands still
  const spot = async () => at(...((await sofa())!.at.slice(0, 2) as [number, number]));
  let there = await spot();
  for (let i = 0, still = 0; i < 100 && still < 3; i++) {
    await page.waitForTimeout(100);
    const now = await spot();
    still = Math.abs(now.x - there.x) + Math.abs(now.y - there.y) < 0.5 ? still + 1 : 0;
    there = now;
  }
  await tap(there);
  await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'item');
  await page.locator('#sheet-line').waitFor();
  assert.ok((await page.locator('#sheet-line').textContent())!.length > 3, `${what}: the low sheet names the selection`);
  const share = await covered(page, `${what} selected`);
  assert.ok(share < 0.25, `${what}: the controls take ${share} of the plan`);
  await shot(`${language}-selected`);
  const was = (await sofa())!.at;
  await drag(await at(was[0]!, was[1]!), await at(was[0]! + 2, was[1]!), 'finger');
  await page.waitForFunction((x) => (window as any).studio.ed.raw.floors[0].furniture.find((f: any) => f.type === 'sofa').at[0] > x + 1, was[0]!);

  // its width, in the sheet
  await page.locator('#sheet-line').tap();
  await sizeOfSheet(page, 'half');
  const field = page.locator('#panel-body input[aria-label$=" w"], #panel-body input[aria-label*=" w ("]').first();
  await field.scrollIntoViewIfNeeded();
  await field.tap();
  await field.fill('1.8');
  await field.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture.find((f: any) => f.type === 'sofa').size?.[0] === 1.8);
  await shot(`${language}-width`);

  // what is shown, behind Show
  await page.locator('#sheet-handle').press('ArrowDown');
  await sizeOfSheet(page, 'small');
  await openShow(page);
  assert.ok(await page.locator('#grid-visible').isVisible());
  assert.deepEqual(await small(page, '#display-options button, #show-list .row > button, #show-list summary, #show-foot button, #nav button, #floor-chip button, #views button'), []);
  await covered(page, `${what} view options`);
  await shot(`${language}-view-options`);
  await closeShow(page);

  // another floor, from the chip in the head
  await page.locator('#floor-current').tap();
  await shot(`${language}-floors`);
  await page.locator('#floors button', { hasText: 'upper' }).tap();
  await page.waitForFunction(() => (window as any).studio.vp.floor === 1);

  // Paint: its colours are in the sheet, which opens low and stays so when one is picked (#1008; paint-panel.ts has the rest)
  await page.locator('#tools-more').tap();
  await tool('paint');
  await sizeOfSheet(page, 'half');
  await page.locator('#paint-options button[title*="#"]').first().tap();
  await sizeOfSheet(page, 'half');
  await covered(page, `${what} paint`);
  await shot(`${language}-paint`);
  await tool('select');

  // unsaved, with Tasks and Chat: the bar still fits
  await barFits(page, what);
  await shot(`${language}-unsaved`);
  await v.context.close();
  console.log(`${what} by hand: ok`);
}

/** The Site level's tool row on a phone (#702): wider than the screen at most with More held at its end and the
 *  edge that has more marked, names whole on one or two lines, every button a finger wide and reachable. */
async function siteRow(width: number, height: number, language: string): Promise<void> {
  const v = await open(width, height, true, language);
  const { page, go, shot } = v;
  const what = `${width}x${height} ${language} site row`;
  await go();
  await page.evaluate(() => document.querySelector<HTMLElement>('#floors [data-site]')!.click());
  await page.locator('#tools [data-tool=terrain]').waitFor();
  const row = () => page.evaluate(() => {
    const tools = document.querySelector<HTMLElement>('#tools')!, box = (e: Element) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
    const more = document.querySelector<HTMLElement>('#tools-more')!;
    return {
      over: tools.scrollWidth - tools.clientWidth, scroll: tools.scrollLeft, start: tools.hasAttribute('data-more-start'), end: tools.hasAttribute('data-more-end'),
      more: more.offsetParent || more.getBoundingClientRect().width ? box(more) : null,
      buttons: [...tools.querySelectorAll<HTMLElement>(':scope > button, :scope > #extra-tools > button')].filter((b) => b.getBoundingClientRect().width).map((b) => ({ id: b.dataset.tool ?? b.id, ...box(b) })),
      cut: [...tools.querySelectorAll<HTMLElement>('button .txt')].filter((s) => s.getBoundingClientRect().width && (s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().height > 30 || s.getBoundingClientRect().bottom > s.closest('button')!.getBoundingClientRect().bottom + 0.5)).map((s) => s.textContent),
    };
  });
  const first = await row();
  assert.deepEqual(first.buttons.filter((b) => b.width < 43.5 || b.height < 43.5), [], `${what}: 44 px targets`);
  assert.deepEqual(first.cut, [], `${what}: names are whole, two lines at most`);
  if (first.more) assert.ok(first.more.left >= 0 && first.more.right <= width + 0.5, `${what}: More is on screen: ${JSON.stringify(first.more)}`);
  assert.equal(first.end, first.over > 1, `${what}: the end that hides something is marked: ${JSON.stringify(first)}`);
  assert.equal(first.start, false, what);
  await shot(`${language}-site`);
  if (first.over > 1) {
    await page.evaluate(() => { document.querySelector('#tools')!.scrollLeft = 1000; });
    await page.waitForFunction(() => document.querySelector('#tools')!.hasAttribute('data-more-start') && !document.querySelector('#tools')!.hasAttribute('data-more-end'));
    await shot(`${language}-site-end`);
    await page.evaluate(() => { document.querySelector('#tools')!.scrollLeft = 0; });
    await page.waitForFunction(() => document.querySelector('#tools')!.hasAttribute('data-more-end'));
  }
  // a tool chosen while it is out of sight is brought into it
  await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=terrain]')!.click());
  await page.waitForFunction(() => {
    const b = document.querySelector('#tools [data-tool=terrain]')!.getBoundingClientRect(), more = document.querySelector('#tools-more')!.getBoundingClientRect();
    return b.left >= -0.5 && b.right <= (more.width ? more.left : innerWidth) + 0.5;
  });
  await shot(`${language}-site-terrain`);
  // each takes a finger: tapped where it stands (Playwright scrolls it into the row)
  for (const tool of ['select', 'building', 'paths', 'areas', 'fences', 'planting', 'parcel', 'terrain']) {
    await page.locator(`#tools [data-tool=${tool}]`).tap();
    await page.waitForFunction((tool) => document.querySelector('#tools [data-tool].on')?.getAttribute('data-tool') === tool, tool);
  }
  if (first.more) {
    await page.locator('#tools-more').tap();
    assert.deepEqual(await small(page, '#extra-tools button'), [], `${what}: behind More`);
    await shot(`${language}-site-more`);
    await page.locator('#tools [data-tool=measure]').tap();
  }
  await v.context.close();
  console.log(`${what}: ok`);
}

/** Home Assistant serves no api/features or api/examples: nothing asks for them (#577). */
async function hosted(): Promise<void> {
  const v = await open(390, 844, true);
  const asked: string[] = [];
  v.page.on('request', (r) => { if (/api\/(features|examples)/.test(r.url())) asked.push(r.url()); });
  await v.page.goto(`${server.url}?host=ha`);
  await v.page.waitForFunction(() => (window as any).studio);
  await v.page.waitForLoadState('networkidle');
  await v.page.locator('#tools [data-tool=select]').waitFor();
  assert.deepEqual(asked, []);
  await v.context.close();
  console.log('host=ha: ok');
}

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

/** The cut floor's box on screen, and the part of the view above the sheet. */
const framed = (page: Page) => page.evaluate(() => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), b = vp.modelBox(true), z0 = vp.floorZ();
  const z1 = z0 + (vp.mode === 'plan' ? 0 : vp.floors[vp.floor].cut);      // as it is drawn: the walls cut
  const pts = [b.min.x, b.max.x].flatMap((x) => [b.min.y, b.max.y].flatMap((y) => [z0, z1].map((z) => vp.toScreen([x, y, z]) as [number, number])));
  const xs = pts.map((p) => r.left + p[0]), ys = pts.map((p) => r.top + p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys),
    view: { left: r.left, right: r.right, top: r.top, bottom: Math.min(r.bottom, document.querySelector('#panel')!.getBoundingClientRect().top) } };
});
async function inSight(page: Page, what: string): Promise<void> {
  await frames(page);
  const f = await framed(page), v = f.view, height = v.bottom - v.top;
  assert.ok(f.left >= v.left - 1 && f.right <= v.right + 1 && f.top >= v.top - 1 && f.bottom <= v.bottom + 1, `${what}: the house is all above the sheet: ${JSON.stringify(f)}`);
  assert.ok(Math.abs((f.top + f.bottom) / 2 - (v.top + v.bottom) / 2) < height * 0.2, `${what}: in the middle of what is seen: ${JSON.stringify(f)}`);
  assert.ok((f.right - f.left) > (v.right - v.left) * 0.4 || (f.bottom - f.top) > height * 0.4, `${what}: and not small: ${JSON.stringify(f)}`);
}

/** With the sheet raised, going to 3D and Fit frame the house in the part of the view still seen (#942). */
async function framing(): Promise<void> {
  const v = await open(390, 844, true);
  const { page, go, shot } = v;
  await go();
  const handle = page.locator('#sheet-handle');
  await handle.tap();
  await sizeOfSheet(page, 'half');
  await page.locator('#frame').tap();
  await inSight(page, 'plan, fitted');
  await page.locator('#views button[data-view=floor]').tap();
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
  await page.waitForTimeout(500);                        // the glide from the plan
  await inSight(page, '3D, entered');
  await shot('framed-3d');
  await page.evaluate(() => (window as any).studio.vp.panBy(3, -3));
  await page.locator('#frame').tap();
  await inSight(page, '3D, fitted');
  // the sheet down again: Fit takes the whole view back
  await handle.press('ArrowDown');
  await sizeOfSheet(page, 'small');
  await page.locator('#frame').tap();
  await inSight(page, '3D, sheet down');
  await v.context.close();
  console.log('framing above the sheet: ok');
}

try {
  await framing();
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
    assert.deepEqual(await page.evaluate(() => ['#floor-chip', '#nav'].map((q) => getComputedStyle(document.querySelector(q)!).visibility)), ['visible', 'visible'], 'the head of the view keeps its controls over a half sheet');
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
    await page.evaluate(() => (window as any).studio.vp.panBy(0, 16));      // out of the tall view altogether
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
  await byHand(390, 844, 'en');
  await byHand(360, 740, 'sv');
  await byHand(360, 740, 'en');
  for (const [width, height] of [[390, 844], [360, 740], [430, 900]] as const) for (const language of ['en', 'sv']) await siteRow(width, height, language);
  await hosted();
  for (const [width, height] of [[820, 1180], [1180, 820]] as const) {
    const v = await open(width, height, true);
    const { page, go, at, finger, tap, pen, penTap, drag, file, target, shot } = v;
    await go();
    assert.equal(await page.locator('#sheet-handle').isVisible(), width <= 820);
    await tap(await at(3, 2));
    if (width <= 820) {                                  // an upright tablet's sheet is low: its line names the thing
      await page.locator('#sheet-line').tap();
      await sizeOfSheet(page, 'half');
    }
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
