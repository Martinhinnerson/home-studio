// #344: the selected thing's width along its front, depth along its side and height, turned with it, following a
// drag and a turn; "≈" where the file does not say; one label round several and on a phone; the Dimensions setting
// takes them away. At 1280 px in English and 390 px in Swedish. bun test/browser/size-labels.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import type { Page } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'size-labels-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Sizes
site:
  outdoor:
    - {id: bush, type: bush, name: Bush, at: [10.5, 3]}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: room, name: Room, rects: [[0, 0, 8, 6]], floor: wood_floor}
    stairs:
      - {rect: [6.6, 2.4, 7.6, 5.4], up: n}
    blocks:
      - {rect: [0.2, 4.6, 1, 5.6], height: 1.2}
    furniture:
      - {id: cabinet, type: box, name: Cabinet, at: [2.5, 2.5], size: [2.2, 0.9, 0.8]}
      - {id: sofa, type: sofa, name: Sofa, at: [5, 4.5], rot: 30}
    lamps:
      - {id: standard, kind: floor, at: [1, 1]}
      - {id: overhead, kind: ceiling, at: [4, 3]}
`);
const server = serveEditor(() => new Map([['sizes', dir]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

async function open(width: number, height: number, view: string, language = 'en') {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + `?example=sizes&view=${view}&floor=ground`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
const settle = async (page: Page) => { await page.waitForFunction(() => (window as any).studio.ed.ready); await page.waitForTimeout(200); };
const select = async (page: Page, ...refs: string[]) => {
  await page.evaluate((refs) => {
    const { ed } = (window as any).studio;
    const sels = refs.map((r) => ed.selectionFrom(r.includes('[') ? { src: r } : { uid: r }));
    ed.select(sels[0] ?? null, sels.slice(1));
  }, refs);
  await page.waitForTimeout(150);
};
/** The size labels on screen: their text, place and whether they are shown. */
const labels = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.label.size')]
  .filter((e) => e.style.visibility !== 'hidden')
  .map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent!, title: e.title, x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
const texts = async (page: Page) => (await labels(page)).map((l) => l.text).sort();
/** No size label lies over another measurement. */
const clear = async (page: Page) => {
  const over = await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('.label.dim')].filter((e) => e.style.visibility !== 'hidden');
    return all.filter((e) => e.classList.contains('size')).flatMap((s) => all.filter((o) => o !== s).filter((o) => {
      const a = s.getBoundingClientRect(), b = o.getBoundingClientRect();
      return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    }).map((o) => `${s.textContent} over ${o.textContent}`));
  });
  assert.deepEqual(over, []);
};
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [u + r.left, v + r.top] as [number, number];
}, [x, y]);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

try {
  const page = await open(1280, 860, 'plan');
  assert.deepEqual(await texts(page), [], 'nothing selected, nothing measured');

  await select(page, 'cabinet');
  assert.deepEqual(await texts(page), ['0.90 m', '2.20 mheight 0.80 m'], 'width, depth and the height as a small line');
  let l = await labels(page);
  const wide = l.find((x) => x.text.startsWith('2.20'))!, deep = l.find((x) => x.text === '0.90 m')!;
  const front = await at(page, 2.5, 2.95), side = await at(page, 3.6, 2.5);
  assert.ok(wide.b <= front[1] + 1 && Math.abs(wide.x - front[0]) < 2, 'the width outside the front edge');
  assert.ok(deep.l >= side[0] - 1 && Math.abs(deep.y - side[1]) < 2, 'the depth outside the right side');
  await clear(page);
  await shot(page, '1280-plan');

  // --- a turned sofa without a size: estimated, beside its own edges
  await select(page, 'sofa');
  l = await labels(page);
  assert.equal(l.length, 2);
  assert.ok(l.every((x) => x.text.startsWith('≈ ') && x.title === 'Approximate'), JSON.stringify(l));
  assert.ok(l.some((x) => x.text.includes('Approximate')), 'the word is on screen too');
  await clear(page);
  await shot(page, '1280-plan-approx');

  // --- they follow a drag, and a turn, before the release
  await select(page, 'cabinet');
  const before = (await labels(page)).find((x) => x.text.startsWith('2.20'))!;
  const from = await at(page, 2.5, 2.5), to = await at(page, 3.5, 2.5);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, from[1]);
  await page.mouse.move(...to);
  await page.waitForTimeout(200);
  const during = (await labels(page)).find((x) => x.text.startsWith('2.20'))!;
  assert.ok(during.x - before.x > (to[0] - from[0]) * 0.7, `moved with the drag: ${during.x - before.x}`);
  await clear(page);
  await shot(page, '1280-plan-drag');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await settle(page);
  let back = Infinity;           // the labels follow with the next drawing, which a busy computer may be late with
  for (const end = Date.now() + 5000; back >= 2 && Date.now() < end; await page.waitForTimeout(50)) back = Math.abs((await labels(page)).find((x) => x.text.startsWith('2.20'))!.x - before.x);
  assert.ok(back < 2, `Escape puts them back: ${back} px off`);
  await page.keyboard.press('r');
  await settle(page);
  l = await labels(page);
  const turnedWide = l.find((x) => x.text.startsWith('2.20'))!;
  assert.ok(Math.abs(turnedWide.y - (await at(page, 2.5, 2.5))[1]) < 2, 'turned 90°: the width beside its front, now a side of the plan');
  await page.keyboard.press('Control+z');
  await settle(page);

  // --- a stair and a block
  await select(page, 'ground.stairs[0]');
  assert.ok((await texts(page)).some((t) => t.startsWith('1.00 m') && t.includes('height ≈ 2.70 m')), String(await texts(page)));
  await select(page, 'ground.blocks[0]');
  assert.deepEqual(await texts(page), ['0.80 mheight 1.20 m', '1.00 m']);

  // --- several: one box round them
  await select(page, 'cabinet', 'ground.blocks[0]');
  assert.deepEqual(await texts(page), ['3.40 mheight 1.20 m', '3.55 m']);
  await select(page, 'cabinet', 'sofa');
  assert.ok((await texts(page)).every((t) => t.startsWith('≈ ')), 'a turned one makes the box an estimate');
  await shot(page, '1280-plan-several');

  // --- lamps and a garden thing: from their models, so estimates
  for (const lamp of ['standard', 'overhead']) {
    await select(page, lamp);
    const said = await texts(page);
    assert.ok(said.length === 2 && said.every((t) => t.startsWith('≈ ')), `${lamp}: ${said}`);
  }
  await page.locator('#floors button', { hasText: 'Whole plot' }).click();
  await page.waitForFunction(() => (window as any).studio.vp.site && (window as any).studio.ed.ready);
  await select(page, 'bush');
  assert.ok((await texts(page)).length >= 1 && (await texts(page)).every((t) => t.startsWith('≈ ')), `bush: ${await texts(page)}`);
  await shot(page, '1280-site-bush');
  await page.locator('#floors button', { hasText: 'Ground' }).click();
  await page.waitForFunction(() => !(window as any).studio.vp.site && (window as any).studio.ed.ready);

  // --- walls and rooms keep their own; the setting takes these away, and so does another tool
  await select(page, 'ground.walls[0]');
  assert.deepEqual(await texts(page), []);
  await select(page, 'cabinet');
  await page.evaluate(() => (document.getElementById('dim-labels') as HTMLInputElement).click());
  assert.deepEqual(await texts(page), []);
  await page.evaluate(() => (document.getElementById('dim-labels') as HTMLInputElement).click());
  assert.equal((await texts(page)).length, 2);
  await page.click('#tools [data-tool=measure]').catch(async () => { await page.click('#tools-more'); await page.click('[data-tool=measure]'); });
  assert.deepEqual(await texts(page), [], 'only with the Select tool');
  await page.context().close();

  // --- 3D: the height beside a vertical edge
  const three = await open(1280, 860, 'floor');
  await select(three, 'cabinet');
  await settle(three);
  assert.deepEqual(await texts(three), ['0.80 m', '0.90 m', '2.20 m']);
  await clear(three);
  await shot(three, '1280-3d');
  await select(three, 'sofa');
  assert.equal((await labels(three)).length, 3);
  assert.ok((await texts(three)).every((t) => t.startsWith('≈ ')));
  await shot(three, '1280-3d-approx');
  await three.context().close();

  // --- a phone, in Swedish: one compact label under the thing
  for (const view of ['plan', 'floor']) {
    const small = await open(390, 844, view, 'sv');
    await select(small, 'cabinet');
    await settle(small);
    assert.deepEqual(await texts(small), ['2.20 × 0.90 × 0.80 m'], view);
    const [one] = await labels(small);
    assert.ok(one!.l >= 0 && one!.r <= 390, 'inside the screen');
    const hidden = await small.evaluate(() => {
      const a = document.querySelector('.label.size')!.getBoundingClientRect();
      return [...document.querySelectorAll('.float')].filter((f) => { const b = f.getBoundingClientRect(); return b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }).map((f) => f.id);
    });
    assert.deepEqual(hidden, [], 'not under a floating control');
    await clear(small);
    await shot(small, `390-sv-${view}`);
    await select(small, 'sofa');
    const [approx] = await labels(small);
    assert.ok(approx!.text.startsWith('≈ ') && approx!.text.endsWith('Ungefärligt') && approx!.title === 'Ungefärligt', approx!.text);
    await shot(small, `390-sv-${view}-approx`);
    await small.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('size labels: ok');
} finally {
  await browser.close();
}
process.exit(0);
