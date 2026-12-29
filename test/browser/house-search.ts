// #331: one box finds actions and things. Every command's name still takes that command with Enter; results by kind,
// identical names told apart; choosing goes there, selects and frames without an edit, shows what was hidden; a
// material, an entity, a roof, a garden thing; 390 px in Swedish; keystroke times.
// bun test/browser/house-search.ts   Screenshots: SHOTS.
import { existsSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(300000);
const dir = await mkdtemp(join(tmpdir(), 'house-search-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const walls = `    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}`;
await mkdir(join(dir, 'small'), { recursive: true });
await writeFile(join(dir, 'small', 'house.yaml'), `house: Searching   # keep me
materials:
  red_brick: {color: "#aa4433", like: brick, name: Old red brick}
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
${walls}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]], floor: red_brick}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
    lamps:
      - {id: lamp_a, kind: ceiling, at: [1.5, 2], entity: light.pantry_shelf}
      - {id: lamp_b, kind: ceiling, at: [6.5, 3]}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
${walls}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}
    lamps:
      - {id: lamp_c, kind: ceiling, at: [2, 2]}
`);
// 800 made-up things (test/house-search.test.ts times 2000)
await mkdir(join(dir, 'large'), { recursive: true });
const big = [0, 1, 2, 3].map((f) => `  - id: f${f}
    name: Floor ${f}
    z: ${f * 3}
    walls:
      - {from: [0, 0], to: [50, 0], outer: true}
    rooms:
${Array.from({ length: 25 }, (_, r) => `      - {key: r${r}, name: Room ${r}, rects: [[${(r % 5) * 10}, ${Math.floor(r / 5) * 10}, ${(r % 5) * 10 + 10}, ${Math.floor(r / 5) * 10 + 10}]]}`).join('\n')}
    furniture:
${Array.from({ length: 150 }, (_, i) => `      - {id: c${f}_${i}, type: chair, name: Chair ${i}, at: [${(i % 50) + 0.5}, ${(i % 47) + 0.5}]}`).join('\n')}
    lamps:
${Array.from({ length: 50 }, (_, i) => `      - {id: l${f}_${i}, kind: ceiling, at: [${(i % 50) + 0.5}, ${(i % 43) + 0.5}]}`).join('\n')}`);
await writeFile(join(dir, 'large', 'house.yaml'), `house: Large\nsite: {ground: false}\nfloors:\n${big.join('\n')}\n`);
const beside = dirname(new URL('../..', import.meta.url).pathname.replace(/\/\.claude\/worktrees\/[^/]+/, ''));
const examples = process.env.HOME_STUDIO_EXAMPLES
  ?? ['ha-home-studio', 'ha-house3d'].map((r) => join(beside, r, 'examples')).find((d) => existsSync(d)) ?? join(beside, 'ha-home-studio', 'examples');
const houses = new Map([['searching', join(dir, 'small')], ['large', join(dir, 'large')]]);
const real = ['small-villa', 'bungalow'].filter((n) => Bun.file(join(examples, n, 'house.yaml')).size > 0);
for (const n of real) houses.set(n, join(examples, n));
const server = serveEditor(() => houses);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const HA = { fetchedAt: '2026-01-01T00:00:00Z', areas: [], entities: [{ entity_id: 'light.pantry_shelf', name: 'Shelf glow', domain: 'light', device_class: null, area_id: null, area: null, device: null, state: 'on' }] };

const ready = async (page: Page) => {
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 90000 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
async function open(width: number, height: number, example = 'searching', language = 'en', touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  // never a real Home Assistant
  await page.route('**/api/ha/**', (r) => r.request().url().includes('/api/ha/entities')
    ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(HA) }) : r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + `?example=${example}&view=plan`);
  await ready(page);
  return page;
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const ask = async (page: Page, q: string) => {
  if (!await page.locator('#find').count()) await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill(q);
};
const enterKey = async (page: Page) => { await page.locator('#find-input').focus(); await page.keyboard.press('Enter'); await ready(page); };
const pick = async (page: Page, id: string) => { await page.locator(`#find .find-row[data-id="${id}"]`).click(); await ready(page); };
const state = (page: Page) => page.evaluate(() => {
  const { ed, vp } = (window as any).studio;
  return {
    level: vp.site ? 'site' : vp.roof ? 'roof' : vp.floors[vp.floor].id, view: vp.mode as string, undo: ed.history.canUndo as boolean, dirty: !!ed.dirty,
    selected: ed.selected.map((s: any) => s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src)) as string[],
    target: [vp.controls.target.x, -vp.controls.target.z] as [number, number],
  };
});
const groups = (page: Page) => page.locator('#find [data-group]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.group!));
const rowsOf = (page: Page, group: string) => page.locator(`#find [data-group="${group}"] .find-row`).evaluateAll((l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')));
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const status = (page: Page) => page.locator('#find [role=status]').innerText();

/** Every command's name, typed, still takes a command: the first one the text is the start or a whole name of. */
async function everyCommand(page: Page): Promise<number> {
  await ask(page, '>');
  const names = await page.locator('#find .cmd-row:not([aria-disabled]) .cmd-label').allInnerTexts();
  const wrong = await page.evaluate((names) => {
    const input = document.querySelector<HTMLInputElement>('#find-input')!, out: string[] = [];
    for (const name of names) {
      input.value = name;
      input.dispatchEvent(new Event('input'));
      const strong = document.querySelector('#find .cmd-row[data-strong]:not([aria-disabled])'), enter = document.querySelector('#find [data-enter]');
      if (!strong || enter !== strong) out.push(`${name}: ${enter?.textContent}`);
    }
    return out;
  }, names);
  assert.deepEqual(wrong, []);
  return names.length;
}
/** The time of one keystroke: the input event and the layout after it, in ms. */
async function times(page: Page, what: string, queries: string[]): Promise<void> {
  await ask(page, queries[0]!);
  const r = await page.evaluate((queries) => {
    const input = document.querySelector<HTMLInputElement>('#find-input')!;
    const one = (q: string) => { const t = performance.now(); input.value = q; input.dispatchEvent(new Event('input')); document.querySelector<HTMLElement>('#find')!.offsetHeight; return performance.now() - t; };
    for (const q of queries) one(q);
    const all = queries.flatMap((q) => [one(q), one(q), one(q)]).sort((a, b) => a - b);
    const each = queries.map((q) => `${q}=${[one(q), one(q), one(q)].sort((a, b) => a - b)[1]!.toFixed(1)}`);
    return { median: all[all.length >> 1]!, p90: all[Math.floor(all.length * 0.9)]!, max: all.at(-1)!, each };
  }, queries);
  console.log(`${what}: keystroke median ${r.median.toFixed(1)} ms, p90 ${r.p90.toFixed(1)}, max ${r.max.toFixed(1)}  (${r.each.join(', ')})`);
  await page.keyboard.press('Escape');
}

try {
  const page = await open(1280, 860);
  const before = await yaml(page);
  console.log(`command names taken by Enter (en): ${await everyCommand(page)}`);
  await page.keyboard.press('Escape');

  // --- by kind, told apart, announced ----------------------------------------------------------------------------------
  await ask(page, 'kitchen');
  assert.match((await rowsOf(page, 'rooms'))[0]!, /Kitchen/);
  assert.match(await status(page), /\d+ results/);
  assert.equal(await page.locator('#find [data-group=rooms]').getAttribute('role'), 'group');
  assert.equal(await page.getByRole('group', { name: 'Rooms' }).count(), 1);
  await shot(page, 'desktop-kitchen');
  await ask(page, 'lamp');
  const lamps = await rowsOf(page, 'things');
  assert.ok(lamps.some((r) => /Lamp Kitchen · Ground floor/.test(r)) && lamps.some((r) => /Lamp Kitchen · Upper floor/.test(r)), String(lamps));
  await ask(page, 'blue sofa');
  await shot(page, 'desktop-sofa');

  // --- choosing: another floor, selected, framed, no edit, in the look history ----------------------------------------
  await ask(page, 'lamp upper');
  await pick(page, 'lamp_c');
  let s = await state(page);
  assert.deepEqual([s.level, s.selected, s.undo, s.dirty], ['upper', ['lamp_c'], false, false]);
  assert.ok(Math.hypot(s.target[0] - 2, s.target[1] - 2) < 1.5, String(s.target));
  await ask(page, 'blue sofa');
  await enterKey(page);
  s = await state(page);
  assert.deepEqual([s.level, s.selected], ['ground', ['sofa']]);
  await page.locator('#look-back').click();
  await ready(page);
  assert.deepEqual((await state(page)).selected, ['lamp_c'], 'look back goes to what was chosen before');

  // --- arrows cross the groups ------------------------------------------------------------------------------------------
  await ask(page, 'kitchen');
  const count = await page.locator('#find .cmd-row, #find .find-row, #find .find-more').count();
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    await page.keyboard.press('ArrowDown');
    seen.add(await page.evaluate(() => document.activeElement?.closest('[data-group]')?.getAttribute('data-group') ?? 'actions'));
  }
  for (const g of await groups(page)) assert.ok(seen.has(g), g);
  await page.keyboard.press('Escape');

  // --- hidden: said, then shown again; a layer switched off is switched on ----------------------------------------------
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.hide(ed.raw, [ed.selectionFrom({ uid: 'sofa' })]); ed.select(null); ed.rebuild(); });
  await ready(page);
  await ask(page, 'blue sofa');
  assert.match((await rowsOf(page, 'things'))[0]!, /Hidden/);
  await pick(page, 'sofa');
  assert.match(await page.locator('#toast').innerText(), /shown again/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.states.hidden), 0);
  assert.deepEqual((await state(page)).selected, ['sofa']);
  await page.evaluate(() => (window as any).studio.vp.setLayerVisible('items', false));
  await ask(page, 'blue sofa');
  await pick(page, 'sofa');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.hiddenLayers.has('items')), false);
  assert.match(await page.locator('#toast').innerText(), /Furniture shown/);

  // --- garden, roof, door, in the plan and in 3D -------------------------------------------------------------------------
  for (const view of ['plan', 'floor']) {
    await page.locator(`#views [data-view="${view}"]`).click();
    await ready(page);
    await ask(page, 'front lawn');
    await enterKey(page);
    s = await state(page);
    assert.deepEqual([s.level, s.selected, s.view], ['site', ['site.features[0]'], view]);
    assert.ok(Math.hypot(s.target[0] + 6, s.target[1] - 2.5) < 2, `${view} lawn ${s.target}`);
    await ask(page, 'tool shed');
    await enterKey(page);
    assert.deepEqual((await state(page)).selected, ['shed']);
    await ask(page, 'main roof');
    await pick(page, 'roof.roofs[0]').catch(async () => pick(page, 'site.roofs[0]'));
    s = await state(page);
    assert.deepEqual([s.level, s.selected.length], ['roof', 1], view);
    await ask(page, 'door upper');
    await page.locator('#find [data-group=openings] .find-row').first().click();
    await ready(page);
    s = await state(page);
    assert.equal(s.level, 'upper');
    assert.match(s.selected[0]!, /upper\.walls\[4\]\.openings\[0\]/);
    assert.ok(Math.hypot(s.target[0] - 5, s.target[1] - 2.45) < 1.5, `${view} door ${s.target}`);
    await shot(page, `desktop-door-${view}`);
  }

  // --- a material shows where it is used; an entity goes to its thing ----------------------------------------------------
  await ask(page, 'red brick');
  assert.deepEqual(await groups(page), ['materials']);
  await pick(page, 'material:red_brick');
  assert.match(await page.locator('#properties').innerText(), /Old red brick[\s\S]*Kitchen/);
  await shot(page, 'desktop-material');
  await ask(page, 'shelf glow');
  await page.locator('#find [data-group=ha] .find-row').waitFor();
  // the parts, not innerText: its spacing depends on whether the row has been laid out yet
  assert.deepEqual(await page.locator('#find [data-group=ha] .find-row > *').allTextContents(), ['Shelf glow', 'light.pantry_shelf · Lamp · Kitchen · Ground floor']);
  await shot(page, 'desktop-ha');
  await enterKey(page);
  s = await state(page);
  assert.deepEqual([s.level, s.selected, s.undo, s.dirty], ['ground', ['lamp_a'], false, false]);
  await ask(page, 'lamp');
  for (const g of await groups(page)) if (g !== 'ha') assert.doesNotMatch((await rowsOf(page, g)).join(), /light\./);
  await page.keyboard.press('Escape');
  assert.equal(await yaml(page), before, 'the house is not edited');
  await times(page, 'searching (small)', ['l', 'la', 'lamp', 'lamps in the kitchen', 'blue', 'red brick', 'xyzzy']);

  // --- the examples and 800 things: times --------------------------------------------------------------------------
  const queries = ['l', 'la', 'lamp', 'lamps in the kitchen', 'kitchen', 'sof', 'window', 'xyzzy'];
  for (const name of real) await times(await open(1280, 860, name), name, queries);
  const large = await open(1280, 860, 'large');
  const t0 = Date.now();
  await ask(large, 'chair 12');
  console.log(`large: first query (builds the index) ${Date.now() - t0} ms`);
  await large.keyboard.press('Escape');
  await times(large, '800 things', ['l', 'la', 'lamp', 'lamps in room 3', 'room 1', 'chair 12', 'chr', 'xyzzy']);
  // --- a handful per group, then all of them ---------------------------------------------------------------------------
  await ask(large, 'chair 1');
  assert.equal(await large.locator('#find [data-group=things] .find-row').count(), 5);
  await shot(large, 'desktop-large');
  const matches = (await large.locator('#find .find-count').innerText()).replace(/\D/g, '');
  assert.equal(await large.locator('#find [data-group=things] .find-more').innerText(), `Show all ${matches}`, 'the groups hold what the phrase found');
  await large.locator('#find [data-group=things] .find-more').click();
  assert.equal(await large.locator('#find [data-group=things] .find-row').count(), 100);
  assert.match(await large.locator('#find [data-group=things] .find-note').innerText(), /more are not listed/);

  // --- a phone, in Swedish ------------------------------------------------------------------------------------------------
  const phone = await open(390, 780, 'searching', 'sv', true);
  console.log(`command names taken by Enter (sv): ${await everyCommand(phone)}`);
  await ask(phone, 'lampa');
  assert.equal(await phone.getByRole('group', { name: 'Saker' }).count(), 1);
  assert.match(await status(phone), /träffar/);
  await shot(phone, '390-lampa');
  // a list as long as the page goes over the panel's handle: a result under it could not be pressed
  await ask(phone, '>');
  const over = await phone.evaluate(() => {
    const handle = document.querySelector('#sheet-handle')!.getBoundingClientRect(), list = document.querySelector('#find')!.getBoundingClientRect();
    return { reaches: list.bottom > handle.bottom, on: document.elementFromPoint(handle.left + handle.width / 2, handle.top + handle.height / 2)?.closest('#find, #sheet-handle')?.id };
  });
  assert.deepEqual(over, { reaches: true, on: 'find' });
  await ask(phone, 'kitchen');
  await shot(phone, '390-kitchen');
  const fits = await phone.evaluate(() => {
    const out = document.querySelector<HTMLElement>('#find-out')!, box = document.querySelector('#find')!.getBoundingClientRect();
    return { over: out.scrollWidth - out.clientWidth, left: box.left, right: box.right, small: [...document.querySelectorAll('#find .find-row, #find .find-more')].filter((b) => b.getBoundingClientRect().height < 34).length };
  });
  assert.ok(fits.over <= 0 && fits.left >= 0 && fits.right <= 390 && !fits.small, JSON.stringify(fits));
  await phone.locator('#find .find-row[data-id=lamp_c]').tap();
  await ready(phone);
  assert.deepEqual((await state(phone)).selected, ['lamp_c']);
  await shot(phone, '390-chosen');

  assert.deepEqual(errors, []);
  console.log('house search: ok');
} finally {
  await browser.close();
  await server.stop(true);
}
