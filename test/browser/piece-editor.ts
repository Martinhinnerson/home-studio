// "Edit piece…" (#856) with real pointer events on a desktop and touch on a phone: a table built from a box without YAML,
// placed twice, a leg changed for both and then for one; an AI-made piece opened and saved unchanged; a built-in sofa
// with one cushion in another colour, undone; a ready-made model that says why it does not open; Cancel, Escape, the
// drag, the handles, own undo, limits and focus. No AI is asked.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAKE_SPEC } from '../fixtures/pieces/ai-shelf.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(240000);
const HOUSE = `house: One room
site: {ground: false}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 8, 5]], floor: wood_floor}
    furniture:
      - {id: block, type: box, name: Block, at: [2, 2], size: [1.2, 0.8, 0.75], entity: light.table}   # from the attic
      - {id: bench, type: box, model: "house:bench", at: [6, 1], size: [1.2, 0.4, 0.9]}
      - {id: sofa-1, type: sofa, name: Old sofa, at: [5, 3.5], rot: 90, style: simple, size: [2.2, 0.9, 0.8], entity: media_player.sofa}   # do not move
      - {id: kit-1, type: sofa, name: New sofa, at: [2, 4], size: [2.2, 0.9, 0.8]}
models:
  bench: ${JSON.stringify(FAKE_SPEC)}
`;
const dir = mkdtempSync(join(tmpdir(), 'hs-piece-')), config = mkdtempSync(join(tmpdir(), 'hs-piece-config-'));
process.env.HOME_STUDIO_CONFIG = config;
writeFileSync(join(dir, 'house.yaml'), HOUSE);
track(() => { rmSync(dir, { recursive: true, force: true }); rmSync(config, { recursive: true, force: true }); });
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['one', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const thing = (p: Page, id: string) => p.evaluate((id) => (window as any).studio.ed.doc.findItem(id)?.item, id);
const models = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.raw().models);
const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const pick = (p: Page, id: string) => p.evaluate((uid) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid })); }, id);
const editor = (p: Page) => p.locator('dialog.piece-editor');
const parts = (p: Page) => p.locator('.pe-list [data-part]');
const chosen = (p: Page) => p.locator('.pe-list [aria-selected=true]').getAttribute('data-part');
const shot = async (p: Page, name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}.png`) }); };
const value = (p: Page, id: string) => p.locator(`#pe-${id}`).inputValue();
async function set(p: Page, id: string, v: string): Promise<void> { await p.locator(`#pe-${id}`).fill(v); await p.locator(`#pe-${id}`).press('Enter'); }
async function open(p: Page, id: string): Promise<void> {
  await pick(p, id);
  await p.locator('#properties [data-act=edit-piece]').click();
  await editor(p).waitFor();
}
async function store(p: Page): Promise<void> { await p.locator('[data-pe=save]').click(); await editor(p).waitFor({ state: 'detached' }); }
async function start(width: number, height: number, sv = false): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: width < 500, isMobile: width < 500 })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (sv) await page.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  await page.goto(`${server.url}?example=one&view=plan`);
  await page.waitForFunction(() => !!(window as any).studio?.ed.doc?.findItem('block'));
  return page;
}
/** Where a handle is, once it stands still. */
async function handle(p: Page, id: string): Promise<{ x: number; y: number }> {
  const at = async () => { const b = await p.locator(`[data-handle="${id}"]`).boundingBox(); return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; };
  let was = await at();
  for (let i = 0; i < 40; i++) { await p.waitForTimeout(50); const now = await at(); if (was && now && was.x === now.x && was.y === now.y) return now; was = now; }
  throw new Error(`the handle ${id} is not shown`);
}

try {
  const page = await start(1440, 900);
  const before = await text(page);

  // --- a table from a box -----------------------------------------------------------------------------------------
  await open(page, 'block');
  assert.equal(await parts(page).count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.closest('dialog')?.className), 'piece-editor');
  await set(page, 'h', '0.04');
  await set(page, 'z', '0.71');
  await page.locator('[data-add=box]').click();
  assert.equal(await chosen(page), '1');
  for (const [k, v] of [['w', '0.06'], ['d', '0.06'], ['h', '0.71'], ['z', '0'], ['x', '0.55'], ['y', '0.35']] as const) await set(page, k, v);
  await page.locator('#pe-mirror').selectOption('xy');
  await page.locator('#pe-name').fill('Kitchen table');
  assert.match(await page.locator('[data-pe=size]').innerText(), /1\.2 m × 0\.8 m × 0\.75 m/);
  await shot(page, 'table-1440');
  // own undo and redo, by keyboard too
  await page.locator('[data-pe=undo]').click();
  assert.equal(await page.locator('#pe-mirror').inputValue(), '');
  await page.locator('.pe-view canvas').press('ControlOrMeta+Shift+z');
  assert.equal(await page.locator('#pe-mirror').inputValue(), 'xy');
  assert.equal(await text(page), before, 'nothing changes in the house before Save');
  await store(page);
  const block = await thing(page, 'block');
  assert.deepEqual({ ...block, model: 0 }, { id: 'block', type: 'box', name: 'Block', at: [2, 2], size: [1.2, 0.8, 0.75], entity: 'light.table', model: 0 });
  assert.equal(block.model, 'house:kitchen-table');
  assert.match(await text(page), /# from the attic/);
  await page.waitForFunction(() => (document.activeElement as HTMLElement)?.dataset.act === 'edit-piece' || document.activeElement?.tagName === 'CANVAS');

  // a second one, then a leg for both
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.insert(['floors', 0, 'furniture'], 4, { id: 'block-2', type: 'box', model: 'house:kitchen-table', at: [4, 1], size: [1.2, 0.8, 0.75] })));
  await open(page, 'block');
  assert.match(await page.locator('.pe-who').innerText(), /There are 2 of these/);
  await parts(page).nth(1).click();
  await set(page, 'w', '0.1');
  await page.locator('.pe-who input[value=all]').check();
  await store(page);
  assert.equal((await models(page))['kitchen-table'].parts[1].size[0], 0.1);
  assert.deepEqual([(await thing(page, 'block')).model, (await thing(page, 'block-2')).model], ['house:kitchen-table', 'house:kitchen-table']);
  // then for one
  await open(page, 'block-2');
  await parts(page).nth(1).click();
  await set(page, 'w', '0.04');
  await store(page);
  const both = await models(page), second = String((await thing(page, 'block-2')).model).slice('house:'.length);
  assert.notEqual(second, 'kitchen-table');
  assert.deepEqual([both['kitchen-table'].parts[1].size[0], both[second].parts[1].size[0]], [0.1, 0.04]);

  // --- an AI-made piece, unchanged ----------------------------------------------------------------------------------
  const was = await text(page);
  await open(page, 'bench');
  assert.equal(await parts(page).count(), FAKE_SPEC.parts.length);
  await parts(page).nth(1).click();
  assert.match(await page.locator('.pe-fields').innerText(), /outline of this part cannot be drawn anew/);
  await shot(page, 'ai-bench-1440');
  await store(page);
  assert.equal(await text(page), was);

  // --- dragging, on the picture ------------------------------------------------------------------------------------
  await open(page, 'bench');
  await parts(page).nth(0).click();
  const wide = Number(await value(page, 'w')), grip = await handle(page, 'x+');
  const other = await handle(page, 'x-'), l = Math.hypot(grip.x - other.x, grip.y - other.y), ux = (grip.x - other.x) / l, uy = (grip.y - other.y) / l;
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + ux * 30, grip.y + uy * 30, { steps: 5 });
  await page.mouse.up();
  assert.ok(Number(await value(page, 'w')) > wide, 'the handle makes it wider');
  // Escape during a drag gives up the drag, not the editor
  const now = await value(page, 'w'), again = await handle(page, 'x+');
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x + ux * 40, again.y + uy * 40, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await editor(page).count(), 1);
  assert.equal(await value(page, 'w'), now);
  // a click on a part chooses it, a drag moves it; seen from the front its middle is where the picture's middle is
  await page.locator('[data-pe=undo]').click();
  await page.locator('[data-look=top]').click();
  await handle(page, 'x+');
  const view = (await page.locator('.pe-view canvas').boundingBox())!, mid = { x: view.x + view.width / 2 + 40, y: view.y + view.height / 2 };
  await page.mouse.click(mid.x, mid.y);
  assert.equal(await chosen(page), '2', 'the cushion lies on top');
  const x = Number(await value(page, 'x'));
  await handle(page, 'x+');
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x + 40, mid.y, { steps: 5 });
  await page.mouse.up();
  assert.notEqual(Number(await value(page, 'x')), x);
  // a held arrow key is one step
  const steps = Number(await value(page, 'x'));
  await page.locator('.pe-view canvas').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  assert.notEqual(Number(await value(page, 'x')), steps);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(Number(await value(page, 'x')), steps);
  // Cancel asks first, since there are changes; the house is as it was
  await page.keyboard.press('Escape');
  await page.locator('dialog[data-ask-dialog] [data-ask=cancel]').click();
  assert.equal(await editor(page).count(), 1);
  await page.locator('[data-pe=cancel]').click();
  await page.locator('dialog[data-ask-dialog] [data-ask=ok]').click();
  await editor(page).waitFor({ state: 'detached' });
  assert.equal(await text(page), was);
  // without changes it does not ask
  await open(page, 'bench');
  await page.keyboard.press('Escape');
  await editor(page).waitFor({ state: 'detached' });

  // --- a built-in sofa ---------------------------------------------------------------------------------------------
  await open(page, 'sofa-1');
  assert.ok((await parts(page).count()) > 3);
  assert.match(await page.locator('.pe-notes').innerText(), /a piece of its own/);
  const last = (await parts(page).count()) - 1;
  await parts(page).nth(last).click();
  await page.locator('#pe-colour').fill('#cc3344');
  await shot(page, 'sofa-1440');
  await store(page);
  const sofa = await thing(page, 'sofa-1');
  // 0.85: a built-in sofa's back is that high whatever its size says, and the piece is saved as it is drawn
  assert.deepEqual([sofa.id, sofa.name, sofa.at, sofa.rot, sofa.size, sofa.entity], ['sofa-1', 'Old sofa', [5, 3.5], 90, [2.2, 0.9, 0.85], 'media_player.sofa']);
  const spec = (await models(page))[String(sofa.model).slice('house:'.length)];
  assert.equal(spec.parts.filter((p: any) => spec.materials[p.material].color === '#cc3344').length, 1);
  assert.match(await text(page), /# do not move/);
  await page.locator('#toast button').first().click();
  await page.waitForFunction((t) => (window as any).studio.ed.doc.toString() === t, was);

  // --- a ready-made model says why -----------------------------------------------------------------------------------
  await pick(page, 'kit-1');
  await page.locator('#properties [data-act=edit-piece]').click();
  assert.match(await page.locator('dialog.piece-why').innerText(), /ready-made model in one piece/);
  await shot(page, 'why-1440');
  await page.locator('[data-piece-way=simple]').click();
  await editor(page).waitFor();
  assert.ok((await parts(page).count()) > 3);
  await page.keyboard.press('Escape');
  await editor(page).waitFor({ state: 'detached' });
  assert.equal(await text(page), was);

  // the limit is said before it is met, and Add stops at it
  await open(page, 'block');
  for (let n = await parts(page).count(); n < 80; n++) await page.locator('[data-pe=duplicate]').click();
  assert.match(await page.locator('.pe-hint').innerText(), /80 parts at most/);
  assert.equal(await page.locator('[data-add=box]').isDisabled(), true);
  await page.locator('[data-pe=cancel]').click();
  await page.locator('dialog[data-ask-dialog] [data-ask=ok]').click();
  await editor(page).waitFor({ state: 'detached' });

  // --- a phone, touch, Swedish --------------------------------------------------------------------------------------
  const phone = await start(390, 844, true);
  await pick(phone, 'bench');
  // Properties is in the sheet at the bottom: raised, then the button
  if (await phone.locator('#sheet-handle').getAttribute('data-size') === 'small') await phone.locator('#sheet-handle').tap();
  await phone.locator('#properties [data-act=edit-piece]').tap();
  await editor(phone).waitFor();
  const full = (await editor(phone).boundingBox())!;
  assert.deepEqual([full.x, full.y, full.width, full.height].map(Math.round), [0, 0, 390, 844]);
  assert.equal(await phone.evaluate(() => { const d = document.querySelector('.piece-editor')!; return d.scrollWidth <= d.clientWidth && document.querySelector('.pe-side')!.scrollWidth <= document.querySelector('.pe-side')!.clientWidth; }), true, 'nothing goes past the side');
  await shot(phone, 'phone-390');
  await parts(phone).nth(0).tap();
  const g = await handle(phone, 'z+'), h0 = Number((await value(phone, 'h')).replace(',', '.'));
  const cdp = await phone.context().newCDPSession(phone), touch = (type: string, points: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  await touch('touchStart', [g]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [{ x: g.x, y: g.y - i * 6 }]);
  await touch('touchEnd', []);
  await phone.waitForFunction((v) => Number((document.querySelector('#pe-h') as HTMLInputElement).value.replace(',', '.')) > v, h0);
  await phone.locator('[data-add=ellipsoid]').tap();
  assert.equal(await parts(phone).count(), FAKE_SPEC.parts.length + 1);
  await phone.locator('#pe-colour').scrollIntoViewIfNeeded();
  await shot(phone, 'phone-390-fields');
  await phone.locator('[data-pe=save]').tap();
  await editor(phone).waitFor({ state: 'detached' });
  assert.equal((await models(phone)).bench.parts.length, FAKE_SPEC.parts.length + 1);
  assert.deepEqual(errors, []);
  console.log('piece editor: ok');
} finally {
  await browser.close();
  server.stop(true);
}
