// #627: bun test/browser/landscape-phone.ts (installed Chrome or CHROME_PATH). A phone held sideways: the plan's
// width, no control over the house after fit, every tool reachable, the side panel, the option row, dialogs, and
// a turn upright and back with a wall selected. A made-up house. Screenshots go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';
import { closeShow, openShow } from './show-open.ts';

deadline(300000);
const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'landscape-phone-'));
mkdirSync(shots, { recursive: true });
const house = mkdtempSync(join(tmpdir(), 'landscape-phone-house-'));
writeFileSync(join(house, 'house.yaml'), readFileSync(join(root, 'test/fixtures/editor/house.yaml'), 'utf8'));
const server = serveEditor(() => new Map([['workshop', house]]), 0, true);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

async function open(width: number, height: number, language: string, query = '?example=workshop&view=plan', touch = true) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  await page.addInitScript(() => { indexedDB.deleteDatabase('home-studio'); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}${query}`);
  if (query.includes('example=')) await page.waitForFunction(() => (window as any).studio?.ed.ready && document.querySelector('#plan-paper [data-room-index]'));
  else await page.waitForFunction(() => (window as any).studio && document.querySelector('#start-examples button'));
  const shot = (name: string) => page.screenshot({ path: join(shots, `${width}x${height}-${language}-${name}.png`) });
  return { context, page, shot };
}
const frames = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const CONTROLS = ['side-handle', 'show-button', 'views', 'floor-chip', 'nav', 'context-bar', 'tools'];
/** The controls that are shown, and the house's box on screen: none may meet it, nor each other. */
async function clear(page: Page, what: string): Promise<void> {
  await frames(page);
  const { boxes, plan, drawn } = await page.evaluate((ids) => {
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    const rooms = [...document.querySelectorAll('#plan-paper :is([data-room-index], .plan-walls rect)')].map((e) => box(e)).filter((b) => b.right > b.left);
    return {
      boxes: [...ids.map((id) => document.getElementById(id)), ...document.querySelectorAll('.north-needle')].filter((e) => e && e.checkVisibility({ visibilityProperty: true })).map((e) => ({ id: e!.id || 'needle', ...box(e!) })),
      plan: box(document.querySelector('#viewport')!),
      drawn: { left: Math.min(...rooms.map((r) => r.left)), top: Math.min(...rooms.map((r) => r.top)), right: Math.max(...rooms.map((r) => r.right)), bottom: Math.max(...rooms.map((r) => r.bottom)) },
    };
  }, CONTROLS);
  const meet = (a: typeof plan, b: typeof plan) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  assert.ok(plan.right - plan.left >= 500, `${what}: the plan is ${plan.right - plan.left} px wide`);
  assert.ok(drawn.left >= plan.left && drawn.right <= plan.right && drawn.top >= plan.top && drawn.bottom <= plan.bottom, `${what}: the house is in the plan: ${JSON.stringify({ drawn, plan })}`);
  const { width, height } = page.viewportSize()!;
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.left >= -0.5 && a.right <= width + 0.5 && a.top >= -0.5 && a.bottom <= height + 0.5, `${what}: #${a.id} is on the screen: ${JSON.stringify(a)}`);
    assert.ok(!meet(a, drawn), `${what}: #${a.id} covers the house: ${JSON.stringify({ a, drawn })}`);
    for (const b of boxes.slice(i + 1)) assert.ok(!meet(a, b), `${what}: #${a.id} covers #${b.id}: ${JSON.stringify({ a, b })}`);
  }
}
/** Shown controls matched by `selector` under 40 px either way. */
const small = (page: Page, selector: string) => page.evaluate((selector) => [...document.querySelectorAll(selector)].flatMap((e) => {
  const r = e.getBoundingClientRect();
  return r.width && r.height && (r.width < 39.5 || r.height < 39.5) ? [`${e.id || e.getAttribute('data-tool') || e.textContent!.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`] : [];
}), selector);
/** Each of these that is shown (not in a hidden or closed part) is within the screen, and on top where its middle is. */
const unreachable = (page: Page, selector: string) => page.evaluate((selector) => [...document.querySelectorAll<HTMLElement>(selector)].filter((e) => !e.closest('[hidden], details:not([open]) > :not(summary)')).flatMap((e) => {
  e.scrollIntoView({ block: 'nearest' });
  const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return r.width && at && e.contains(at) ? [] : [e.dataset.tool ?? e.id];
}), selector);
const state = (page: Page) => page.evaluate(() => {
  const s = (window as any).studio;
  return { selected: JSON.stringify(s.ed.selection), tool: document.querySelector('#tools [data-tool].on')!.getAttribute('data-tool'), floor: s.vp.floor as number, view: s.vp.mode as string };
});

async function phone(width: number, height: number, language: string): Promise<void> {
  const { context, page, shot } = await open(width, height, language);
  const what = `${width}x${height} ${language}`;
  const sheet = page.locator('#panel'), handle = page.locator('#side-handle');
  assert.equal(await sheet.isVisible(), false, `${what}: the panel is closed at first`);
  assert.equal(await page.locator('#sheet-handle').isVisible(), false);
  await page.locator('#frame').tap();
  await clear(page, `${what} idle`);
  // where the house lives and whether it is saved is read in the bar (#802)
  const words = await page.evaluate(() => { const e = document.querySelector<HTMLElement>('#house-name .home-words')!, bar = document.querySelector('#toolbar')!, r = e.getBoundingClientRect(), last = document.querySelector('#settings-button')!.getBoundingClientRect();
    return { text: e.textContent, cut: e.scrollWidth - e.clientWidth, in: document.elementFromPoint(r.right - 2, r.top + r.height / 2) === e, end: last.right <= innerWidth, height: bar.getBoundingClientRect().height, all: [...bar.children].filter((x) => (x as HTMLElement).offsetWidth).map((x) => `${x.id || x.className} ${Math.round(x.getBoundingClientRect().width)}`).join(', ') }; });
  assert.ok(words.cut <= 0 && words.in && words.end && words.height <= 50, `${what}: the state is whole in the bar: ${JSON.stringify(words)}`);
  await shot('idle');

  // every tool: in the column, or behind More (where the way to the garden's tools is on a phone, #796)
  assert.deepEqual(await unreachable(page, '#tools > button:not(.to-plot)'), [], `${what}: the tool column`);
  assert.deepEqual(await small(page, '#tools > button, #views button, #nav button, #floor-chip button, #show-button, #side-handle'), []);
  const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tools > button .txt')].filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent));
  assert.deepEqual(cut, [], `${what}: tool names are whole`);
  await page.locator('#tools-more').tap();
  assert.deepEqual(await unreachable(page, '#extra-tools button'), [], `${what}: behind More`);
  await shot('more');
  await page.locator('#tools-more').tap();

  // the option row, one line under the drawing
  await page.locator('#tools [data-tool=walls]').tap();
  await page.locator('#frame').tap();
  await clear(page, `${what} walls`);
  assert.ok((await page.locator('#context-bar').boundingBox())!.height <= 52, `${what}: one line`);
  assert.equal(await sheet.isVisible(), false);
  await shot('walls');

  // the Show list: every row, and Views and Walk at its foot
  await page.locator('#tools [data-tool=select]').tap();
  await openShow(page);
  assert.ok(await page.locator('#grid-visible').isVisible());
  assert.deepEqual(await unreachable(page, '#show-list button:not(:disabled), #show-list summary'), [], `${what}: view options`);
  await shot('view-options');
  await closeShow(page);
  await page.locator('#floor-current').tap();
  await page.locator('#floors button').first().waitFor();
  await shot('floors');
  await page.keyboard.press('Escape');
  await page.locator('#floors button').first().waitFor({ state: 'hidden' });

  // the underlay's bar is taller: the rail stays where it is
  await page.locator('#tools-more').tap();
  await page.locator('#tools [data-tool=underlay]').tap();
  await frames(page);
  const rail = await Promise.all(['#side-handle', '#show-button', '#views', '#floor-chip', '#nav'].map(async (s) => (await page.locator(s).boundingBox())!));
  for (const [i, a] of rail.entries()) for (const b of rail.slice(i + 1)) assert.ok(a.y + a.height <= b.y + 1, `${what}: the rail in order under the underlay tool: ${JSON.stringify(rail)}`);
  await shot('underlay');
  await page.locator('#tools [data-tool=select]').tap();

  // the panel: the handle, then Escape
  await handle.tap();
  await sheet.waitFor();
  assert.ok((await sheet.boundingBox())!.width <= width / 2, `${what}: the sheet leaves half the screen`);
  assert.ok((await handle.boundingBox())!.x + 44 <= (await sheet.boundingBox())!.x + 1, `${what}: the handle is beside the sheet`);
  await shot('panel');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await handle.tap();
  await handle.tap();
  await sheet.waitFor({ state: 'hidden' });

  // furniture opens the library; picking gives the drawing back
  await page.locator('#tools [data-tool=furniture]').tap();
  await sheet.waitFor();
  await shot('furniture');
  await page.locator('#panel-body [data-place=sofa]').first().tap();
  await sheet.waitFor({ state: 'hidden' });
  await page.locator('#tools [data-tool=select]').tap();
  await page.locator('#tools-more').tap();
  await page.locator('#tools [data-tool=paint]').tap();
  await sheet.waitFor();
  await page.locator('#tools [data-tool=select]').tap();
  await sheet.waitFor({ state: 'hidden' });

  // dialogs and menus stay on the screen and scroll
  const inside = async (selector: string) => {
    const r = (await page.locator(selector).boundingBox())!;
    assert.ok(r.y >= 0 && r.y + r.height <= height + 0.5, `${what}: ${selector} is on the screen: ${JSON.stringify(r)}`);
  };
  await page.locator('#file-button').tap();
  await inside('#file-menu');
  await shot('file-menu');
  await page.locator('#file-button').tap();
  await page.locator('#settings-button').tap();
  await inside('#settings-menu');
  await shot('settings');
  await page.locator('#settings-button').tap();
  await page.locator('#help-button').tap();
  await inside('#help .help-head');
  await shot('help');
  await page.keyboard.press('Escape');

  for (const [view, name] of [['floor', '3d']] as const) {
    await page.locator(`#views [data-view=${view}]`).tap();
    await page.waitForFunction(() => (window as any).studio.vp.mode !== 'plan');
    await shot(name);
  }
  await page.locator('#render-button').tap();
  await page.locator('.render-panel').waitFor();
  await inside('.render-panel');
  await inside('.render-panel .render-back');
  const [status, panel] = await Promise.all(['.render-state', '.render-panel'].map(async (s) => (await page.locator(s).boundingBox())!));
  assert.ok(status.x + status.width <= panel.x, `${what}: the status is beside the render panel: ${JSON.stringify({ status, panel })}`);
  await shot('render');
  await page.locator('.render-panel .render-back').tap();
  await context.close();
  console.log(`${what}: ok`);
}

/** Upright, sideways and back with a selected wall: the same selection, tool, floor and view. */
async function turn(): Promise<void> {
  const { context, page, shot } = await open(390, 844, 'en');
  // tap the middle of the drawn room's north wall
  const p = await page.evaluate(() => {
    const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([1.5, 4, vp.floorZ()]);
    return { x: r.left + u, y: r.top + v };
  });
  await page.touchscreen.tap(p.x, p.y);
  await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'wall');
  const was = await state(page);
  assert.notEqual(was.selected, 'null');
  await openShow(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('#side-handle').waitFor();
  await page.waitForFunction(() => document.querySelector('#sheet-handle')!.hasAttribute('hidden'));
  assert.deepEqual(await state(page), was);
  assert.equal(await page.locator('#panel').isVisible(), false);
  assert.equal(await page.locator('#show-list').isVisible(), false);
  await page.locator('#side-handle').tap();
  await page.locator('#panel').waitFor();
  await shot('turned-panel');
  await page.locator('#show-button').evaluate((e: HTMLElement) => e.click());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#sheet-handle').waitFor();
  await page.waitForFunction(() => !document.querySelector('main')!.classList.contains('side-open'));
  assert.deepEqual(await state(page), was);
  assert.equal(await page.locator('#side-handle').isVisible(), false);
  assert.equal(await page.locator('#show-list').isVisible(), false);
  assert.ok((await page.locator('#panel').boundingBox())!.width >= 389, 'the sheet is under the view again');
  await shot('turned-back');
  await context.close();
  console.log('turn: ok');
}

/** The start screen scrolls; a short desktop window with a mouse keeps the desktop layout. */
async function others(): Promise<void> {
  const start = await open(844, 390, 'en', '');
  await start.page.locator('#new-house').scrollIntoViewIfNeeded();
  assert.ok((await start.page.locator('#new-house').boundingBox())!.y >= 0);
  await start.shot('start');
  await start.context.close();
  const desk = await open(844, 390, 'en', '?example=workshop&view=plan', false);
  assert.equal(await desk.page.locator('#side-handle').isVisible(), false);
  assert.equal(await desk.page.locator('#panel').isVisible(), true);
  await desk.context.close();
  console.log('start screen and short desktop window: ok');
}

/** The Site level's column (#702): its two-word names on two lines, every tool reachable. */
async function site(width: number, height: number, language: string): Promise<void> {
  const { context, page, shot } = await open(width, height, language);
  const what = `${width}x${height} ${language} site`;
  await page.evaluate(() => document.querySelector<HTMLElement>('#floors [data-site]')!.click());
  await page.locator('#tools [data-tool=terrain]').waitFor();
  assert.deepEqual(await unreachable(page, '#tools > button'), [], `${what}: the tool column`);
  assert.deepEqual(await small(page, '#tools > button'), [], what);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tools > button .txt')]
    .filter((s) => s.offsetParent && s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent)), [], `${what}: tool names are whole`);
  await shot('site');
  await context.close();
}

try {
  for (const [w, h] of [[844, 390], [932, 430], [667, 375]] as const) for (const language of ['en', 'sv']) await phone(w, h, language);
  for (const [w, h] of [[844, 390], [667, 375]] as const) for (const language of ['en', 'sv']) await site(w, h, language);
  await turn();
  await others();
  assert.deepEqual(errors, []);
  console.log(`screenshots: ${shots}`);
} finally {
  await browser.close();
  await server.stop(true);
}
process.exit(0);
