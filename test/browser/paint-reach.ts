// #1006, #1007: one click with Paint as far as asked, in one undo step: a room's walls and no other room's, one step wider
// from the message or with Alt, pieces that are alike, a whole wall line, a ceiling from above. X takes the second colour
// for what was just painted; Original takes a colour away. Pictures go to SHOT_DIR.
import { strict as assert } from 'node:assert';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const shots = process.env.SHOT_DIR, root = join(import.meta.dir, '../..');
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'hs-paintreach-'));
const server = serveEditor(() => new Map([['city', join(root, 'examples/city-apartment')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [], RED = '#c0392b';

async function open(view: string, o: { sv?: boolean; dark?: boolean; touch?: boolean; width?: number; height?: number } = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: o.width ?? 1280, height: o.height ?? 800 }, hasTouch: !!o.touch, colorScheme: o.dark ? 'dark' : 'light' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((sv) => {
    indexedDB.deleteDatabase('home-studio');
    if (sv) localStorage.setItem('home-studio:language', 'sv');
    localStorage.setItem('studio-recent-colours', JSON.stringify(['#c0392b', '#8fae9c', '#263e48']));
  }, !!o.sv);
  await page.goto(`${server.url}?example=city&view=${view}`);
  await settled(page);
  await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=paint]')!.click());
  await page.locator('.paint-picker').waitFor();
  await page.locator(`.pk-recent [data-material="${RED}"]`).click();
  return page;
}
const settled = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.steps.done.length as number);
const said = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('#toast')!.innerText.replace(/\s+/g, ' ').trim());
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const quiet = (page: Page) => page.evaluate(() => { const e = document.querySelector('#toast')!; e.textContent = ''; e.classList.add('hidden'); });
const spoken = async (page: Page) => { await page.waitForFunction(() => !!document.querySelector('#toast')!.textContent); await settled(page); return said(page); };
/** A place on the screen where the tool finds this: a wall's face looking into the living room, or a named piece. */
const spot = async (page: Page, what: { piece?: string; wall?: boolean; room?: string }) => {
  const at = await page.waitForFunction((w) => {
    const { vp, ed, tools } = (window as any).studio, v = vp.el.getBoundingClientRect();
    for (let y = v.top + 60; y < v.bottom - 90; y += 7) for (let x = v.left + 60; x < v.right - 30; x += 7) {
      const e = { clientX: x, clientY: y, altKey: false };
      if (document.elementFromPoint(x, y) !== vp.renderer.domElement) continue;
      if (w.wall) { const h = tools.paint.faceAt(e); if (h && tools.paint.roomAt(h)?.key === 'living') return { x, y }; continue; }
      const hit = vp.pick(e), sel = hit && ed.selectionFrom(hit.extras, hit.point);
      if (w.piece ? sel?.uid && ed.doc.findItem(sel.uid)?.item.name === w.piece : sel?.kind === 'room' && (ed.doc.get(sel.path) as any).key === w.room) return { x, y };
    }
    return null;
  }, what);
  return (await at.jsonValue()) as { x: number; y: number };
};
const click = async (page: Page, at: { x: number; y: number }, alt = false) => {
  await quiet(page);
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.click(at.x, at.y);
  if (alt) await page.keyboard.up('Alt');
  return spoken(page);
};
const press = async (page: Page, name: string) => { const b = page.locator('#toast button', { hasText: name }); await b.waitFor(); await b.click(); await page.waitForTimeout(50); return spoken(page); };
const undo = async (page: Page) => { await page.evaluate(() => (window as any).studio.ed.undo()); await settled(page); };
/** Which rooms' walls are red now: read from the house, each red stretch by the room it looks into. */
const redRooms = (page: Page) => page.evaluate((red) => {
  const { ed, tools } = (window as any).studio, out = new Set<string>(), w = tools.paint.walls;
  for (const wall of w) for (const side of ['n', 's', 'e', 'w', 'left', 'right']) {
    const v = ed.doc.get([...ed.doc.pathOf(wall.src), 'finish', side]), len = Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]);
    for (const e of [v].flat()) {
      if (e !== red && e?.material !== red) continue;
      const a = typeof e === 'string' ? 0 : e.offset ?? 0, b = typeof e === 'string' ? len : e.width === undefined ? len : a + e.width;
      for (let t = a + 0.25; t < b - 0.2; t += 0.3) { const r = tools.paint.roomAt({ wall, side, t }); if (r) out.add(r.key); }
    }
  }
  return [...out].sort();
}, RED);

try {
  const page = await open('floor'), start = await text(page), n = await steps(page);
  const wall = await spot(page, { wall: true });

  // --- this part, and wider from the message: the same step
  assert.match(await click(page, wall), /^Painted the wall Undo Whole room$/);
  assert.equal(await steps(page), n + 1);
  assert.match(await press(page, 'Whole room'), /^Painted \d+ wall faces Undo All like it$/);
  assert.deepEqual([await redRooms(page), await steps(page)], [['living'], n + 1], 'every wall of that room and no other room’s, still one step');
  await shot(page, 'room-from-message');
  await undo(page);
  assert.equal(await text(page), start, 'one Undo takes all of it back');

  // --- the choice, by keyboard; Alt is one step wider than it
  await page.locator('[data-reach=this]').focus();
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.pk-far [role=radio]')].map((b) => b.getAttribute('aria-checked'))), ['false', 'true', 'false']);
  assert.match(await click(page, wall), /^Painted (\d+) wall faces/);
  assert.deepEqual([await redRooms(page), await steps(page)], [['living'], n + 1]);
  await shot(page, 'room');
  await undo(page);
  assert.match(await click(page, wall, true), /^Painted \d+ wall faces Undo$/);
  assert.ok((await redRooms(page)).length > 2, 'the same colour in other rooms too');
  assert.equal(await steps(page), n + 1);
  await shot(page, 'house');
  await undo(page);
  assert.equal(await text(page), start);

  // --- a whole wall line, from the folded line; what is on shows, with a way out
  await page.locator('[data-fold=ways] summary').click();
  await page.locator('#paint-whole').click();
  assert.equal(await page.locator('.pk-on:visible').innerText(), 'Whole wall line ×');
  await shot(page, 'ways');
  assert.match(await click(page, wall), /^Painted the wall’s whole face/);
  await undo(page);
  await page.locator('.pk-on:visible').click();
  assert.equal(await page.locator('[data-reach=this]').getAttribute('aria-checked'), 'true');
  await page.locator('[data-fold=ways] summary').click();

  // --- pieces that are alike
  const cabinet = await spot(page, { piece: 'Wall cabinet 1' });
  assert.match(await click(page, cabinet), /^Painted Wall cabinet 1 Undo/);
  await page.locator('#toast button', { hasText: /^All \d+ in the room$/ }).waitFor();
  assert.match(await press(page, 'All'), /^Painted Wall cabinet 1 and \d+ more/);
  assert.equal(await steps(page), n + 1);
  const kinds = await page.evaluate((red) => { const f = (window as any).studio.ed.raw.floors[0].furniture; return { red: f.filter((x: any) => x.frame === red).map((x: any) => x.component), all: f.filter((x: any) => x.component === 'wall_cabinet').length }; }, RED);
  assert.deepEqual(kinds.red, Array(kinds.all).fill('wall_cabinet'), 'every wall cabinet and nothing else');
  await shot(page, 'cabinets');

  // --- Original: clicked with, the cabinet's own colour is gone from the file (#1007)
  await page.locator('.pk-house .pk-own').click();
  assert.equal(await page.locator('.pk-name b').innerText(), 'Original');
  await shot(page, 'original');
  assert.match(await click(page, await spot(page, { piece: 'Wall cabinet 1' })), /^The original colour is back Undo/);
  const own = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.find((x: any) => x.name === 'Wall cabinet 1').frame);
  assert.equal(own, undefined);
  await undo(page);
  await undo(page);
  assert.equal(await text(page), start);

  // --- two colours: X changes what was just painted, in the same step
  await page.locator('.pk-recent [data-material="#8fae9c"]').click();
  await page.locator(`.pk-recent [data-material="${RED}"]`).click();
  await click(page, wall);
  await quiet(page);
  await page.keyboard.press('x');
  assert.match(await spoken(page), /^Painted the wall/);
  assert.deepEqual([(await text(page)).includes(RED), (await text(page)).includes('#8fae9c'), await steps(page)], [false, true, n + 1]);
  await shot(page, 'swapped');
  await quiet(page);
  await page.locator('#paint-swap').click();
  await spoken(page);
  assert.deepEqual([(await text(page)).includes(RED), await steps(page)], [true, n + 1], 'and back, with the button');
  await undo(page);
  assert.equal(await text(page), start, 'Undo once gives the first state');
  // with nothing just painted it only takes the other colour; a door that is selected is not flipped
  await quiet(page);
  await page.keyboard.press('x');
  assert.equal(await spoken(page), 'Paint with #8fae9c');
  assert.equal(await text(page), start);

  // --- the bar's one line
  const bar = await page.evaluate(() => { const h = document.querySelector<HTMLElement>('#hint')!; return { text: h.textContent, cut: h.scrollWidth - h.clientWidth, shown: h.checkVisibility() }; });
  assert.ok(!bar.shown || bar.cut <= 1, `the bar's line fits: ${JSON.stringify(bar)}`);
  await page.context().close();

  // --- from above: a ceiling, by its name in Search
  const plan = await open('plan');
  await plan.keyboard.press('Control+k');
  await plan.keyboard.type('paint a ceiling');
  await plan.keyboard.press('Enter');
  await plan.locator('.pk-on:visible', { hasText: 'Ceilings' }).waitFor();
  const inRoom = await plan.evaluate(() => {
    const { vp, ed } = (window as any).studio, v = vp.el.getBoundingClientRect();
    for (let y = v.top + 60; y < v.bottom - 90; y += 9) for (let x = v.left + 60; x < v.right - 30; x += 9) { const s = ed.pickSelection({ clientX: x, clientY: y }); if (s?.kind === 'room') return { x, y }; }
    return null;
  });
  const words = await click(plan, inRoom!);
  assert.match(words, /^Painted the ceiling Undo All like it$/);
  assert.equal(await plan.evaluate((red) => (window as any).studio.ed.raw.floors[0].rooms.filter((r: any) => r.ceiling === red && r.floor !== red).length, RED), 1);
  await shot(plan, 'ceiling-plan');
  await plan.context().close();

  if (shots) for (const [name, o] of [['dark', { dark: true }], ['sv', { sv: true }], ['sv-dark', { sv: true, dark: true }], ['390', { touch: true, width: 390, height: 844 }], ['390-sv', { sv: true, touch: true, width: 390, height: 844 }], ['844-sv', { sv: true, touch: true, width: 844, height: 390 }]] as const) {
    const p = await open('floor', o);
    await p.locator('[data-reach=room]').click();
    await click(p, await spot(p, { wall: true }));
    await shot(p, `room-${name}`);
    await p.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('paint-reach: ok');
} finally {
  await browser.close();
  server.stop(true);
}
