// #757: one History button (this session, since saving, earlier versions), File with files only, and the House tab's
// House tab's work buttons and Settings with what was under File ▸ Project: from their places, from Search, by keyboard and on
// a phone, in English and Swedish. The steps themselves: undo-list.ts; the dialogs: changes.ts, versions.ts.
// bun test/browser/history.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { closeSettings, openSection } from './sections.ts';
import { pressStudy } from './studies-open.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'history-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: The long house at the end of the lane by the lake
site:
  plot: [-10, -10, 20, 18]
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:   # keep this comment
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms: [{key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}]
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
      - {id: table, type: table, name: Dining table, at: [5, 4], rot: 0}
  - {id: roof, name: Roof, kind: roof, roofs: [{type: gable, points: [[0, 0], [8, 0], [8, 6], [0, 6]], z: 2.5, pitch: 30}]}
`);
const EXAMPLES = ['lakeside', 'bungalow'];
const server = serveEditor(() => new Map(EXAMPLES.map((n) => [n, dir])), 0, true, join(dir, 'tasks'));      // its own versions and wishes; no one's real tasks
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
async function open(width: number, height: number, o: { language?: string; touch?: boolean; dark?: boolean; ha?: boolean; online?: boolean; view?: string } = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: o.dark ? 'dark' : 'light', ...(o.touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), o.language ?? 'en');
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  // the local server's own versions; as the online editor: without
  await page.route('**/api/features', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...await res.json(), ha: !!o.ha, versions: !o.online } }); });
  await page.goto(server.url + `?example=lakeside&view=${o.view ?? 'plan'}`);
  await ready(page);
  return page;
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const edit = async (page: Page, change: string) => {
  assert.ok(await page.evaluate((c) => (window as any).studio.ed.edit(new Function('d', c) as (d: any) => void), change));
  await ready(page);
};
const save = (page: Page) => page.evaluate(() => { const ed = (window as any).studio.ed; return ed.save(false, async (s: any) => ({ kind: 'written', handle: s.handle })); });
const focused = (page: Page) => page.evaluate(() => { const e = document.activeElement as HTMLElement; return e.dataset.pos ?? (e.id || (e.dataset.tab ? `tab ${e.dataset.tab}` : e.tagName)); });
const seen = (page: Page, sel: string) => page.locator(sel).isVisible();
const note = (page: Page, part: 'session' | 'saving' | 'versions') => page.locator(`#undo-list .hl-${part} .hl-note`).innerText();
const history = async (page: Page) => {
  if (await seen(page, '#undo-list-button')) await page.click('#undo-list-button');
  else { await page.tap('#file-button'); await page.tap('#menu-history'); }
  await page.waitForFunction(() => !/^(Reading…|Läser…|)$/.test(document.querySelector('.hl-versions .hl-note')!.textContent!));
};
const search = async (page: Page, id: string) => {
  if (!await page.locator('#find').count()) await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('>');
  const row = page.locator(`#find .cmd-row[data-command="${id}"]`).first();
  const home = await row.locator('.cmd-group').textContent().catch(() => null);
  await row.evaluate((e) => (e as HTMLElement).click());
  return home;
};
const level = async (page: Page, to: 'site' | 'roof' | 'floor') => {
  await page.evaluate((l) => { const s = (window as any).studio; if (l === 'site') s.setSite(); else if (l === 'floor') s.setFloor(0); else document.querySelector<HTMLElement>('#floors [data-roof]')?.click(); }, to);
  await ready(page);
  await page.click('#panel-tabs [data-tab=house]');
};
/** The top bar is one row, every button on screen and none over another. */
async function bar(page: Page, what: string): Promise<string[]> {
  const r = await page.evaluate(() => {
    const all = [...document.querySelectorAll('#toolbar > :not(.file-wrap, .spacer, #host-actions), #toolbar .file-wrap > button')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => ({ name: e.id || e.className, r: e.getBoundingClientRect() }));
    return { high: document.querySelector('#toolbar')!.getBoundingClientRect().height, names: all.map((a) => a.name),
      wrong: all.flatMap((a, i) => [...(a.r.right > innerWidth + 0.5 || a.r.left < 0 ? [`${a.name} is off the screen`] : []),
        ...all.slice(i + 1).filter((b) => a.r.right > b.r.left + 0.5 && b.r.right > a.r.left + 0.5).map((b) => `${a.name} over ${b.name}`)]) };
  });
  assert.deepEqual(r.wrong, [], what);
  assert.ok(r.high < 56, `${what}: one row (${r.high} px)`);
  return r.names;
}
const MOVED = ['menu-alternatives', 'menu-renovation', 'menu-quantities', 'menu-measure', 'menu-wishes', 'menu-assets', 'changes', 'menu-versions', 'menu-ha', 'menu-designer'];

try {
  const page = await open(1280, 800);
  const before = await page.evaluate(() => (window as any).studio.ed.doc.toString());

  // --- File: files only, all in sight at 1280 x 800 -----------------------------------------------------------------
  await page.click('#file-button');
  await page.waitForTimeout(200);          // recent, kept and drafts are read after it opens
  const file = await page.locator('#file-menu').evaluate((e, moved) => ({ scrolls: e.scrollHeight - e.clientHeight, bottom: e.getBoundingClientRect().bottom,
    heads: [...e.querySelectorAll(':scope > [role=group] > .head:first-child')].map((x) => x.textContent), moved: moved.filter((id) => e.querySelector(`#${id}`)) }), MOVED);
  assert.deepEqual({ ...file, bottom: file.bottom <= 800 }, { scrolls: 0, bottom: true, heads: ['Open', 'Save', 'Export'], moved: [] });
  // and with a recent list and as many rows of drafts as it shows at first
  assert.ok(await page.evaluate(() => {
    const row = (to: string) => document.querySelector(to)!.append(document.querySelector('#menu-new')!.cloneNode(true));
    row('#menu-recent');
    document.querySelector('#menu-drafts')!.append(document.createElement('hr'), Object.assign(document.createElement('div'), { className: 'head', textContent: 'Unsaved drafts' }));
    for (let i = 0; i < 3; i++) row('#menu-drafts');
    const menu = document.querySelector('#file-menu')!, fits = menu.scrollHeight <= menu.clientHeight && menu.getBoundingClientRect().bottom <= 800;
    for (const e of document.querySelectorAll('#menu-recent, #menu-drafts')) e.replaceChildren();
    return fits;
  }), 'with recent and drafts');
  assert.equal(await seen(page, '#menu-history'), false, 'the bar has the History button');
  await shot(page, 'file-1280-en');
  await page.keyboard.press('Escape');

  // --- History in a house just opened: every part says what it has -----------------------------------------------------
  await history(page);
  assert.equal(await page.locator('#undo-list h3').allInnerTexts().then((l) => l.map((x) => x.toLowerCase()).join()), 'this session,since saving,earlier versions');
  assert.deepEqual([await note(page, 'session'), await note(page, 'saving'), await note(page, 'versions')], ['Nothing has been changed since the house was opened.', 'Everything is saved.', 'No versions yet.']);
  assert.deepEqual([await seen(page, '#undo-list ol'), await seen(page, '#changes'), await seen(page, '#menu-versions')], [false, false, true]);
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'menu-versions');
  await page.keyboard.press('Escape');
  assert.deepEqual([await seen(page, '#undo-list'), await focused(page)], [false, 'undo-list-button']);

  // --- edits, by keyboard through the parts, and Changes ------------------------------------------------------------------
  await edit(page, "d.set(['floors', 0, 'furniture', 0, 'at'], [3, 2])");
  await edit(page, "d.set(['floors', 0, 'furniture', 1, 'rot'], 90)");
  await page.focus('#undo-list-button');
  await page.keyboard.press('Enter');
  assert.equal(await note(page, 'saving'), '2 changes are not saved yet.');
  assert.equal(await focused(page), '2', 'the present step');
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'changes');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.changes');
  assert.equal(await page.locator('dialog.changes .saved-here').count(), 0);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.changes', { state: 'detached' });
  assert.equal(await focused(page), 'undo-list-button', 'closing the dialog goes back to History');
  assert.equal(await save(page), 'written');
  await edit(page, "d.set(['floors', 0, 'furniture', 1, 'at'], [5, 3])");
  await history(page);
  assert.equal(await note(page, 'saving'), '1 change is not saved yet.');
  await page.click('#changes');
  assert.match(await page.locator('dialog.changes').innerText(), /table[\s\S]*Saved here: the changes below are saved\.[\s\S]*Undo 2 edits[\s\S]*Undo 3 edits/);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).studio.ed.undo(2));
  await ready(page);
  await history(page);
  assert.equal(await note(page, 'saving'), '1 saved change is taken back; that is not saved yet.');
  await page.keyboard.press('Escape');

  // --- a version: kept in the dialog, then in the list, which opens the dialog at it ----------------------------------------
  await history(page);
  await page.click('#menu-versions');
  await page.locator('.ver-save input').fill('Before the winter');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.ver-list button');
  await page.click('.versions-dialog header button');
  await page.waitForSelector('.versions-dialog', { state: 'detached' });
  await edit(page, "d.set(['floors', 0, 'furniture', 0, 'at'], [3.5, 2])");
  await history(page);
  assert.match(await page.locator('#undo-list [data-version]').innerText(), /^Before the winter/);
  await shot(page, 'history-1280-en');
  await page.click('#undo-list [data-version]');
  await page.waitForFunction(() => document.querySelector('.ver-look h3')?.textContent === 'Before the winter');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.versions-dialog', { state: 'detached' });

  // --- the end of the House tab: the same on a floor, at the site and at the roof, each thing once ------------------------------------
  const rows = () => page.locator('#properties > .alts > summary, .house-work button:visible').evaluateAll((l) => l.map((e) => e.textContent!.trim()));
  await level(page, 'floor');
  const all = ['Alternatives and designs', 'Measuring session…', 'Wishes…'];
  await page.waitForSelector('#menu-wishes:not([hidden])');
  assert.deepEqual(await rows(), all);
  for (const id of ['place', 'defaults', 'site', 'language', 'areas']) assert.equal(await page.locator(`#properties [data-house-more=${id}]`).count(), 0, `${id} is in House settings or Studies (#868)`);
  await page.locator('.house-work').scrollIntoViewIfNeeded();
  await shot(page, 'house-1280-en');
  await level(page, 'site');
  assert.deepEqual(await rows(), all, 'at the site');
  await page.click('#properties .alts > summary');
  await page.waitForSelector('#properties .alts .alt-why, #properties .alts [data-act=create]');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.site), true, 'and it stays at the site');
  await page.click('#properties .alts > summary');

  await level(page, 'roof');
  assert.deepEqual([await page.evaluate(() => (window as any).studio.vp.roof), await rows()], [true, all], 'at the roof');
  await level(page, 'site');

  // --- each opens from there ------------------------------------------------------------------------------------------------------
  await page.click('#menu-measure');
  await page.waitForSelector('#measure-panel');
  await page.locator('#measure-panel .measure-close').click();
  assert.equal(await focused(page), 'tab house', 'it has selected what is to be measured: back to the tab it came from');
  await openSection(page, 'files');
  await page.click('#menu-assets');
  await page.waitForSelector('dialog.assets');
  assert.match(await page.locator('dialog.assets header').innerText(), /Files the house uses/);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.assets', { state: 'detached' });
  assert.equal(await focused(page), 'menu-assets');
  await closeSettings(page);
  await page.click('#panel-tabs [data-tab=house]');
  await page.click('#menu-wishes');
  await page.waitForSelector('#wishes-drawer:not(.hidden)');
  await page.keyboard.press('Escape');
  assert.deepEqual([await seen(page, '#wishes-drawer'), await focused(page)], [false, 'menu-wishes']);
  assert.equal(await page.locator('.house-work :is(#menu-renovation, #menu-quantities)').count(), 0, 'in Studies (#868)');
  await pressStudy(page, 'renovation');
  await page.waitForSelector('#menu-renovation-why:not([hidden])');
  assert.match(await page.locator('#menu-renovation-why').innerText(), /no design alternative or dates yet/);
  assert.equal(await seen(page, '#studies-list'), true, 'the list stays, with why under the row');
  await page.keyboard.press('Escape');

  // --- another tab on top: Search opens every one, and says where it lives ----------------------------------------
  const from = async (id: string) => { await page.click('#panel-tabs [data-tab=furniture]'); return search(page, id); };
  assert.equal(await from('menu-assets'), 'House settings ▸ General');
  await page.waitForSelector('dialog.assets');
  await page.keyboard.press('Escape');
  assert.equal(await from('menu-measure'), 'House tab');
  await page.locator('#measure-panel .measure-close').click();
  assert.equal(await from('menu-wishes'), 'House tab');
  await page.waitForSelector('#wishes-drawer:not(.hidden)');
  await page.keyboard.press('Escape');
  for (const [id, sel] of [['menu-alternatives', '.alts > summary']] as const) {
    assert.equal(await from(id), 'House tab', id);
    assert.equal(await page.locator(`#properties ${sel}`).isVisible(), true, id);
  }
  for (const [id, sel, at] of [['place-on-map', '#hs-site-latitude', 'Place on map'], ['usual-sizes', '#hs-default-wall', 'Usual sizes'], ['measured', '[data-settings=measured]', 'General']] as const) {
    assert.equal(await from(id), `House settings ▸ ${at}`, id);
    assert.equal(await page.locator(`#house-settings ${sel}`).isVisible(), true, id);
    await closeSettings(page);
  }
  assert.equal(await from('changes'), 'History');
  await page.waitForSelector('dialog.changes');
  await page.keyboard.press('Escape');
  assert.equal(await from('menu-versions'), 'History');
  await page.waitForSelector('.versions-dialog');
  await page.keyboard.press('Escape');
  assert.equal(await from('undo-history'), 'Top bar');
  assert.equal(await seen(page, '#undo-list'), true);
  await page.keyboard.press('Escape');

  // --- Home Assistant is not in Settings without one -------------------------------------------------------------
  await page.click('#settings-button');
  assert.deepEqual([await seen(page, '#menu-ha'), await seen(page, '#menu-designer')], [false, false]);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).studio.ed.undo((window as any).studio.ed.history.changes.length));
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), before, 'nothing here changed the house');

  // --- the bar at every width, unsaved, with Tasks and Chat -----------------------------------------------------------------------------
  const widths = async (p: Page, lang: string, word: string) => {
    await edit(p, "d.set(['floors', 0, 'furniture', 0, 'at'], [4, 2])");
    await p.evaluate(() => { for (const id of ['tasks-button', 'chat-button']) document.getElementById(id)!.hidden = false;
      document.querySelector('#tasks-button .task-count')?.remove();
      document.getElementById('tasks-button')!.append(Object.assign(document.createElement('span'), { className: 'task-count', textContent: '156' })); });
    for (const width of [1280, 1100, 900, 821, 600, 390, 375]) {
      await p.setViewportSize({ width, height: 800 });
      const names = await bar(p, `${lang} ${width}`);
      assert.equal(names.includes('undo-list-button'), width > 560, `${lang} ${width}: History in the bar`);
      if (width === 1280) assert.equal(await p.locator('#undo-list-button .txt').innerText(), word);
      if (width === 1280 || width === 900 || width === 390) await shot(p, `bar-${width}-${lang}`);
      if (width < 520) {      // then it is the last row of the File menu
        await p.click('#file-button');
        assert.equal(await seen(p, '#menu-history'), true);
        await p.keyboard.press('ArrowUp');
        assert.equal(await focused(p), 'menu-history');
        await p.keyboard.press('Enter');
        assert.equal(await seen(p, '#undo-list'), true);
        await p.keyboard.press('Escape');
        assert.equal(await focused(p), 'file-button');
      }
    }
  };
  await widths(page, 'en', 'History');
  await page.context().close();

  // --- Swedish, dark, with Home Assistant ---------------------------------------------------------------------------------------------------
  const sv = await open(1280, 800, { language: 'sv', dark: true, ha: true });
  await sv.waitForSelector('#menu-ha:not([hidden])', { state: 'attached' });
  await sv.click('#settings-button');
  assert.deepEqual([await seen(sv, '#menu-ha'), await seen(sv, '#menu-designer')], [true, true]);
  await shot(sv, 'settings-1280-sv');
  await sv.click('#menu-ha');
  assert.equal(await seen(sv, '#settings-menu'), false);
  await sv.locator('dialog[open]').waitFor();
  await sv.keyboard.press('Escape');
  await sv.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await search(sv, 'menu-ha'), 'Inställningar');
  await sv.locator('dialog[open]').waitFor();
  await sv.keyboard.press('Escape');
  await sv.click('#file-button');
  assert.equal(await sv.locator('#file-menu').evaluate((e) => e.scrollHeight - e.clientHeight), 0);
  await shot(sv, 'file-1280-sv');
  await sv.keyboard.press('Escape');
  await edit(sv, "d.set(['floors', 0, 'furniture', 1, 'at'], [5, 3])");
  await history(sv);
  assert.equal(await note(sv, 'saving'), '1 ändring är inte sparad än.');
  await shot(sv, 'history-1280-sv');
  await sv.keyboard.press('Escape');
  await level(sv, 'floor');
  await sv.locator('.house-work').scrollIntoViewIfNeeded();
  await shot(sv, 'house-1280-sv');
  await widths(sv, 'sv', 'Historik');
  await sv.context().close();

  // --- more drafts than three: two and a row for the others, which keeps the menu open ----------------------------------------------------------
  const many = await open(1280, 800);
  for (let i = 0; i < 5; i++) {
    await edit(many, `d.set(['house'], 'Draft ${i}')`);
    await many.evaluate(() => (window as any).studio.ed.drafts.flush());
    await many.goto(many.url());      // a new visit: a reload would go on with the draft (#821)
    await ready(many);
  }
  await many.click('#file-button');
  await many.waitForSelector('#menu-drafts button');
  const drafts = () => many.locator('#menu-drafts button:visible').allInnerTexts();
  assert.equal((await drafts()).length, 3);
  assert.equal((await drafts())[2], '3 more drafts');
  assert.equal(await many.locator('#file-menu').evaluate((e) => e.scrollHeight - e.clientHeight), 0);
  await many.locator('#menu-drafts button:visible').last().click();
  assert.equal((await drafts()).length, 5);
  assert.equal(await seen(many, '#file-menu'), true);
  await many.context().close();

  // --- the online editor's examples keep no versions: History says so, and offers none -------------------------------------------------------
  const online = await open(900, 700, { online: true });
  await history(online);
  assert.match(await note(online, 'versions'), /online demo cannot keep versions/);
  assert.equal(await seen(online, '#menu-versions'), false);
  assert.equal(await search(online, 'menu-versions'), 'History');
  assert.match(await online.locator('.versions-dialog .ver-why').innerText(), /online demo cannot keep versions/);
  await online.context().close();

  // --- a phone, by touch: History under File, the House tab in the sheet -------------------------------------------------------------------------
  for (const language of ['en', 'sv']) {
    const phone = await open(390, 780, { language, touch: true, dark: language === 'sv' });
    for (let i = 0; i < 6; i++) await edit(phone, `d.set(['floors', 0, 'furniture', 0, 'at'], [${2 + (i + 1) * 0.1}, 2])`);
    assert.equal(await seen(phone, '#undo-list-button'), false);
    await phone.tap('#file-button');
    await phone.locator('#menu-history').scrollIntoViewIfNeeded();
    await shot(phone, `file-390-${language}`);
    await phone.tap('#file-button');
    await history(phone);
    const at = await phone.locator('#undo-list').evaluate((e) => { const r = e.getBoundingClientRect(); return { on: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, sideways: e.scrollWidth - e.clientWidth, low: Math.min(...[...e.querySelectorAll('button')].filter((b) => b.offsetWidth).map((b) => b.offsetHeight)) >= 40 }; });
    assert.deepEqual(at, { on: true, sideways: 0, low: true });
    await shot(phone, `history-390-${language}`);
    await phone.tap('#changes');
    await phone.waitForSelector('dialog.changes');
    await phone.locator('dialog.changes header button').tap();
    await phone.tap('#panel-tabs [data-tab=house]');
    await shot(phone, `house-390-${language}`);
    await openSection(phone, 'files');
    await phone.tap('#menu-assets');
    await phone.waitForSelector('dialog.assets');
    await phone.context().close();
  }

  assert.deepEqual(errors, []);
  console.log('ok history');
} finally {
  await browser.close();
  server.stop(true);
}
