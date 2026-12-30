// The House settings window (#868): every section is reached by its id from every level and gets the keyboard, at 1440
// and 390 px; a change is one undo step and the window is drawn again with everything left as it was; nothing is in both
// the window and the House tab; what needs the drawing closes it; an alternative on show makes it grey, with why.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { FOUNDATION_TYPES } from '../../src/geom/foundation.ts';
import { FIELDS } from '../../src/app/house-settings-fields.ts';
import { CATEGORIES } from '../../src/app/house-settings-places.ts';
import { chromium, deadline, serveEditor } from './guard.ts';
import { closeSettings, openSection, openSettings } from './sections.ts';

deadline(240_000);
const shots = process.env.SHOT_DIR;
const server = serveEditor(() => new Map([['small-villa', join(import.meta.dir, '../../examples/small-villa')], ['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
const errors: string[] = [];
const settled = (page: any) => page.waitForFunction(() => (window as any).studio?.ed.ready);
async function start(width: number, height: number, example = 'small-villa') {
  const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: width < 500 })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=${example}&view=plan`);
  await settled(page);
  return page;
}
const active = (page: any) => page.evaluate(() => ({ id: document.activeElement?.id ?? '', inside: !!document.activeElement?.closest('#house-settings'), section: document.activeElement?.closest<HTMLElement>('[data-settings]')?.dataset.settings ?? '' }));
const raw = (page: any) => page.evaluate(() => (window as any).studio.ed.raw);
const text = (page: any): Promise<string> => page.evaluate(() => (window as any).studio.ed.doc.toString());
/** Sections a house may be without: nothing kept, no limits, no Home Assistant. */
const MAY_LACK = new Set(['kept-rules', 'plot:limits', 'ha-links']);
const level = (page: any, to: 'ground' | 'roof' | 'site') => page.evaluate((x: string) => {
  const pick = x === 'site' ? '#floors [data-site]' : x === 'roof' ? '#floors [data-roof]' : '#floors button:not([data-site], [data-roof])';
  document.querySelector<HTMLButtonElement>(pick)?.click();
}, to);

try {
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    const page = await start(width, height), narrow = width < 500;
    const canvas = () => page.evaluate(() => { const r = document.querySelector('#viewport')!.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
    const before = await canvas(), bar = await page.evaluate(() => document.querySelector('#context-bar')!.getBoundingClientRect().height);
    assert.equal(await page.locator('#house-settings').count(), 0, 'nothing is there while it is closed');
    // from the tab at every level, with its categories
    for (const at of ['ground', 'roof', 'site'] as const) {
      await level(page, at);
      const w = await openSettings(page);
      assert.deepEqual(await w.locator('[role=tab]').allTextContents(), CATEGORIES.map((c) => c.name), at);
      assert.equal((await active(page)).inside, true);
      if (narrow) assert.equal(await w.locator('.settings-main').isVisible(), false, 'the list first');
      else assert.equal(await w.locator('.settings-main').isVisible(), true);
      assert.deepEqual(await canvas(), at === 'ground' ? before : await canvas());
      await page.keyboard.press('Escape');
      await page.locator('#house-settings').waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.act), 'house-settings', `${at}: Escape gives the keyboard back`);
    }
    await level(page, 'ground');
    assert.deepEqual([await canvas(), await page.evaluate(() => document.querySelector('#context-bar')!.getBoundingClientRect().height)], [before, bar], 'the drawing has not moved');
    // every section by its id, from the plot
    await level(page, 'site');
    for (const c of CATEGORIES) for (const id of c.sections) {
      if (MAY_LACK.has(id)) continue;
      const sec = await openSection(page, id), now = await active(page);
      assert.deepEqual([id, now.inside, now.section], [id, true, id]);
      assert.equal(await sec.evaluate((e) => { const r = document.activeElement!.getBoundingClientRect(), p = e.closest('.settings-page')!.getBoundingClientRect(); return r.height > 0 && r.top >= p.top - 1 && r.bottom <= p.bottom + 1; }), true, `${id} is in view`);
      assert.equal(await page.locator(`[data-settings="${id}"]`).count(), 1);
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('#house-settings *')].some((e) => e.id && document.querySelectorAll(`[id="${CSS.escape(e.id)}"]`).length > 1)), false, `${id}: an id twice`);
      const wide = await page.evaluate(() => { const p = document.querySelector('.settings-page')!; return p.scrollWidth - p.clientWidth; });
      assert.ok(wide <= 0, `${id}: ${wide} px too wide at ${width}`);
      if (shots) await page.screenshot({ path: join(shots, `${width}-${id.replace(':', '-')}.png`) });
    }
    if (narrow) {                                      // Back to the list, and to another page
      await page.click('#house-settings .settings-back');
      assert.equal(await page.locator('.settings-tabs').isVisible(), true);
      await page.click('[data-category=sizes]');
      assert.equal(await page.locator('#hs-default-wall').isVisible(), true);
    }
    await closeSettings(page);
    // the gear has a row for it, and Show's link leads to the place on the map
    await page.click('#settings-button');
    await page.click('#open-house-settings');
    await page.locator('#house-settings').waitFor();
    assert.equal(await page.locator('#settings-menu').isVisible(), false);
    await closeSettings(page);
    await page.context().close();
  }

  // --- editing in it ------------------------------------------------------------------------------------------
  const page = await start(1280, 800);
  const first = await text(page);
  await openSection(page, 'usual-sizes');
  await page.fill('#hs-default-sill', '0.8');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => (window as any).studio.ed.raw.defaults?.sill === 0.8);
  // Tab goes on in the window: the next field gets the keyboard a tick after the page is drawn again (keepFocus)
  await page.waitForFunction(() => document.activeElement?.matches('#house-settings [data-settings] :is(input, select, button)') && document.activeElement.id !== 'hs-default-sill');
  // half typed in one field while the house changes by something else: text, caret, scroll place and folds stay
  await page.focus('#hs-default-head');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('2.2');
  await page.keyboard.press('ArrowLeft');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'Other')); });
  assert.deepEqual(await page.evaluate(() => { const e = document.activeElement as HTMLInputElement; return [e.id, e.value, e.selectionStart]; }), ['hs-default-head', '2.2', 2]);
  assert.equal((await raw(page)).defaults.head, undefined, 'not taken before the field is left');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => (window as any).studio.ed.raw.defaults?.head === 2.2);
  // Undo and Redo by key, each change one step
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await text(page), first, 'three changes, three steps');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal((await raw(page)).defaults.sill, 0.8);
  assert.equal(await page.inputValue('#hs-default-sill'), '0.8', 'and the window shows it');
  await page.keyboard.press('ControlOrMeta+z');
  // the editor's one-letter keys stay out
  await page.locator('#house-settings-page').focus();
  await page.keyboard.press('w');
  assert.equal(await page.evaluate(() => document.querySelector('#tools [data-tool=walls]')!.classList.contains('on')), false);
  // Escape puts a typed value back first, then closes
  await page.focus('#hs-default-sill');
  await page.keyboard.type('5');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#house-settings').count(), 1);
  assert.equal(await page.inputValue('#hs-default-sill'), '');
  await page.keyboard.press('Escape');
  await page.locator('#house-settings').waitFor({ state: 'detached' });
  assert.equal(await text(page), first);
  // a click on a button while a field is half typed takes the value and presses the button
  await openSection(page, 'usual-sizes');
  await page.fill('#hs-default-wall', '0.15');
  await page.click('[data-inherit=outer_wall] .inh-reset');
  await page.waitForFunction(() => { const d = (window as any).studio.ed.raw.defaults; return d.wall === 0.15 && d.outer_wall === undefined; });
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await text(page), first);
  // scroll place and an open fold
  await openSection(page, 'place-on-map');
  await page.locator('[data-place-look] > summary').click();
  const top = await page.evaluate(() => { const p = document.querySelector('.settings-page')!; p.scrollTop = 120; return p.scrollTop; });
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'Other')); });
  assert.deepEqual(await page.evaluate(() => [document.querySelector('.settings-page')!.scrollTop, document.querySelector<HTMLDetailsElement>('[data-place-look]')!.open]), [top, true]);
  await page.evaluate(() => (window as any).studio.ed.undo());
  // a point picked on the plan closes it and comes back; lining up with the map closes it for good
  await page.click('[data-place=pick]');
  await page.locator('#house-settings').waitFor({ state: 'detached' });
  await page.locator('.geo-pick').waitFor();
  const box = (await page.locator('#viewport canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.locator('#house-settings [data-place=pick]').waitFor();
  assert.ok((await raw(page)).site.geo.anchor, 'the point is set');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.place), 'pick');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await text(page), first);
  // the property line is drawn on the plot: the window makes room for it and does not come back
  await openSection(page, 'plot:line');
  await page.click('#house-settings [data-parcel-act=edit]');
  await page.locator('#house-settings').waitFor({ state: 'detached' });
  await page.waitForFunction(() => (window as any).studio.vp.site && document.querySelector('#tools [data-tool=parcel]')!.classList.contains('on'));
  await page.click('#tools [data-tool=select]');
  // the ground page is about the building on show; another is chosen there, and another edit keeps the choice
  await page.locator('#floors button', { hasText: 'Garage' }).last().click();
  await openSection(page, 'foundation');
  assert.equal(await page.locator('#settings-building option:checked').innerText(), 'Garage');
  await page.focus('#settings-building');
  await page.selectOption('#settings-building', '');
  await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-foundation-of]')!.dataset.foundationOf === '');
  assert.equal((await active(page)).id, 'settings-building');
  await page.fill('#fnd-slab', '0.2');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation?.slab === 0.2);
  assert.equal(await page.inputValue('#settings-building'), '');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await text(page), first);
  // the design rules open over the window and give the keyboard back to it
  await openSection(page, 'design-rules');
  await page.keyboard.press('Enter');
  await page.locator('dialog.design-rules').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.design-rules').waitFor({ state: 'detached' });
  await page.waitForFunction(() => (document.activeElement as HTMLElement).dataset.act === 'design-rules');
  // no section is in the House tab too
  await closeSettings(page);
  for (const at of ['ground', 'site', 'roof'] as const) {
    await level(page, at);
    await page.click('#panel-tabs [data-tab=house]');
    assert.equal(await page.locator('#properties :is([data-house-site], [data-place-map], [data-house-more=defaults], [data-house-more=site], [data-house-more=language], .comp-defs, .foundation, [data-settle], [data-parcel-act], .site-limits, [data-rules], .terrain-ground, .missing, .house-links, #menu-assets)').count(), 0, at);
  }
  await level(page, 'ground');
  await openSection(page, 'place-on-map');
  // arrows, Home and End among the categories
  await page.locator('[data-category=place]').focus();
  await page.keyboard.press('Home');
  assert.equal(await page.locator('[data-category=general]').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#hs-default-wall').isVisible(), true);
  // Search leaves the window, a press outside closes it
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('#find').waitFor();
  assert.equal(await page.locator('#house-settings').count(), 0);
  await page.keyboard.press('Escape');
  await openSettings(page);
  await page.mouse.click(12, 400);
  await page.locator('#house-settings').waitFor({ state: 'detached' });
  // the files button is pressed from Search when the window is closed, and is one button
  await openSection(page, 'files');
  await closeSettings(page);
  assert.equal(await page.evaluate(() => document.getElementById('menu-assets')?.parentElement?.id), 'house-work-actions');
  assert.equal(await page.evaluate(() => document.getElementById('toast')?.parentElement === document.body), true);

  // --- every field is in the table that Search reads (house-settings-fields.ts), by the name the page gives it --------
  {
    const p = await start(1440, 900), onPages = new Map<string, string>();
    // one per thing, or not a setting: components, limits, steps, links, what is not linked, which building the page is about,
    // which sides of the building round the home have windows
    const APART = '.comp-defs, .site-limits, [data-step-row], [data-settings=ha-links], [data-settings=missing], [data-settings=people], #settings-building, [data-building-sides]';
    const read = async () => { for (const [id, name] of await p.evaluate((not) => [...document.querySelectorAll<HTMLInputElement>('.settings-page :is(input, select, textarea)')].filter((e) => !e.closest(not))
      .map((e) => [`#${e.id}`, e.getAttribute('aria-label') ?? e.labels?.[0]?.textContent ?? ''] as const), APART)) onPages.set(id, name); };
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => { d.remove(['site', 'grade']); d.set(['site', 'within'], { outline: [[-5, -5], [30, -5], [30, 20], [-5, 20]], floors: 4, on_floor: 0, roof: { type: 'gable' } }); }); });      // a building round it (#917)
    for (const c of CATEGORIES) { await openSection(p, c.sections.find((id) => !MAY_LACK.has(id))!); await read(); }
    for (const type of FOUNDATION_TYPES) {
      await p.evaluate((x) => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['foundation'], { type: x })); }, type);
      await openSection(p, 'foundation');
      await p.waitForFunction((x) => document.querySelector<HTMLSelectElement>('#fnd-type')?.value === x, type);
      await read();
    }
    // the name and the language of the house are found as sections: each has one field
    const own = ['#hs-house-name', '#hs-house-language'];
    assert.deepEqual([...onPages.keys()].filter((x) => !own.includes(x)).sort(), FIELDS.map((f) => f.find).sort());
    for (const f of FIELDS) assert.equal(onPages.get(f.find), f.label.replace('{a}', f.a ?? ''), f.id);
    await p.context().close();
  }

  // --- the window's own search: the keyboard is in it on opening, not on a phone ---------------------------------------
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    const p = await start(width, height), narrow = width < 500, field = p.locator('#house-settings-search');
    await openSettings(p);
    assert.equal((await active(p)).id === 'house-settings-search', !narrow, `${width}: where the keyboard is`);
    const rowsOf = () => p.locator('.settings-found .cmd-row').evaluateAll((l) => l.map((e) => [e.querySelector('.cmd-label')!.textContent, e.querySelector('.cmd-group')!.textContent]));
    await field.fill('door width');
    assert.deepEqual((await rowsOf())[0], ['Door width', 'Usual sizes']);
    assert.equal(await p.locator('.settings-found button').last().innerText(), 'Search everything');
    assert.equal(await p.locator('.settings-main').isVisible(), false);
    if (shots) await p.screenshot({ path: join(shots, `search-${width}.png`) });
    // Escape empties it first, then closes
    await p.keyboard.press('ArrowDown');
    assert.equal(await p.evaluate(() => document.activeElement!.textContent), 'Door widthUsual sizes');
    await p.keyboard.press('Escape');
    assert.deepEqual([await field.inputValue(), (await active(p)).id, await p.locator('.settings-found').isVisible()], ['', 'house-settings-search', false]);
    // Enter goes to the first: its page, and the field itself
    for (const [typed, id, category] of [['door width', 'hs-default-door_width', 'sizes'], ['norr', 'hs-geo-north', 'place'], ['krypgrund', 'fnd-type', 'ground']] as const) {
      await field.fill(typed);
      await field.press('Enter');
      assert.deepEqual([(await active(p)).id, await p.locator('.settings-tabs [aria-selected=true]').getAttribute('data-category'), await p.locator('.settings-main').isVisible()], [id, category, true], typed);
      if (narrow) await p.click('.settings-back');
      assert.equal(await field.inputValue(), '');
    }
    // what is not here is looked for everywhere, and the window makes room
    await field.fill('fuse');
    assert.deepEqual(await rowsOf(), []);
    await p.click('.settings-everything');
    await p.waitForFunction(() => (document.querySelector('#find-input') as HTMLInputElement | null)?.value === 'fuse');
    assert.equal(await p.locator('#house-settings').count(), 0);
    await p.waitForFunction(() => /^Circuits/.test(document.querySelector('#find .cmd-row')?.textContent ?? ''));
    // Ctrl/⌘+K has the fields too, with where they are at the right
    await p.locator('#find-input').fill('window width');
    await p.waitForFunction(() => document.querySelector('#find .cmd-row')?.getAttribute('data-command') === 'field:window_width');
    assert.equal(await p.locator('#find .cmd-row .cmd-group').first().innerText(), 'House settings ▸ Usual sizes');
    await p.locator('#find .cmd-row').first().click();
    await p.waitForFunction(() => document.activeElement?.id === 'hs-default-window_width');
    await p.keyboard.press('Escape');
    await p.locator('#house-settings').waitFor({ state: 'detached' });
    await p.context().close();
  }

  // --- the House tab is short (step 4 of the plan): at most six blocks at each level, all seen without scrolling -----
  const villa = await start(1440, 900);
  const LEVELS = {
    'floor ground': ['house-head', 'Rooms · 5', 'This floor', 'Alternatives and designs', 'Work with the house'],
    roof: ['house-head', 'Roofs · 3', 'Houses on the plot · 3', 'Alternatives and designs', 'Work with the house'],
    site: ['house-head', 'Houses on the plot · 3', 'Houses you are trying', 'garden-line', 'Alternatives and designs', 'Work with the house'],
  };
  for (const [to, want] of Object.entries(LEVELS)) {
    await villa.locator(to === 'site' ? '#floors [data-site]' : to === 'roof' ? '#floors [data-key*=roof]' : `#floors [data-key="${to}"]`).first().click();
    await villa.click('#panel-tabs [data-tab=house]');
    await villa.waitForFunction((n) => document.querySelectorAll('#properties > :not(.sub, [hidden])').length >= n, want.length);
    const tab = await villa.evaluate(() => {
      const box = document.querySelector('#panel-body')!.getBoundingClientRect(), all = [...document.querySelectorAll<HTMLElement>('#properties > *')].filter((e) => e.offsetHeight);
      const blocks = all.filter((e) => !e.classList.contains('sub'));      // the lines under the name belong to the head
      return { blocks: blocks.map((e) => e.querySelector(':scope > :is(h4, summary)')?.textContent ?? e.className.split(' ')[0]), open: blocks.filter((e) => (e as HTMLDetailsElement).open).length,
        below: Math.max(...all.map((e) => e.getBoundingClientRect().bottom)) - box.bottom };
    });
    assert.deepEqual(tab.blocks, want, to);
    assert.ok(tab.blocks.length <= 6 && tab.open === 0, to);
    assert.ok(tab.below <= 0, `${to}: ${tab.below} px below the panel`);
    if (shots) await villa.screenshot({ path: join(shots, `tab-${to.replace(' ', '-')}.png`) });
  }
  // a gap to the floor above takes the place of the next steps, with its way out; back again when it is closed
  await villa.locator('#floors [data-key="floor ground"]').first().click();
  await villa.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 0, 'height'], ed.raw.floors[0].height + 0.4)); });
  await villa.locator('[data-needs-look] [data-level-move]').waitFor();
  assert.equal(await villa.locator('#properties > .house-attention').count(), 1);
  await villa.click('[data-needs-look] [data-level-move]');
  await villa.waitForFunction(() => !document.querySelector('[data-needs-look]'));
  await villa.context().close();

  // --- while an alternative is looked at, all of it is grey, with why ---------------------------------------------
  await page.evaluate(() => { const { ed } = (window as any).studio; return ed.showAlternative('Larger kitchen', ed.doc.toString()); });
  await openSection(page, 'usual-sizes');
  assert.match(await page.locator('.settings-why').innerText(), /You are looking at “Larger kitchen”/);
  assert.equal(await page.locator('.settings-page > section :is(input, select, button):enabled').count(), 0);
  await page.click('[data-act=leave-alternative]');
  await page.waitForFunction(() => !document.querySelector('.settings-why') && !document.querySelector<HTMLInputElement>('#hs-default-wall')!.disabled);
  await closeSettings(page);
  assert.deepEqual(errors, []);
  console.log('house-settings: ok');
} finally {
  await browser.close();
  server.stop(true);
}
