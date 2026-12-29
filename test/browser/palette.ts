// Search as the editor's command palette (#750, #751, #752): everyday words in English and Swedish lead to the right
// command, a command that needs another level or view goes there and says so, nothing being drawn is interrupted,
// every row for something inside a panel really runs, the field in the top bar has its words at every width, and the
// empty box lists what the editor can do. bun test/browser/palette.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EN, SV } from '../search-words.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { categoryOf, whereIs } from '../../src/app/house-settings-places.ts';
import { closeSettings } from './sections.ts';

deadline(300000);
const dir = await mkdtemp(join(tmpdir(), 'palette-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const walls = `    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}`;
await writeFile(join(dir, 'house.yaml'), `house: The long house at the end of the lane by the lake
site:
  plot: [-10, -10, 20, 18]
  terrain: {corners: [0, 0, 1.6, 1.6]}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
${walls.replace('outer: true}', 'outer: true, electrical: [{id: outlet, type: outlet, offset: 3}]}')}
    rooms: [{key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}]
    furniture: [{id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}]
    lamps: [{id: lamp, name: Table lamp, kind: ceiling, at: [4, 3], lumens: 800}]
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
${walls}
  - id: shed
    building: Shed
    z: 0
    height: 2.2
    walls: [{from: [12, 0], to: [15, 0], outer: true}, {from: [15, 0], to: [15, 3], outer: true}, {from: [15, 3], to: [12, 3], outer: true}, {from: [12, 3], to: [12, 0], outer: true}]
`);
const server = serveEditor(() => new Map([['lakeside', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const ready = async (page: Page) => {
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
async function open(width: number, height: number, language = 'en', touch = false, view = 'plan'): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + `?example=lakeside&view=${view}`);
  await ready(page);
  return page;
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const ask = async (page: Page, q: string) => {
  if (!await page.locator('#find').count()) await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill(q);
};
const row = (page: Page, id: string) => page.locator(`#find .cmd-row[data-command="${id}"]`).first();
/** Every command is found under its own name. */
const run = async (page: Page, id: string) => {
  await ask(page, '>');
  await row(page, id).evaluate((e) => (e as HTMLElement).click());
  await ready(page);
};
const state = (page: Page) => page.evaluate(() => {
  const { ed, vp } = (window as any).studio;
  return { level: vp.site ? 'site' : vp.roof ? 'roof' : vp.floors[vp.floor].id as string, view: vp.mode as string, whole: !!vp.wholeWalls,
    tool: document.querySelector('#tools [data-tool].on')?.getAttribute('data-tool'), items: !vp.hiddenLayers.has('items') };
});
const toast = (page: Page) => page.locator('#toast').innerText();
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const go = async (page: Page, level: 'site' | 'ground' | 'upper', view: 'plan' | 'floor') => {
  await page.evaluate(([l, v]) => { const { setSite, setFloor, setView, vp } = (window as any).studio; if (l === 'site') setSite(); else setFloor(vp.floors.findIndex((f: any) => f.id === l)); setView(v); }, [level, view]);
  await ready(page);
};

/** The first row for each everyday word. */
async function words(page: Page, table: Record<string, string | null>, lang: string): Promise<void> {
  await ask(page, '');
  const got = await page.evaluate((all) => all.map((q) => {
    const input = document.querySelector<HTMLInputElement>('#find-input')!;
    input.value = q;
    input.dispatchEvent(new Event('input'));
    return document.querySelector<HTMLElement>('#find .cmd-row')?.dataset.command ?? null;
  }), Object.keys(table));
  assert.deepEqual(Object.keys(table).flatMap((q, i) => (got[i] === table[q] ? [] : [`${lang} “${q}”: ${got[i]}, not ${table[q]}`])), []);
  await page.locator('#find-input').fill('');            // it opens with what was typed last
  await page.keyboard.press('Escape');
}
/** The top bar: one row, nothing over anything else or off the screen, and the field says what it is. */
async function bar(page: Page, what: string, said: RegExp): Promise<void> {
  const r = await page.evaluate(() => {
    const seen = (e: Element) => e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0;
    const all = [...document.querySelectorAll('#toolbar > :not(.file-wrap, .spacer, #host-actions), #toolbar .file-wrap > button')].filter(seen).map((e) => ({ name: e.id || e.className, r: e.getBoundingClientRect() }));
    const wrong = all.flatMap((a, i) => [...(a.r.right > innerWidth + 0.5 || a.r.left < 0 ? [`${a.name} is off the screen`] : []),
      ...all.slice(i + 1).filter((b) => a.r.right > b.r.left + 0.5 && b.r.right > a.r.left + 0.5).map((b) => `${a.name} over ${b.name}`)]);
    const field = document.querySelector('#find-button')!, f = field.getBoundingClientRect();
    const parts = [...field.querySelectorAll('span, kbd')].filter(seen);
    for (const p of parts) if (p.getBoundingClientRect().right > f.right) wrong.push(`“${p.textContent}” is cut`);
    const mark = document.querySelector('#house-name .dot');
    if (mark && innerWidth > 820 && mark.getBoundingClientRect().right > mark.parentElement!.getBoundingClientRect().right + 0.5) wrong.push('the unsaved mark is cut');
    return { wrong, said: parts.map((p) => p.textContent).join(' '), name: Math.round(document.querySelector('#house-name > span')!.getBoundingClientRect().width), high: document.querySelector('#toolbar')!.getBoundingClientRect().height, names: all.map((a) => a.name) };
  });
  assert.deepEqual(r.wrong, [], what);
  assert.match(r.said, said, what);
  assert.ok(r.high < 56, `${what}: one row (${r.high} px)`);
  if (/ (1280|1100|900|821)$/.test(what)) assert.ok(r.name >= 40, `${what}: the house's name is there (${r.name} px)`);
  for (const id of ['file-button', 'undo', 'redo', 'settings-button', 'save']) assert.ok(r.names.includes(id), `${what}: ${id} is there`);
}

try {
  const page = await open(1280, 860);
  const before = await yaml(page);

  // --- everyday words (#750) ----------------------------------------------------------------------------------------
  await words(page, EN, 'en');

  // --- the empty box: what the editor can do, by kind (#752) -----------------------------------------------------------
  await page.locator('#find-button').click();
  assert.equal(await page.locator('#find-button').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.getByRole('dialog', { name: 'Search or run a command' }).count(), 1);
  assert.equal(await page.getByRole('searchbox', { name: 'Search or run a command' }).count(), 1);
  const kinds = await page.locator('#find .cmd-kind').evaluateAll((l) => l.map((e) => [(e as HTMLElement).dataset.kind!, Number(e.querySelector('.cmd-count')!.textContent)] as const));
  assert.deepEqual(kinds.map(([k]) => k), ['draw', 'go', 'see', 'study', 'selection', 'house', 'file', 'history', 'settings']);
  await shot(page, '1280-empty');
  for (const [kind, n] of kinds) {
    await page.locator(`#find .cmd-kind[data-kind=${kind}]`).click();
    assert.equal(await page.locator('#find .cmd-row').count(), n, kind);
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('cmd-row')), true, 'the keyboard is on the first command');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.kind), kind, 'and back on the kind');
  }
  const total = kinds.reduce((a, [, n]) => a + n, 0);
  await page.locator('#find-input').fill('>');
  assert.equal(await page.locator('#find .cmd-row').count(), total, 'the kinds hold every command once');
  // every row says where the thing lives
  assert.equal(await page.locator('#find .cmd-row').evaluateAll((l) => l.filter((e) => !e.querySelector('.cmd-group')?.textContent || /Several/.test(e.querySelector('.cmd-group')!.textContent!)).length), 0);
  for (const [id, home] of [['whole', 'Show'], ['light-levels', 'Studies'], ['export-drawing', 'File ▸ Export'], ['add-floor', 'House tab'], ['map', 'Show']] as const) {
    assert.equal(await row(page, id).locator('.cmd-group').innerText(), home);
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#find-button').getAttribute('aria-expanded'), 'false');

  // --- it takes you there (#751): what was "Go to the site first", "Go to a floor first", "Not in this view", "Plan view only"
  await go(page, 'upper', 'floor');
  await ask(page, 'building');
  assert.equal(await row(page, 'tool:building').getAttribute('aria-disabled'), null);
  await page.keyboard.press('Enter');
  await ready(page);
  let s = await state(page);
  assert.deepEqual([s.level, s.view, s.tool], ['site', 'floor', 'building']);
  assert.equal(await toast(page), 'Now showing Whole plot.');
  await run(page, 'tool:rooms');
  s = await state(page);
  assert.deepEqual([s.level, s.tool], ['upper', 'rooms'], 'the floor last shown');
  assert.equal(await toast(page), 'Now showing Upper floor.');
  await go(page, 'ground', 'plan');
  await run(page, 'whole');
  s = await state(page);
  assert.deepEqual([s.view, s.whole], ['floor', true]);
  assert.equal(await toast(page), 'Now showing 3D.');
  await page.evaluate(() => (window as any).studio.setView('plan'));
  await run(page, 'whole');
  assert.equal((await state(page)).whole, true, 'on already: coming to see it does not switch it off');
  await run(page, 'whole');
  assert.equal((await state(page)).whole, false, 'in the view itself it is a switch');
  await run(page, 'layer:items');
  s = await state(page);
  assert.deepEqual([s.view, s.items], ['plan', false]);
  assert.equal(await toast(page), 'Now showing Plan.');
  await run(page, 'layer:items');
  assert.equal((await state(page)).items, true);
  await go(page, 'site', 'floor');
  await run(page, 'light-levels');
  s = await state(page);
  assert.deepEqual([s.level, s.view, s.tool], ['ground', 'plan', 'select']);
  await page.locator('.light-card').waitFor();
  await shot(page, '1280-light-levels');
  await run(page, 'light-levels');
  await page.locator('.light-card').waitFor({ state: 'hidden' });
  await run(page, 'coverage');
  assert.match(await toast(page), /./);
  await run(page, 'label:terrain-runoff');
  await page.locator('.runoff-card').waitFor();
  assert.equal((await state(page)).level, 'site');
  await run(page, 'label:terrain-runoff');
  await page.locator('.runoff-card').waitFor({ state: 'hidden' });
  // a reason that asks for a selection stays
  await ask(page, 'turn 90');
  assert.match(await row(page, 'turn').innerText(), /Select one piece of furniture, one roof or one garden shape first/);
  await page.keyboard.press('Escape');

  // --- nothing under way is interrupted -----------------------------------------------------------------------------------
  await go(page, 'ground', 'plan');
  await run(page, 'tool:walls');
  const c = (await page.locator('#viewport > canvas').boundingBox())!;
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2 + 40);
  const drawing = () => page.locator('#drawing-guide button', { hasText: 'Cancel' }).isEnabled();
  assert.equal(await drawing(), true);
  for (const id of ['tool:building', 'whole', 'view:floor', 'floor:upper', 'undo', 'menu-new', 'rename-house']) {
    await ask(page, '>');
    assert.match(await row(page, id).innerText(), /Finish or cancel what you are drawing first|Nothing to undo/, id);
  }
  await ask(page, 'building');
  await page.keyboard.press('Enter');
  assert.equal(await toast(page), 'Finish or cancel what you are drawing first');
  await ask(page, 'blue sofa');
  await page.locator('#find .find-row[data-id=sofa]').click();
  assert.equal(await toast(page), 'Finish or cancel what you are drawing first');
  await ask(page, 'zoom in');
  await page.keyboard.press('Enter');
  s = await state(page);
  assert.deepEqual([s.level, s.view, s.tool, await drawing()], ['ground', 'plan', 'walls', true], 'the wall is still being drawn');
  await page.keyboard.press('Escape');
  await page.locator('#tools [data-tool=select]').click();

  // --- every row for what is inside a panel runs: from the site in 3D, where none of it is on screen ------------------------
  const { SECTIONS } = await import('../../src/app/command-panels.ts');
  for (const x of SECTIONS) {
    await go(page, x.level === 'site' ? 'ground' : 'site', 'floor');
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); document.querySelector('#toast')!.textContent = ''; });
    await run(page, x.id);
    const where = whereIs(x.id);
    // no Home Assistant and no kept rule in this house: said, in the window
    if (x.id === 'kept-rules' || x.id === 'ha-links') { assert.match(await toast(page), /nothing to show there yet/, x.id); await closeSettings(page); continue; }
    if (categoryOf(x.id)) {                             // in House settings (#868), over whatever is on show
      await page.locator(`#house-settings [data-settings="${x.id}"]`).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement!.closest<HTMLElement>('[data-settings]')?.dataset.settings), x.id);
      await closeSettings(page);
      continue;
    }
    // this house has no private file and a flat plot: said, in Contents (#868)
    if (x.id === 'inventory' || x.id === 'ground-points') { assert.match(await toast(page), /nothing to show there yet/, x.id); continue; }
    const home = where === 'studies' ? '.study-card' : '#properties';
    await page.waitForFunction((h) => !!document.activeElement?.closest(h), home).catch(() => assert.fail(`${x.id}: the keyboard is not on it`));
    const at = await page.evaluate((h) => { const e = document.activeElement as HTMLElement, r = e.getBoundingClientRect(), p = (h === '#properties' ? document.querySelector('#panel-body')! : e.closest(h)!).getBoundingClientRect(), tabs = document.querySelector('#panel-tabs')!.getBoundingClientRect();
      return { inside: !!e.closest(h), seen: tabs.top >= document.querySelector('#toolbar')!.getBoundingClientRect().bottom - 1 && r.height > 0 && r.top >= p.top - 1 && r.bottom <= p.bottom + 1, open: !e.closest('details:not([open])'), said: document.querySelector('#toast')!.textContent! }; }, home);
    assert.deepEqual([x.id, at.inside, at.seen, at.open], [x.id, true, true, true]);
    if (!x.level) assert.doesNotMatch(at.said, /Now showing/, `${x.id}: at every level, so the one on show stays`);
    else assert.match(at.said, x.level === 'site' ? /Now showing Whole plot/ : /Now showing Ground floor/, x.id);
  }
  await go(page, 'site', 'plan');
  await run(page, 'design-rules');
  await page.locator('dialog.design-rules').waitFor();
  await page.keyboard.press('Escape');
  const value = (sel: string) => page.evaluate((q) => (document.querySelector(q) as HTMLInputElement | null)?.value, sel);
  const real = '#realistic-bar [data-real=';
  await run(page, 'sun-date');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.real), 'date');
  assert.equal((await state(page)).view, 'floor');
  for (const w of ['rain', 'snow', 'cloudy', 'clear']) { await run(page, `weather:${w}`); assert.equal(await value(`${real}weather]`), w); }
  await run(page, 'season');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.real), 'season');
  for (const m of ['on', 'off', 'time']) { await run(page, `lamps:${m}`); assert.equal(await page.locator(`${real}lamps-${m}]`).getAttribute('aria-pressed'), 'true'); }
  await run(page, 'map');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('#show-list #around-menu')), true);
  await run(page, 'sun-hours');
  await page.locator('.study-card[data-study=sun]').waitFor();
  await shot(page, '1280-sun-hours');
  await run(page, 'sun-hours');
  await page.locator('.study-card[data-study=sun]').waitFor({ state: 'hidden' });
  await run(page, 'realistic');
  assert.equal(await page.locator('#realistic').getAttribute('aria-pressed'), 'false');
  await run(page, 'video');
  assert.equal(await page.locator('#views-menu').isVisible(), true);
  await run(page, 'save-view');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'views-input');
  await page.keyboard.press('Escape');
  await ask(page, 'tour');
  assert.match(await row(page, 'tour').innerText(), /Save two views to make a tour/);
  await run(page, 'turntable');
  await page.locator('#film-stop').click();
  await page.locator('#views-close').click();
  await go(page, 'ground', 'floor');
  await run(page, 'plan-layers');
  assert.equal(await page.locator('#plan-layers .layer-menu').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#show-list').isHidden(), true);
  await run(page, 'pick:rooms');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.activeLayer), 'rooms');
  await run(page, 'split');
  assert.equal(await page.locator('#split-3d').count(), 1);
  await run(page, 'split');
  await run(page, 'settings');
  assert.equal(await page.locator('#settings-menu').isVisible(), true);
  await page.keyboard.press('Escape');
  await run(page, 'search');
  assert.equal(await page.locator('#find-input').inputValue(), '>');
  await page.keyboard.press('Escape');
  assert.equal(await yaml(page), before, 'looking for things changes nothing in the house');

  // --- from Render: back to the editor, and the box is there -----------------------------------------------------------------
  await page.locator('#render-button').click();
  await page.waitForFunction(() => document.body.classList.contains('rendering'));
  await page.locator('#find-button').click();
  await page.locator('#find-input').waitFor();
  assert.equal(await page.evaluate(() => document.body.classList.contains('rendering')), false);
  await page.keyboard.press('Escape');

  // --- the field in the top bar at every width, with a long name, unsaved, Tasks and Chat --------------------------------------
  const edited = async (p: Page) => {
    await p.evaluate(() => {
      const { ed } = (window as any).studio;
      ed.edit((d: any) => d.set(['floors', 1, 'name'], 'Loft'));
      for (const id of ['tasks-button', 'chat-button']) document.getElementById(id)!.hidden = false;
      document.getElementById('tasks-button')!.append(Object.assign(document.createElement('span'), { className: 'task-count', textContent: '156' }));
    });
    await ready(p);
  };
  await bar(page, 'en 1280', /^Search or run a command/);
  await edited(page);
  await run(page, 'undo-history');
  assert.equal(await page.locator('#undo-list').isVisible(), true);
  await page.keyboard.press('Escape');
  for (const width of [1280, 1100, 900, 821]) {
    await page.setViewportSize({ width, height: 860 });
    await bar(page, `en ${width}`, width > 1200 ? /^Search or run a command/ : width > 1000 ? /^Search or/ : /^Search/);
    await shot(page, `${width}-bar`);
  }
  await page.context().close();
  const sv = await open(1280, 860, 'sv');
  await words(sv, SV, 'sv');
  await edited(sv);
  for (const width of [1280, 1100, 900, 821]) {
    await sv.setViewportSize({ width, height: 860 });
    await bar(sv, `sv ${width}`, width > 1200 ? /^Sök eller kör ett kommando/ : /^Sök/);
  }
  await sv.context().close();

  // --- a phone: the field with words, no keys on any row ------------------------------------------------------------------------
  for (const [lang, said] of [['en', /^Search or command$/], ['sv', /^Sök eller kommando$/]] as const) {
    const phone = await open(390, 780, lang, true, 'floor');
    // nothing to save yet: Save is not there on a phone
    assert.match(await phone.locator('#find-button').innerText(), said);
    await phone.locator('#find-button').tap();
    await phone.locator('#find-input').fill('>');
    assert.equal(await phone.locator('#find kbd').evaluateAll((l) => l.filter((e) => e.getClientRects().length).length), 0, 'no keys without a keyboard');
    await phone.locator('#find-input').fill('');
    await shot(phone, `390-${lang}-empty`);
    const over = await phone.evaluate(() => { const o = document.querySelector<HTMLElement>('#find-out')!, b = document.querySelector('#find')!.getBoundingClientRect(); return [o.scrollWidth - o.clientWidth, b.left >= 0 && b.right <= 390, [...document.querySelectorAll('.cmd-kind')].every((k) => k.getBoundingClientRect().height >= 40)]; });
    assert.deepEqual(over, [0, true, true]);
    await phone.locator('#find .cmd-kind[data-kind=see]').tap();
    await phone.locator('#find .cmd-back').tap();
    await phone.locator('#find .cmd-kind[data-kind=see]').tap();
    await row(phone, 'plan-layers').tap();
    await ready(phone);
    assert.equal(await phone.locator('#plan-layers .layer-menu').isVisible(), true);
    await edited(phone);
    await bar(phone, `${lang} 390`, /^(Search|Sök)?$/);
    await shot(phone, `390-${lang}-bar`);
    await run(phone, 'undo-history');
    assert.equal(await phone.locator('#undo-list').isVisible(), true);
    await phone.context().close();
  }

  assert.deepEqual(errors, []);
  console.log('palette: ok');
} finally {
  await browser.close();
  server.stop(true);
}
